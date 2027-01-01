import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGroupOrder } from '../lib/groupOrder';
import { coachError, fmtDate, groupPlaysMatches, matchGroupOf, matchTeam, rosterGroups, teamPlaysMatches, today, type CoachGroup, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useTodayMutations } from '../lib/todayMutationScope';
import { authorizeToday, clubChanged, loadToday, todayRequest, verifyTodayClub, type TodayMatch, type TodayReadScope } from '../lib/coachToday';
import { useDirtySignature, useNav, useNavState } from '../nav';
import { EmptyState, ListRow, Pill, Segmented } from '../ui/components';
import { PlayerSearch } from '../ui/PlayerSearch';
import { Stepper } from '../ui/coach';
import { BackNav, useMainButton } from '../ui/nav';
import EventFees from './EventFees';
import { EventForm, EventScreen, eventCounts, eventTitle, isClosed, isFinished, isCancelled, type EventRow } from './Events';
import { Failure, Loading } from './Message';
import { fmtWhen, rsvpError, toTbilisiLocal } from '../lib/matchRsvp';
import { RsvpCreate, RsvpDetail, SeriesCreate, type Note, type RsvpMatch } from './CoachRsvp';
import { useConfirm } from '../ui/ConfirmSheet';
import { MoreMenu } from '../ui/MoreMenu';
import { tr } from '../i18n';
import { ratingLetter } from '../lib/rating';
import { useServerTimeReached } from '../lib/serverClock';

interface Match { id: string; club_id?: string; series_id?: string | null; team: string; played_on: string; opponent: string | null; goals_for: number | null; goals_against: number | null; technical?: boolean; lifecycle_status?: string; starts_at?: string | null }
// Матч с подтверждением участия (PR 2–4 по #274): он открывается единым экраном матча («Состав и ответы» и «Результат»); отдельного раздела «Матчи с подтверждением» больше нет (PR 3)
const isRsvp = (m: Pick<Match, 'lifecycle_status'>) => Boolean(m.lifecycle_status) && m.lifecycle_status !== 'legacy';
interface Tour { match_id: string; tournament_id: string | null; tournament_name: string | null; tournament_kind: string | null; match_kind: string | null }
interface Player { id: string; full_name: string }
interface Line { played: boolean; goals: number; rating: number | null }

const MATCH_COLS = 'id, club_id, team, played_on, opponent, goals_for, goals_against, technical, lifecycle_status, starts_at, series_id';

type MatchCursor = Pick<Match, 'played_on' | 'id'>;
type History = { scope: string; depth: number; preloaded: Set<string>; next: MatchCursor | null; loading: boolean };
const matchNewestFirst = (a: Match, b: Match) => a.played_on === b.played_on
  ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  : a.played_on < b.played_on ? 1 : -1;

const hasMatchScore = (m: Match) => m.goals_for != null && m.goals_against != null;

/** Матч без счета: до времени начала «Предстоит», после «Без счета». Без времени начала решает только день (futureDay). */
function NoScorePill({ startsAt, futureDay }: { startsAt?: string | null; futureDay: boolean }) {
  const started = useServerTimeReached(startsAt);
  const timed = Boolean(startsAt) && Number.isFinite(Date.parse(startsAt!));
  return <Pill tone="primary">{(timed ? !started : futureDay) ? tr('Предстоит') : tr('Без счета')}</Pill>;
}

type TimedMatch = { match: Match; day: string; at: number };
type MatchBlock = { key: string; team: string; title: string; items: Match[]; event?: EventRow; standalone?: boolean };

function competitionMatches(block: MatchBlock, clubDay: string) {
  const scheduled: TimedMatch[] = [];
  const history: TimedMatch[] = [];
  for (const match of block.items) {
    const at = match.starts_at ? Date.parse(match.starts_at) : NaN;
    const day = Number.isFinite(at) ? toTbilisiLocal(match.starts_at!).slice(0, 10) : match.played_on;
    const upcoming = day >= clubDay && match.lifecycle_status !== 'cancelled' && !match.technical && !hasMatchScore(match);
    (upcoming ? scheduled : history).push({ match, day, at: Number.isFinite(at) ? at : Infinity });
  }
  history.sort((a, b) => b.day.localeCompare(a.day) || (Number.isFinite(b.at) ? b.at : 0) - (Number.isFinite(a.at) ? a.at : 0) || a.match.id.localeCompare(b.match.id));
  // Отмена, технический результат или черновик не вытесняют последнюю сыгранную игру.
  const last = history.find(({ match, day }) => day <= clubDay && hasMatchScore(match) && !match.technical
    && match.lifecycle_status !== 'cancelled' && match.lifecycle_status !== 'draft')
    ?? history.find(({ day }) => day <= clubDay);
  const start = block.event?.starts_on;
  return { ...block, scheduled, history: history.map(x => x.match),
    day: last?.day ?? (start && start <= clubDay ? start : ''), at: last && Number.isFinite(last.at) ? last.at : 0 };
}

function teamTimeline(blocks: MatchBlock[], clubDay: string) {
  const cards = blocks.map(block => competitionMatches(block, clubDay));
  const archive = cards.filter(c => !c.scheduled.length)
    .sort((a, b) => b.day.localeCompare(a.day) || b.at - a.at || a.key.localeCompare(b.key));
  // Две игры кубка могут разделяться товарищеской. Раскрытие истории оставляем у первой карточки.
  const games = cards.flatMap(card => card.scheduled.map(game => ({ card, game })))
    .sort((a, b) => a.game.day.localeCompare(b.game.day) || a.game.at - b.game.at || a.game.match.id.localeCompare(b.game.match.id));
  const upcoming: typeof cards = [];
  const seen = new Set<string>();
  for (const { card, game } of games) {
    const previous = upcoming[upcoming.length - 1];
    if (previous?.key === card.key) previous.scheduled.push(game);
    else if (seen.has(card.key)) upcoming.push({ ...card, key: 'next:' + game.match.id, standalone: true, scheduled: [game], history: [] });
    else {
      upcoming.push({ ...card, scheduled: [game] });
      seen.add(card.key);
    }
  }
  return [...upcoming, ...archive];
}

async function matchPage(teams: string[] | null, count: number, cursor: MatchCursor | null) {
  if (teams?.length === 0) return { rows: [], next: null };
  const query = () => {
    const q = supabase.from('matches').select(MATCH_COLS);
    return (teams ? q.in('team', teams) : q)
      .order('played_on', { ascending: false }).order('id', { ascending: false });
  };
  const read = async (q: ReturnType<typeof query>): Promise<Match[]> => {
    const r = await q;
    if (r.error) throw r.error;
    return (r.data ?? []) as Match[];
  };
  // Два ограниченных фильтра вместо строки OR: значения даты/UUID остаются типизированными параметрами PostgREST.
  const wanted = count + 1;
  const sameDay = cursor ? await read(query().eq('played_on', cursor.played_on).lt('id', cursor.id).limit(wanted)) : [];
  const older = sameDay.length === wanted ? [] : await read(
    (cursor ? query().lt('played_on', cursor.played_on) : query()).limit(wanted - sameDay.length),
  );
  const rows = [...sameDay, ...older].slice(0, count);
  const last = rows.at(-1);
  return { rows, next: last && sameDay.length + older.length > count ? { played_on: last.played_on, id: last.id } : null };
}

async function matchTeamCatalog(active: () => boolean) {
  const found = new Set<string>();
  const size = 1000;
  for (let from = 0; ; from += size) {
    if (!active()) break;
    const r = await supabase.from('matches').select('team').order('id').range(from, from + size - 1);
    if (r.error) throw r.error;
    const rows = (r.data ?? []) as { team: string }[];
    for (const row of rows) found.add(row.team);
    if (rows.length < size) break;
  }
  return [...found];
}

// Event matches already visible must not count toward either the page or its lookahead.
// The loop skips at most the bounded event preload plus one real page.
async function unseenMatchPage(teams: string[] | null, count: number, after: MatchCursor | null, preloaded: Set<string>) {
  const rows: Match[] = [];
  let cursor = after;
  while (rows.length <= count) {
    const page = await matchPage(teams, count + 1, cursor);
    rows.push(...page.rows.filter(m => !preloaded.has(m.id)));
    if (!page.next) break;
    cursor = page.next;
  }
  const visible = rows.slice(0, count);
  const last = visible.at(-1);
  return { rows: visible, next: last && rows.length > count ? { played_on: last.played_on, id: last.id } : null };
}

function mergeMatches(first: Match[], second: Match[]) {
  return [...new Map([...first, ...second].map(m => [m.id, m])).values()].sort(matchNewestFirst);
}

async function matchDetails(list: Match[]) {
  const ids = list.map(m => m.id);
  const counts = new Map<string, number>();
  const tours = new Map<string, Tour>();
  const countRequests = [], tourRequests = [];
  for (let i = 0; i < ids.length; i += 40) {
    countRequests.push(supabase.from('match_players').select('match_id').eq('played', true).in('match_id', ids.slice(i, i + 40)).limit(2000));
  }
  for (let i = 0; i < ids.length; i += 150) tourRequests.push(supabase.rpc('match_tournaments', { p_match_ids: ids.slice(i, i + 150) }));
  const [played, labels] = await Promise.all([Promise.allSettled(countRequests), Promise.allSettled(tourRequests)]);
  for (const p of played) if (p.status === 'fulfilled' && !p.value.error) {
    for (const row of (p.value.data ?? []) as { match_id: string }[]) counts.set(row.match_id, (counts.get(row.match_id) ?? 0) + 1);
  }
  for (const t of labels) if (t.status === 'fulfilled' && !t.value.error) {
    for (const row of (t.value.data ?? []) as Tour[]) tours.set(row.match_id, row);
  }
  return { counts, tours };
}


// Из «Сегодня» открывается только подтвержденная сервером карточка;
// эта загрузка не влияет на список, пагинацию и фильтры раздела «Матчи».
export function CoachTodayMatch({ matchId, groups, back, isActorCurrent, clubId, onClubChanged, readScope }: {
  matchId: string; groups: CoachGroup[]; back: () => void; isActorCurrent: () => boolean; clubId?: string | null; onClubChanged?: () => void; readScope?: TodayReadScope;
}) {
  const [result, setResult] = useState<{ match: Match; tournament?: Tour } | 'missing' | 'error' | null>(null);
  const [reload, setReload] = useState(0);
  const reloadMatch = () => { if (isActorCurrent()) { setResult(null); setReload(n => n + 1); } };
  useEffect(() => {
    if (!isActorCurrent()) return;
    let active = true;
    void (async () => {
      try {
        const current = () => active && isActorCurrent();
        const auth = await authorizeToday(readScope, current);
        if (!current()) return;
        const allowed = await loadToday<TodayMatch>('match', clubId, current, readScope, auth);
        if (!current()) return;
        if (clubChanged(allowed.error) && onClubChanged) return onClubChanged();
        if (allowed.error || !Array.isArray(allowed.data?.items)) { setResult('error'); return; }
        const own = allowed.data.items.find(m => m.id === matchId);
        if (!own) { setResult('missing'); return; }
        const result = await todayRequest(auth, () => {
          const q = supabase.from('matches').select(MATCH_COLS).eq('id', matchId).eq('lifecycle_status', 'published');
          return auth?.scope.clubId ? q.eq('club_id', auth.scope.clubId) : q;
        }).maybeSingle();
        if (!current()) return;
        if (result.error) { setResult('error'); return; }
        if (!result.data || result.data.id !== matchId || result.data.team !== own.team) { setResult('missing'); return; }
        await verifyTodayClub(auth);
        if (!current()) return;
        const labels = await todayRequest(auth, () => supabase.rpc('match_tournaments', { p_match_ids: [matchId] }));
        if (!current()) return;
        if (labels.error) { setResult('error'); return; }
        await verifyTodayClub(auth);
        if (!current()) return;
        // Real shell: revalidate current personal permission after all detail reads.
        if (auth) {
          const final = await loadToday<TodayMatch>('match', clubId, current, readScope, auth);
          if (!current()) return;
          if (clubChanged(final.error) && onClubChanged) return onClubChanged();
          if (final.error || !final.data) { setResult('error'); return; }
          if (!final.data.items.some(m => m.id === matchId && m.team === own.team)) { setResult('missing'); return; }
        }
        const tournament = ((labels.data ?? []) as Tour[]).find(t => t.match_id === matchId);
        setResult({ match: result.data as Match, tournament });
      } catch (e) {
        if (active && isActorCurrent()) {
          if (clubChanged(e as { code?: string }) && onClubChanged) onClubChanged();
          else setResult('error');
        }
      }
    })();
    return () => { active = false; };
  }, [matchId, reload, isActorCurrent, clubId, onClubChanged, readScope]);
  const backButton = <BackNav onBack={back} managed />;
  if (!result) return <>{backButton}<Loading /></>;
  if (result === 'error') return <Failure back={backButton} title={tr('Не удалось загрузить матчи')}
    text={tr('Не удалось загрузить этот раздел')} onRetry={reloadMatch} />;
  if (result === 'missing') return <main className="page">{backButton}<p>{tr('Матч больше недоступен')}</p></main>;
  const t = result.tournament;
  const friendly = !t?.tournament_id || t.match_kind === 'friendly' || t.tournament_kind === 'cup';
  return <MatchHub match={result.match} groups={groups} admin={false} onBack={back}
    renderResult={(row, active, ctl) => <MatchForm groups={groups} match={row} admin={false} isActorCurrent={isActorCurrent}
      rosterOf={friendly ? null : t?.tournament_id ?? null} feeMode={friendly} embedded active={active}
      onDirty={ctl.onDirty} blocked={ctl.blocked} onBack={back} />} />;
}

// «Матчи»: матчи групп тренера (у администратора — всех команд), добавление матча, ввод результата, состава, голов и лучшего игрока.
// Тренеры видят матчи всех команд (allTeams), как и администратор; взносы и поиск чужих игроков остаются у администратора.
// mine: группы, назначенные самому пользователю; по ним список делится на «Мои команды» и «Все матчи клуба» (docs/acceptance/matches-mine-club.md).
export default function CoachMatches({ groups, admin = false, allTeams = false, mine = [], competitionEntry, isActorCurrent }: { groups: CoachGroup[]; admin?: boolean; allTeams?: boolean; mine?: CoachGroup[]; competitionEntry?: import('react').ReactNode; isActorCurrent?: () => boolean }) {
  const { compareGroups } = useGroupOrder();
  const showAll = admin || allTeams;
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [listScope, setListScope] = useState<string | null>(null);
  const history = useRef<History | null>(null);
  const fullDepth = useRef<{ scope: string; value: number } | null>(null);
  const pageSize = showAll ? 150 : 60;
  const teamFilter = JSON.stringify(showAll ? null : [...new Set(groups.flatMap(g => [g.name, matchTeam(g.name)]))].sort());
  const accessScope = (admin ? 'admin:' : 'coach:') + teamFilter;

  // Вложенные экраны (матч, событие, создание матча с подтверждением) — записи стека раздела; список остается под ними
  const nav = useNav();
  const [team, setTeam] = useNavState('cm.team', '', { entry: 0 });
  const [view, setView] = useNavState<'mine' | 'club'>('cm.view', admin ? 'club' : 'mine', { entry: 0, persist: { kind: 'enum', values: ['mine', 'club'] } });
  const mineTeams = showAll ? [...new Set(mine.filter(groupPlaysMatches).flatMap(g => [g.name, matchTeam(g.name)]))].sort() : [];
  const viewTeams = mineTeams.length > 0 && view === 'mine' ? mineTeams : null; // null: раздел не сужает список
  const selectedTeam = showAll && (!viewTeams || viewTeams.includes(team)) ? team : '';
  const scope = JSON.stringify([accessScope, selectedTeam, viewTeams]);
  const pageTeams = selectedTeam ? [selectedTeam] : viewTeams ?? JSON.parse(teamFilter) as string[] | null;
  const [catalog, setCatalog] = useState<{ scope: string; teams: string[]; failed: boolean }>();
  const [catalogRetry, setCatalogRetry] = useState(0);
  useEffect(() => {
    if (!showAll) return;
    let active = true;
    void matchTeamCatalog(() => active).then(
      teams => { if (active) setCatalog({ scope: accessScope, teams, failed: false }); },
      () => { if (active) setCatalog({ scope: accessScope, teams: [], failed: true }); },
    );
    return () => { active = false; };
  }, [showAll, accessScope, catalogRetry]);
  const [eventMatchRows, setEventMatchRows] = useState<Match[]>([]);
  const [expanded, setExpanded] = useNavState<Record<string, boolean>>('cm.expanded', {}, { entry: 0 });
  const [tours, setTours] = useState<Map<string, Tour>>(new Map());
  const [events, setEvents] = useState<EventRow[]>([]);
  const [playedBy, setPlayedBy] = useState<Map<string, number>>(new Map());
  // «Добавить матч»: одно окно — события (чемпионаты, фестивали), где добавляется игра, и команды для товарищеского или кубкового матча
  const [addStep, setAddStep] = useState<'pick' | null>(null);
  // по умолчанию матч создается с подтверждением участия; уже сыгранный матч вводится старой формой (решение владельца 2026-11-20)
  const [played, setPlayed] = useState(false);
  const [addTeam, setAddTeam] = useNavState('cm.addTeam', '', { entry: 0 });
  // только что созданный матч с подтверждением: список перечитывается, затем открывается единый экран матча
  const [openAfter, setOpenAfter] = useState<{ id: string; rev: number } | null>(null); // rev: номер перечитывания списка, после которого матч уже в списке
  const [loadedRev, setLoadedRev] = useState(-1);
  const [directMatch, setDirectMatch] = useState<{ scope: string; match: Match }>();
  const [createdNote, setCreatedNote] = useState<{ id: string; note: Note } | undefined>(undefined);
  const [seriesNote, setSeriesNote] = useState<string | null>(null); // итог создания серии матчей, показывается над списком
  useEffect(() => {
    if (!openAfter && nav.top.screen !== 'form' && directMatch) setDirectMatch(undefined);
  }, [openAfter, nav.top.screen, directMatch]);
  useEffect(() => {
    if (!openAfter || !matches || listScope !== scope || loadedRev < openAfter.rev) return;
    if (matches.some(m => m.id === openAfter.id) || (directMatch?.scope === scope && directMatch.match.id === openAfter.id)) nav.push('form', { id: openAfter.id });
    setOpenAfter(null);
  }, [openAfter, matches, loadedRev, directMatch, listScope, scope]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (fullDepth.current?.scope !== scope) fullDepth.current = { scope, value: 1 };
    const depth = fullDepth.current.value;
    const state: History = { scope, depth, preloaded: new Set(), next: null, loading: true };
    history.current = state;
    setMoreError(null);
    setMoreBusy(false);
    setHasMore(false);
    setError(null);
    void (async () => {
      try {
        const ev = await supabase.rpc('event_list');
        if (history.current !== state) return;
        const eventList = ev.error ? [] : ((ev.data ?? []) as EventRow[]);
        const teamScope = JSON.parse(teamFilter) as string[] | null;
        let eventRows: Match[] = [];
        const evIds = eventList.filter(e => !teamScope || teamScope.includes(e.team)).map(e => e.id);
        if (evIds.length) {
          const er = await supabase.from('matches').select(MATCH_COLS).in('tournament_id', evIds)
            .order('played_on', { ascending: false }).order('id', { ascending: false }).limit(1000);
          if (!er.error) eventRows = (er.data ?? []) as Match[];
        }
        if (history.current !== state) return;
        const preloaded = eventRows.filter(m => selectedTeam ? m.team === selectedTeam : !viewTeams || viewTeams.includes(m.team));
        const created = openAfter?.rev === reload ? openAfter.id : undefined;
        const detailId = nav.top.screen === 'form' ? nav.top.params.id : undefined;
        const directId = created ?? detailId;
        let direct: Match | undefined;
        // Карточка может быть вне визуального фильтра, но не вне доступных тренеру команд.
        if (directId && teamScope?.length !== 0 && !preloaded.some(m => m.id === directId)) {
          const q = supabase.from('matches').select(MATCH_COLS).eq('id', directId);
          const r = await (teamScope ? q.in('team', teamScope) : q).maybeSingle();
          if (history.current !== state) return;
          const row = r.data as Match | null;
          if (!r.error && row?.id === directId && (!teamScope || teamScope.includes(row.team))) direct = row;
        }
        // A newly created archive row displayed immediately is already seen for lookahead.
        // A row outside this filter is only available to its explicit auto-open, not the list.
        const inInitialFilter = direct && created === direct.id && (!pageTeams || pageTeams.includes(direct.team)) ? direct : undefined;
        let list = inInitialFilter ? mergeMatches(preloaded, [inInitialFilter]) : preloaded;
        state.preloaded = new Set(list.map(m => m.id));
        let next: MatchCursor | null = null;
        for (let i = 0; i < depth; i++) {
          const page = await unseenMatchPage(pageTeams, pageSize, next, state.preloaded);
          if (history.current !== state) return;
          list = mergeMatches(list, page.rows);
          next = page.next;
          if (!next) break;
        }
        const routeOnly = direct && !list.some(m => m.id === direct.id) ? direct : undefined;
        const details = await matchDetails(mergeMatches(mergeMatches(list, eventRows), routeOnly ? [routeOnly] : []));
        if (history.current !== state) return;
        state.next = next;
        state.loading = false;
        setEvents(eventList);
        setEventMatchRows(eventRows);
        setTours(details.tours);
        setPlayedBy(details.counts);
        setDirectMatch(routeOnly ? { scope, match: routeOnly } : undefined);
        setMatches(list);
        setListScope(scope);
        setLoadedRev(reload);
        setHasMore(Boolean(next));
      } catch (e) {
        if (history.current === state) {
          state.loading = false;
          setError(errMsg(e));
        }
      }
    })();
    return () => { if (history.current === state) history.current = null; };
  }, [scope, teamFilter, pageSize, reload]); // scope includes selected team, «Мои команды» and authorized team names

  const loadMore = async () => {
    const state = history.current;
    if (!state?.next || state.scope !== scope || state.loading) return;
    state.loading = true;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const page = await unseenMatchPage(pageTeams, pageSize, state.next, state.preloaded);
      if (history.current !== state) return;
      const shownIds = new Set((matches ?? []).map(m => m.id));
      const details = await matchDetails(page.rows.filter(m => !shownIds.has(m.id)));
      if (history.current !== state) return;
      state.next = page.next;
      state.depth += 1;
      fullDepth.current = { scope, value: state.depth };
      setMatches(cur => mergeMatches(cur ?? [], page.rows));
      setTours(cur => new Map([...cur, ...details.tours]));
      setPlayedBy(cur => new Map([...cur, ...details.counts]));
      setHasMore(Boolean(page.next));
    } catch (e) {
      if (history.current === state) setMoreError(errMsg(e));
    } finally {
      if (history.current === state) {
        state.loading = false;
        setMoreBusy(false);
      }
    }
  };

  if (error) {const retry=()=>{setError(null);setReload(n=>n+1);};return competitionEntry?<main className="page"><h1>{tr('Матчи')}</h1>{competitionEntry}<Failure embedded title={tr('Не удалось загрузить матчи')} text={error} onRetry={retry}/></main>:<Failure title={tr('Не удалось загрузить матчи')} text={error} onRetry={retry}/>;}
  const screen = nav.top.screen;
  const topId = nav.top.params.id;
  const back = () => { nav.back(); setCreatedNote(undefined); setSeriesNote(null); setReload(n => n + 1); };
  const openedNote = createdNote && createdNote.id === topId ? createdNote.note : undefined;
  // создание матча с подтверждением: после создания открывается единый экран матча (раздел «Состав и ответы») с сообщением о создании
  if (screen === 'rsvp.create') return <RsvpCreate groups={groups} all={showAll} preset={nav.top.params.tournament || undefined} onBack={() => nav.back()} onCreated={(id, note) => { nav.back(); setCreatedNote({ id, note }); setOpenAfter({ id, rev: reload + 1 }); setReload(n => n + 1); }} />;
  const openEvent = listScope === scope ? events.find(e => e.id === topId) : undefined;
  if (screen === 'rsvp.series' && openEvent) return <SeriesCreate event={openEvent} onBack={() => nav.back()} onDone={text => { nav.back(); setSeriesNote(text); }} />;
  // форму нового события открывает только администратор (миграция 0195); тренер ведет состав и игры уже созданных событий
  if (screen === 'event' && (openEvent || (!topId && admin))) {
    if (openEvent) return <EventScreen event={openEvent} groups={groups} admin={admin} onBack={back} notice={seriesNote} seriesDrafts={seriesGroups(mergeMatches(eventMatchRows, matches ?? []), tours, openEvent.id)} onPublishDrafts={async ids => { const r = await supabase.rpc('match_rsvp_publish_series', { p_ids: ids }); if (r.error) return rsvpError(r.error.message); setSeriesNote(tr('Серия опубликована: матчей {idsN}. Родители получили одно сообщение со всеми днями.', { idsN: ids.length })); setReload(n => n + 1); return null; }} onAddMatch={() => nav.push('rsvp.create', { tournament: openEvent.id })} onAddSeries={() => nav.push('rsvp.series', { id: openEvent.id })} />;
    const openCreated = async (id: string) => {
      const ev = await supabase.rpc('event_list');
      const list = ev.error ? [] : ((ev.data ?? []) as EventRow[]);
      setEvents(list);
      nav.back(); // форма создания заменяется экраном созданного события
      if (list.some(e => e.id === id)) nav.push('event', { id });
      else setReload(n => n + 1);
    };
    const allTeams2 = [...new Set([...groups.map(g => g.name), ...(matches ?? []).map(m => m.team), ...events.map(e => e.team)].filter(t => teamPlaysMatches(t, groups)).map(matchTeam))].sort(compareGroups);
    return <EventForm teams={allTeams2} events={events} admin={admin} onBack={back} onCreated={id => void openCreated(id)} />;
  }
  const formMatch = screen === 'form' && listScope === scope ? (matches ?? []).find(m => m.id === topId) ?? (directMatch?.scope === scope && directMatch.match.id === topId ? directMatch.match : null) : null;
  // матч с подтверждением: один экран с разделами «Состав и ответы» и «Результат»; форма результата та же, что у обычного матча
  if (screen === 'form' && formMatch && isRsvp(formMatch)) {
    const t = tours.get(formMatch.id);
    const friendly = !t?.tournament_id || t?.match_kind === 'friendly' || t?.tournament_kind === 'cup';
    return <MatchHub match={formMatch} groups={groups} admin={admin} note={openedNote} onBack={back} renderResult={(row, active, ctl) => <MatchForm groups={groups} match={row} admin={admin} isActorCurrent={isActorCurrent} rosterOf={friendly ? null : t?.tournament_id ?? null} feeMode={friendly} embedded active={active} onDirty={ctl.onDirty} blocked={ctl.blocked} onBack={back} onSaved={() => setReload(n => n + 1)} />} />;
  }
  if (screen === 'form' && (formMatch || !topId)) return <MatchForm groups={groups} match={formMatch} admin={admin} isActorCurrent={isActorCurrent} rosterOf={formMatch && !(!tours.get(formMatch.id)?.tournament_id || tours.get(formMatch.id)?.match_kind === 'friendly' || tours.get(formMatch.id)?.tournament_kind === 'cup') ? tours.get(formMatch.id)?.tournament_id ?? null : null} feeMode={!formMatch || !tours.get(formMatch.id)?.tournament_id || tours.get(formMatch.id)?.match_kind === 'friendly' || tours.get(formMatch.id)?.tournament_kind === 'cup'} presetTeam={addTeam} onBack={back} onSaved={() => setReload(n => n + 1)} />;
  if (!matches || listScope !== scope) return competitionEntry?<main className="page"><h1>{tr('Матчи')}</h1>{competitionEntry}<Loading/></main>:<Loading title={tr('Матчи')}/>;

  const scopedCatalog = catalog?.scope === accessScope ? catalog : undefined;
  const teams = [...new Set([...(scopedCatalog?.teams ?? []), ...eventMatchRows.map(m => m.team),
    ...matches.map(m => m.team), ...(selectedTeam ? [selectedTeam] : [])])].sort(compareGroups);
  const teamOptions = viewTeams ? teams.filter(t => viewTeams.includes(t)) : teams;
  const shown = selectedTeam ? matches.filter(m => m.team === selectedTeam) : matches;
  // Соревнования привязаны к ID события; товарищеские и игры без соревнования идут отдельно.
  const evById = new Map(events.map(e => [e.id, e]));
  const blocks = new Map<string, MatchBlock>();
  const tourKey = (name: string, id: string) => `tour:${encodeURIComponent(name)}:${id}`;
  const multi = showAll || groups.length > 1;
  for (const m of shown) {
    const t = tours.get(m.id);
    const ev = t?.tournament_id ? evById.get(t.tournament_id) : undefined;
    if (t?.tournament_id && t.match_kind !== 'friendly') {
      const key = tourKey(m.team, t.tournament_id);
      const g = blocks.get(key) ?? { key, team: m.team, title: tr('{x}{x2}', { x: t.tournament_name ?? (t.tournament_kind === 'festival' ? tr('Фестиваль') : t.tournament_kind === 'cup' ? tr('Кубок') : tr('Чемпионат')), x2: multi ? ' · ' + m.team : '' }), items: [], event: ev };
      g.items.push(m);
      blocks.set(key, g);
    } else {
      const key = 'match:' + m.id;
      blocks.set(key, { key, title: '', team: m.team, standalone: true, items: [m] });
    }
  }
  // события без игр тоже показываем (для своих команд), чтобы вести состав до первого матча
  for (const e of events) {
    const key = tourKey(e.team, e.id);
    if (blocks.has(key) || (selectedTeam && e.team !== selectedTeam) || (viewTeams && !viewTeams.includes(e.team)) || !(showAll || groups.some(g => g.name === e.team || matchTeam(g.name) === e.team))) continue;
    blocks.set(key, { key, team: e.team, title: `${eventTitle(e)}${multi ? ' · ' + e.team : ''}`, items: [], event: e });
  }
  const byTeam = new Map<string, MatchBlock[]>();
  for (const block of blocks.values()) {
    const list = byTeam.get(block.team) ?? [];
    list.push(block);
    byTeam.set(block.team, list);
  }
  // события, в которые можно добавить игру: только идущие, свои команды тренера (администратор и тренеры со всеми командами — все)
  const champEvents = events.filter(e => !isClosed(e) && (showAll || groups.some(g => g.name === e.team || matchTeam(g.name) === e.team)));
  // команды для «Добавить матч»: свои группы тренера; у администратора и тренера со всеми командами — все команды клуба
  const addTeams = [...new Set((showAll ? [...groups.map(g => g.name), ...teams, ...events.map(e => e.team)] : groups.map(g => g.name)).filter(t => teamPlaysMatches(t, groups)).map(matchTeam))].sort(compareGroups);
  const clubDay = toTbilisiLocal(new Date().toISOString()).slice(0, 10);
  const renderMatch = (m: Match, standalone: boolean, upcomingDay?: string, when?: string) => {
    const ungrouped = standalone ? tours.get(m.id) : undefined;
    const cupName = ungrouped?.match_kind !== 'friendly' ? ungrouped?.tournament_name : null;
    return <ListRow
      key={m.id}
      title={m.opponent ?? tr('Соперник не указан')}
      sub={[tr('{x}{x2}{x3}{x4}', { x: when ?? fmtDate(m.played_on), x2: multi ? ' · ' + m.team : '', x3: cupName ? ' · ' + cupName : '', x4: playedBy.get(m.id) ? tr(' · играло ') + playedBy.get(m.id) : '' })]}
      end={m.lifecycle_status === 'cancelled' ? <Pill tone="danger">{tr('Отменен')}</Pill>
        : m.technical && !hasMatchScore(m) ? <Pill tone="neutral">{tr('Технический результат')}</Pill>
        : m.lifecycle_status === 'draft' && (standalone || !hasMatchScore(m)) ? <Pill tone="warning">{tr('Черновик')}</Pill>
        : hasMatchScore(m) ? <span className="ks-score">{m.goals_for}:{m.goals_against}{m.technical ? tr(' (тех.)') : ''}</span>
        : <NoScorePill startsAt={m.starts_at} futureDay={Boolean(upcomingDay && upcomingDay > clubDay)} />}
      onClick={() => nav.push('form', { id: m.id })}
    />;
  };
  return (
    <main className="page">
      <div className="ks-head">
        <h1>{tr('Матчи')}</h1>
        <div className="ks-head-actions">
          <button type="button" className="ks-btn sm" onClick={() => { setPlayed(false); setAddStep('pick'); }}>{tr('+ Матч')}</button>
          {admin && <MoreMenu items={[{ label: tr('Новое событие'), onSelect: () => nav.push('event') }]} />}
        </div>
      </div>
      {competitionEntry}
      {addStep === 'pick' && (
        <div className="ks-card" aria-label={tr('Добавить матч')}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <input type="checkbox" checked={played} onChange={e => setPlayed(e.target.checked)} />
            <span>{tr('Матч уже сыгран, ввести результат')}</span>
          </label>
          {!played ? (
            <>
              <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{tr('Родители получат приглашение и ответят, придет ли игрок. Команду, чемпионат и группу выберете в следующем окне.')}</p>
              <button type="button" className="ks-btn" onClick={() => { setAddStep(null); nav.push('rsvp.create'); }}>{tr('Создать матч')}</button>
            </>
          ) : (
            <>
          <p className="ks-label">{tr('Матч чемпионата или фестиваля')}</p>
          {champEvents.length === 0 ? (
            <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{tr('Событий пока нет.')}{admin ? tr(' Создайте чемпионат или фестиваль кнопкой «Новое событие».') : tr(' Чемпионаты и фестивали создает администратор.')}</p>
          ) : (
            champEvents.map(e => (
              <ListRow key={e.id} title={eventTitle(e)} sub={[e.team, eventCounts(e)]} onClick={() => { setAddStep(null); nav.push('event', { id: e.id }); }} />
            ))
          )}
          <p className="ks-label">{tr('Товарищеский или кубковый матч')}</p>
          {addTeams.length === 0 && <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{tr('Нет команд, для которых можно добавить матч.')}</p>}
          {addTeams.map(t => (
            <ListRow key={t} title={t} onClick={() => { setAddTeam(t); setAddStep(null); nav.push('form'); }} />
          ))}
            </>
          )}
          <div style={{ height: 8 }} />
          <button type="button" className="ks-btn secondary" onClick={() => setAddStep(null)}>{tr('Отмена')}</button>
        </div>
      )}
      <div style={{ height: 12 }} />
      {mineTeams.length > 0 && <Segmented mode="filter" label={tr('Чьи матчи')} value={view} onChange={setView}
        items={[{ value: 'mine', label: tr('Мои команды') }, { value: 'club', label: tr('Все матчи клуба') }]} />}
      {showAll && scopedCatalog?.failed && <div className="ks-line" role="status">
        <span>{tr('Все команды')}: {tr('Не удалось загрузить список')}</span>
        <button type="button" className="ks-btn secondary sm" onClick={() => { setCatalog(undefined); setCatalogRetry(n => n + 1); }}>{tr('Повторить загрузку')}</button>
      </div>}
      {showAll && (teamOptions.length > 1 || Boolean(selectedTeam)) && (
        <select className="ks-select" aria-label={tr('Команда')} value={selectedTeam} onChange={e => setTeam(e.target.value)}>
          <option value="">{tr('Все команды')}</option>
          {teamOptions.map(t => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      )}
      {!byTeam.size ? (
        <EmptyState icon="trophy" title={tr('Матчей пока нет')} text={viewTeams ? tr('У ваших команд матчей пока нет. Матчи остальных команд в разделе «Все матчи клуба».') : tr('Добавьте матч, чтобы внести состав, счет и голы.')} />
      ) : (
        [...byTeam.keys()].sort(compareGroups).map(name => (
          <section key={name} aria-label={name}>
            <h2 className="ks-match-team-heading">{name}</h2>
            {teamTimeline(byTeam.get(name)!, clubDay).map(sec => {
              const { event, scheduled, history: past } = sec;
              if (sec.standalone) {
                const next = scheduled[0];
                return renderMatch(next?.match ?? past[0], true, next?.day, next && Number.isFinite(next.at) ? fmtWhen(next.match.starts_at!) : undefined);
              }
              const open = expanded[sec.key] ?? false;
              const titleId = `cm-competition-title-${sec.key}`;
              const historyId = `cm-competition-history-${sec.key}`;
              const status = event && (isCancelled(event) ? <Pill tone="danger">{tr('Отменен')}</Pill> : isFinished(event) ? <Pill tone="neutral">{tr('Завершен')}</Pill> : <Pill tone="success">{tr('Идет')}</Pill>);
              return (
                <section key={sec.key} aria-labelledby={titleId}>
                  <h3 className="ks-competition-heading" id={titleId}>
                    {event ? (
                      <button type="button" className="ks-btn secondary ks-competition-card" onClick={() => nav.push('event', { id: event.id })}>
                        <span className="ks-competition-copy">
                          <span>{sec.title}</span>
                          <small className="ks-competition-meta"><span>{tr('Состав и игры события')}</span> · {eventCounts(event)}</small>
                        </span>
                        {status}
                      </button>
                    ) : sec.title}
                  </h3>
                  {scheduled.length > 0 && (
                    <div>
                      {scheduled.map(({ match, day, at }) => renderMatch(match, false, day, Number.isFinite(at) ? fmtWhen(match.starts_at!) : undefined))}
                    </div>
                  )}
                  {past.length > 0 && <>
                    <button type="button" className="ks-btn secondary ks-competition-disclosure"
                      aria-expanded={open} aria-controls={historyId}
                      onClick={() => setExpanded(prev => ({ ...prev, [sec.key]: !open }))}>
                      <span>{tr('История матчей ({n})', { n: past.length })}</span>
                      <span aria-hidden="true">{open ? '−' : '+'}</span>
                    </button>
                    <div id={historyId} hidden={!open}>{past.map(m => renderMatch(m, false))}</div>
                  </>}
                </section>
              );
            })}
          </section>
        ))
      )}
      {hasMore && (
        <div className="ks-card">
          {moreError && <p role="alert">{tr('Не удалось загрузить матчи')}: {moreError}</p>}
          <button className="ks-btn secondary" type="button" disabled={moreBusy} onClick={() => void loadMore()}>
            {moreBusy ? tr('Загрузка') : moreError ? tr('Повторить') : tr('Показать еще')}
          </button>
        </div>
      )}
    </main>
  );
}

// Баллы игрока за матч по правилу владельца (2026-11-26): оценка тренера 1-5 и +1 лучшему игроку, не больше 6; технический результат баллов не дает
// Что сказать после сохранения про баллы: только то, что действительно произошло. model: null, пока правила не загрузились (ничего не утверждаем)
export function pointsNote(model: boolean | null, hasScore: boolean, technical: boolean, played: number): string {
  if (model === null) return '';
  if (!model) return tr('За матчи с этой датой баллы не начисляются: новая система баллов действует с 1 декабря 2026.');
  if (technical) return tr('За технический результат баллы не начисляются.');
  if (!hasScore) return tr('Баллы появятся после ввода счета.');
  if (played === 0) return tr('Баллы получают только игравшие: отметьте «Играл» и выставьте оценки.');
  return tr('Баллы за матч начислены автоматически.');
}
const matchPoints = (rating: number | null, best: boolean) => (rating === null ? 0 : Math.min(rating + (best ? 1 : 0), 6));
// feeMode: у товарищеских и кубковых матчей взнос свой (на матч); у чемпионатов и фестивалей он на событие
// embedded: форма внутри единого экрана матча (без своей кнопки «Назад» и заголовка); active: раздел «Результат» открыт, только тогда видна кнопка «Сохранить матч»;
// onDirty сообщает о несохраненных правках; blocked: причина, по которой сохранять нельзя (данные матча изменились в другом разделе)
function MatchForm({ groups, match, admin, feeMode, rosterOf, presetTeam, onBack, onSaved, embedded = false, active = true, onDirty, blocked, isActorCurrent }: { groups: CoachGroup[]; match: Match | null; admin: boolean; feeMode: boolean; rosterOf: string | null; presetTeam?: string; onBack: () => void; onSaved?: () => void; embedded?: boolean; active?: boolean; onDirty?: (dirty: boolean) => void; blocked?: string | null; isActorCurrent?: () => boolean }) {
  const { isCurrent: mutationCurrent, mutate } = useTodayMutations();
  const isCurrent = useCallback(() => mutationCurrent() && (isActorCurrent?.() ?? true), [mutationCurrent, isActorCurrent]);
  const { ask, dialog: confirmDialog } = useConfirm();
  const matchGroups = groups.filter(groupPlaysMatches);
  const matched = match ? matchGroupOf(match.team, groups)?.id : undefined;
  // у тренера матч всегда своей группы; у администратора название команды может не совпасть ни с одной группой — тогда группа не нужна
  // новый матч: группа команды, выбранной раньше (presetTeam), иначе первая группа
  const presetGid = presetTeam ? matchGroups.find(g => matchTeam(g.name) === presetTeam)?.id : undefined;
  // команда без своей группы (например, «U12» из кубка): чужую группу не подставляем, матч для нее не сохраняется
  const presetMissing = !match && Boolean(presetTeam) && !presetGid;
  const initialGid = match ? matched ?? (admin ? '' : groups[0]?.id ?? '') : presetTeam ? presetGid ?? '' : matchGroups[0]?.id ?? '';
  const [gid, setGid] = useState(initialGid);
  // выбор группы в списке значит «матч этой группы» (U13-B, не всей команды U13): команда матча получает название группы (миграция 0193), состав только ее игроки.
  // Уже сохраненные матчи не меняются: «U13» остается общим, «U13-B» остается группой.
  const goneText = tr('Выбранная группа больше не играет матчи или удалена. Выберите другую группу или вернитесь назад и выберите команду заново.');
  const hasLetter = (name?: string) => Boolean(name && /-[A-Z]$/.test(name));
  const groupName = groups.find(g => g.id === gid)?.name;
  // «U9 (все группы)»: матч всей команды U9, состав из всех ее групп (как раньше); по умолчанию, если команду выбрали в списке команд
  const [wholeTeam, setWholeTeam] = useState(!match && Boolean(presetTeam) && hasLetter(groups.find(g => g.id === presetGid)?.name));
  const groupOnly = match ? hasLetter(match.team) : hasLetter(groupName) && !wholeTeam;
  const [teamSet, setTeamSet] = useState(false);
  const rsvpLocked = Boolean(match && isRsvp(match)); // дату и соперника держит раздел «Состав и ответы»: иначе played_on разойдется с временем начала
  const [date, setDate] = useState(match?.played_on ?? today());
  const [opp, setOpp] = useState(match?.opponent ?? '');
  const [gf, setGf] = useState(match?.goals_for != null ? String(match.goals_for) : '');
  const [ga, setGa] = useState(match?.goals_against != null ? String(match.goals_against) : '');
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [scopeGone, setScopeGone] = useState(false); // выбранной группы или команды больше нет среди играющих: новый матч не сохраняем (#1663)
  const [guestIds, setGuestIds] = useState<string[]>([]); // игроки с разовым взносом: играли, но не заявлены в этом чемпионате ни за одну команду
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [bestId, setBestId] = useState<string | null>(null);
  // версии правил баллов: модель оценки действует только с даты версии, где match.model = 'rating' (0224); для прежних дат оценки не обязательны.
  // Не удалось прочитать версии: клиент не блокирует сохранение, решает сервер.
  const [ruleVersions, setRuleVersions] = useState<{ effective_from: string; params: { match?: { model?: string } } | null }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(match?.id ?? null);
  // технический результат (матч фактически не играли): баллов нет; признак ставится отдельной функцией после сохранения матча
  const [technical, setTechnical] = useState(match?.technical ?? false);
  const [savedTech, setSavedTech] = useState(match?.technical ?? false);
  // после первого сохранения в составе остаются только сыгравшие; остальных можно показать кнопкой, чтобы добавить забытого
  const [shownIds, setShownIds] = useState<string[] | null>(null);
  const [invitedIds, setInvitedIds] = useState<string[]>([]); // приглашенные матча с подтверждением: остаются в составе и после сохранения
  const [showAll, setShowAll] = useState(false);
  // #1674: only the completed read of this exact scope/generation may be saved.
  // savedId is deliberately not a dependency: saving in place must preserve the form.
  const loadScope = useMemo(() => ({}), [gid, groupName, groupOnly, reload, rosterOf, match?.id, presetTeam, isCurrent]);
  const [readScope, setReadScope] = useState<object | null>(null);
  const maySave = active && !busy && players !== null && readScope === loadScope && !error && !scopeGone;
  const saveGate = useRef<object | null>(null);
  useLayoutEffect(() => {
    saveGate.current = maySave ? loadScope : null;
    return () => { saveGate.current = null; };
  }, [loadScope, maySave]);
  const reloadRoster = () => { saveGate.current = null; setReload(n => n + 1); };
  // Replace the Telegram callback on each load and on its completion, not just on a new gid.
  const nativeScope = useMemo(() => ({}), [loadScope, readScope, active]);
  // правки считаются от загруженного состояния; после сохранения на месте принимаются за исходные
  // состав сравнивается по смыслу: после сохранения он перечитывается, и база отдает строки в своем порядке, вместе с неигравшими
  const lineup = Object.entries(lines).filter(([, l]) => l.played).map(([id, l]) => [id, l.goals, l.rating]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  const sig = JSON.stringify([gid, date, opp, gf, ga, lineup, bestId, technical]);
  const markCleanGuard = useDirtySignature(sig, players !== null);
  // то же «исходное состояние», что у useDirtySignature, чтобы сообщать о правках единому экрану
  const baseSig = useRef<string | null>(null);
  const sigNow = useRef(sig);
  sigNow.current = sig;
  if (players !== null && baseSig.current === null) baseSig.current = sig;
  const isDirty = baseSig.current !== null && sig !== baseSig.current;
  useEffect(() => { onDirty?.(isDirty); }, [isDirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const markClean = () => { baseSig.current = sigNow.current; markCleanGuard(); };

  useEffect(() => {
    setPlayers(null);
    setError(null);
    setScopeGone(false);
    let live = true; // группу или охват сменили: поздний ответ прежнего выбора не показываем (#1663)
    const current = () => live && isCurrent();
    void (async () => {
      if (!current()) return;
      let list: Player[] = [];
      const notActive = new Set<string>();
      if (rosterOf) {
        // матч чемпионата или фестиваля: в составе только заявленные на событие
        const r = await supabase.rpc('event_roster', { t: rosterOf });
        if (!current()) return;
        if (r.error) return setError(errMsg(r.error));
        list = ((r.data ?? []) as { player_id: string; full_name: string }[]).map(x => ({ id: x.player_id, full_name: x.full_name }));
        // ушедшие и игроки на паузе не попадают в новые матчи события (заявка на событие статус не проверяет); без ответа базы список остается прежним
        const st = list.length ? await supabase.from('players').select('id, status').in('id', list.map(p => p.id)) : null;
        if (!current()) return;
        if (st && !st.error) for (const s of (st.data ?? []) as { id: string; status: string }[]) if (s.status !== 'active') notActive.add(s.id);
      } else if (gid) {
        // команда «U10» объединяет группы U10-A и U10-B: в составе игроки всех ее групп
        const sel = groups.find(g => g.id === gid)?.name;
        let ids = [gid];
        const old = Boolean(match || savedId);
        if (sel && !(groupOnly && old)) {
          const gr = await supabase.from('groups').select('id, name, plays_matches');
          if (!current()) return;
          if (gr.error) return setError(errMsg(gr.error)); // без списка групп состав был бы неполным
          const fresh = (gr.data ?? []) as CoachGroup[];
          const playing = rosterGroups(groupOnly ? sel : matchTeam(sel), fresh).map(g => g.id);
          // Группу могли отключить или удалить, пока экран открыт: новый матч без свежего подтверждения не собираем и не сохраняем.
          // Прежняя группа остается только у сохраненного матча, где играющих больше нет
          if (!old && (!playing.length || !fresh.some(g => g.id === gid))) {
            setScopeGone(true);
            setLines({});
            setBestId(null);
            setInvitedIds([]);
            setShownIds(null);
            setReadScope(loadScope);
            return setPlayers([]);
          }
          if (playing.length) ids = playing;
        }
        const p = await supabase.from('players').select('id, full_name').in('group_id', ids).eq('status', 'active').order('full_name');
        if (!current()) return;
        if (p.error) return setError(errMsg(p.error));
        list = (p.data ?? []) as Player[];
      }
      const init: Record<string, Line> = {};
      let best: string | null = null;
      if (savedId) {
        const mp = await supabase.from('match_players').select('player_id, played, goals, best, performance_rating').eq('match_id', savedId);
        if (!current()) return;
        if (mp.error) return setError(errMsg(mp.error));
        const rows = (mp.data ?? []) as { player_id: string; played: boolean; goals: number; best: boolean; performance_rating: number | null }[];
        for (const r of rows) {
          init[r.player_id] = { played: r.played, goals: r.goals, rating: r.performance_rating };
          if (r.best) best = r.player_id;
        }
        // в составе бывают игроки не из группы (гости, старые записи): администратор их видит и правит
        const extra = rows.map(r => r.player_id).filter(id => !list.some(p => p.id === id));
        if (extra.length) {
          const ex = await supabase.from('players').select('id, full_name').in('id', extra);
          if (!current()) return;
          if (ex.error) return setError(errMsg(ex.error));
          list = [...list, ...((ex.data ?? []) as Player[])].sort((a, b) => a.full_name.localeCompare(b.full_name));
        }
      }
      // матч с подтверждением: состав, собранный до публикации, лежит в приглашениях (match_invitations), а не в match_players;
      // показываем приглашенных (в том числе из других групп), «Играл» не ставим. Не прочиталось: форма как раньше
      let invitedIds: string[] = [];
      let rsvpRoster = false; // у матча с подтверждением в списке только приглашенные и игроки с отметкой, остальных добавляют поиском
      if (match && isRsvp(match)) {
        // без приглашений состав не известен: явная ошибка с «Повторить», а не вся группа (она показала бы тренеру неверный состав)
        const inv = await supabase.from('match_invitations').select('player_id').eq('match_id', match.id).eq('status', 'invited');
        if (!current()) return;
        if (inv.error) return setError(errMsg(inv.error));
        invitedIds = ((inv.data ?? []) as { player_id: string }[]).map(r => r.player_id);
        rsvpRoster = true;
        const miss = invitedIds.filter(id => !list.some(p => p.id === id));
        if (miss.length) {
          const ex = await supabase.from('players').select('id, full_name, status').in('id', miss);
          if (!current()) return;
          if (ex.error) return setError(errMsg(ex.error));
          list = [...list, ...((ex.data ?? []) as (Player & { status?: string })[]).filter(p => p.status === undefined || p.status === 'active').map(p => ({ id: p.id, full_name: p.full_name }))].sort((a, b) => a.full_name.localeCompare(b.full_name));
        }
      }
      // неактивные остаются только там, где у них уже есть запись в этом матче (прошлые матчи не меняются)
      list = list.filter(p => !notActive.has(p.id) || p.id in init);
      if (rsvpRoster) list = list.filter(p => invitedIds.includes(p.id) || p.id in init);
      if (!current()) return;
      setLines(init);
      setBestId(best);
      const playedIds = Object.entries(init).filter(([, l]) => l.played).map(([id]) => id);
      setInvitedIds(invitedIds);
      // когда игравшие отмечены, приглашенные без отметки скрыты (кнопка «Показать всех» возвращает их); до игры видны все приглашенные
      const shown = playedIds.length > 0 ? playedIds : [...new Set([...invitedIds])];
      setShownIds(shown.length ? shown : null);
      setPlayers(list);
      setReadScope(loadScope);
    })().catch(e => { if (current()) setError(errMsg(e)); });
    return () => { live = false; };
    // состав подгружается при смене группы, охвата («U10-A» или вся U10) и при повторной попытке; сохраненный матч не перезагружаем из-за savedId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadScope]);

  // версии правил читаются только своего клуба: у существующего матча это его club_id; у нового матча клуб выбранной группы
  // (для команды без группы у первой группы тренера). Имя команды клуб не определяет: одинаковые названия бывают в разных клубах
  const matchClub = match?.club_id ?? '';
  const clubGroupId = matchClub ? '' : gid || groups[0]?.id || '';
  useEffect(() => {
    setRuleVersions(null);
    if (!matchClub && !clubGroupId) return;
    let off = false;
    void (async () => {
      let club = matchClub;
      if (!club) {
        const g = await supabase.from('groups').select('club_id').eq('id', clubGroupId).maybeSingle();
        if (!isCurrent()) return;
        club = (g.data as { club_id?: string } | null)?.club_id ?? '';
        if (g.error || !club) return;
      }
      const v = await supabase.from('points_rule_versions').select('effective_from, params').eq('club_id', club).order('effective_from', { ascending: false });
      if (!isCurrent()) return;
      if (!off && !v.error) setRuleVersions((v.data ?? []) as { effective_from: string; params: { match?: { model?: string } } | null }[]);
    })();
    return () => { off = true; };
  }, [matchClub, clubGroupId]);

  const line = (id: string): Line => lines[id] ?? { played: false, goals: 0, rating: null };
  // гости чемпионата определяет база (заявки всех команд этого чемпионата); после каждого сохранения список читается заново
  useEffect(() => {
    if (feeMode || !admin || !savedId || !rosterOf) return setGuestIds([]);
    let off = false;
    void supabase.rpc('champ_guest_ids', { m: savedId }).then(r => {
      if (!off) setGuestIds(r.error ? [] : ((r.data ?? []) as { player_id: string }[]).map(x => x.player_id));
    });
    return () => { off = true; };
  }, [feeMode, admin, savedId, rosterOf, reload]);
  const setLine = (id: string, l: Line) => {
    setLines(s => ({ ...s, [id]: l }));
    if (!l.played && bestId === id) setBestId(null);
    setMsg(null);
  };
  const ratingModel = (() => {
    const v = (ruleVersions ?? []).find(x => x.effective_from <= date);
    return v?.params?.match?.model === 'rating';
  })();
  const total = Object.values(lines).reduce((s, l) => s + (l.played ? l.goals : 0), 0);

  const problem = (): string | null => {
    if ((gf === '') !== (ga === '')) return tr('Укажите оба числа счета или оставьте оба пустыми.');
    if (gf !== '' && date > today()) return tr('Счет нельзя внести для матча, который еще не прошел.');
    if (gf !== '' && total > Number(gf)) return tr('Голов у игроков больше, чем забила команда.');
    // баллы считаются по оценке тренера: при внесенном счете (кроме технического результата) оценен каждый игравший и выбран лучший
    const playedPl = (players ?? []).filter(pl => line(pl.id).played);
    if (ratingModel && gf !== '' && !technical && playedPl.length > 0) {
      if (playedPl.some(pl => line(pl.id).rating === null)) return tr('Выставьте оценку каждому, кто играл.');
      if (!playedPl.some(pl => bestId === pl.id)) return tr('Выберите лучшего игрока матча.');
    }
    return null;
  };
  const save = async () => {
    if (!isCurrent() || !maySave || saveGate.current !== loadScope || players === null) return;
    if (blocked) return setMsg({ ok: false, text: blocked });
    const p = problem();
    if (p) return setMsg({ ok: false, text: p });
    // команда без группы: администратор создает товарищеский матч по названию команды (миграция 0106)
    const teamOnly = !savedId && !gid && admin && presetMissing;
    if (!savedId && !gid && !teamOnly) return setMsg({ ok: false, text: tr('В клубе нет группы для этой команды, матч не сохранить.') });
    setBusy(true);
    setMsg(null);
    const roster = players.map(pl => ({ player_id: pl.id, played: line(pl.id).played, goals: line(pl.id).played ? line(pl.id).goals : 0, best: bestId === pl.id && line(pl.id).played, performance_rating: line(pl.id).played ? line(pl.id).rating : null }));
    const score = { gf: gf === '' ? null : Number(gf), ga: ga === '' ? null : Number(ga) };
    // смена технического результата сохраняется вместе с матчем одной транзакцией (миграция 0186):
    // иначе родитель успевал получить уведомление о баллах, которые тут же снимались
    const techChanged = technical !== savedTech;
    const r = techChanged
      ? await mutate('save_match_tech', { m: savedId, g: gid || null, tm: teamOnly ? presetTeam : null, d: date, opp, gf: score.gf, ga: score.ga, roster, tech: technical })
      : teamOnly
        ? await mutate('save_match_team', { tm: presetTeam, d: date, opp, gf: score.gf, ga: score.ga, roster })
        : await mutate('save_match', { m: savedId, g: gid || null, d: date, opp, gf: score.gf, ga: score.ga, roster });
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: coachError(r.error.message) });
    if (!match && !teamSet && gid && groupOnly) {
      const sg = await mutate('set_match_team_group', { m: r.data as string, g: gid, exact: true });
      if (!isCurrent()) return;
      if (sg.error) {
        setSavedId(r.data as string);
        return setMsg({ ok: false, text: tr('Матч сохранен, но группу матча записать не удалось: ') + coachError(sg.error.message) });
      }
      setTeamSet(true);
    }
    setSavedId(r.data as string);
    if (techChanged) setSavedTech(technical);
    const playedNow = Object.entries(lines).filter(([, l]) => l.played).map(([id]) => id);
    const shownNow = playedNow.length > 0 ? playedNow : [...new Set(invitedIds)];
    setShownIds(shownNow.length ? shownNow : null);
    setShowAll(false);
    let saved = tr('Матч сохранен. {x}', { x: pointsNote(ruleVersions === null ? null : ratingModel, gf !== '', technical, playedNow.length) }).trim();
    // взнос неигравших без оплаты снимается сам (0197); пока никто не отмечен «Играл», взносы остаются
    if (feeMode && playedNow.length > 0) {
      const sy = await mutate('match_fees_sync_played', { m: r.data as string });
      if (!isCurrent()) return;
      if (sy.error) saved += tr(' Взносы неигравших убрать не удалось: ') + coachError(sy.error.message);
      else if (Number(sy.data) > 0) saved += tr(' Убрано из взноса неигравших: {x}.', { x: Number(sy.data) });
      reloadRoster();
    }
    setMsg({ ok: true, text: saved });
    markClean();
    // список матчей перечитывается сразу, чтобы счет был виден без выхода из матча
    onSaved?.();
  };
  // Убрать игрока из матча совсем (администратор и тренер): функция remove_match_player (0192) снимает отметку, голы и баллы
  // и удаляет строку состава. Нужно для ушедших игроков: снятая отметка «играл» оставляла их в составе матча.
  const removeFromMatch = async (p: Player) => {
    if (!savedId || !isCurrent()) return;
    if (!(await ask({ title: tr('Убрать игрока из матча?'), note: tr('{full_name}: пропадут его отметка и баллы за этот матч. Из чемпионата и команды он не удаляется.{x}', { full_name: p.full_name, x: bestId === p.id ? tr(' Он назначен лучшим игроком матча: нового лучшего потом выберете вы сами.') : '' }), confirmLabel: tr('Убрать'), danger: true }))) return;
    if (!isCurrent()) return;
    setBusy(true);
    setMsg(null);
    const r = await mutate('remove_match_player', { m: savedId, p: p.id });
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: coachError(r.error.message) });
    setPlayers(list => (list ?? []).filter(x => x.id !== p.id));
    setLines(s => { const n = { ...s }; delete n[p.id]; return n; });
    setShownIds(ids => (ids ? ids.filter(id => id !== p.id) : ids));
    setInvitedIds(ids => ids.filter(id => id !== p.id));
    const wasBest = bestId === p.id;
    if (wasBest) setBestId(null);
    // нового лучшего назначает только тренер: игрок убран, лучшего в матче сейчас нет
    setMsg({ ok: true, text: wasBest ? tr('{full_name} убран из матча. Он был лучшим игроком: выберите нового лучшего и сохраните матч.', { full_name: p.full_name }) : tr('{full_name} убран из матча.', { full_name: p.full_name }) });
  };
  const native = useMainButton({ text: tr('Сохранить матч'), visible: active, enabled: maySave, loading: busy, clickScope: nativeScope, onClick: () => void save() });

  if (error) return <Failure title={tr('Не удалось загрузить состав')} text={error} onRetry={() => { setError(null); reloadRoster(); }} back={embedded ? undefined : <BackNav onBack={onBack} managed />} />;
  if (!players || readScope !== loadScope) return <Loading />;
  const lineupPlayers = shownIds && !showAll ? players.filter(p => shownIds.includes(p.id) || line(p.id).played) : players; // кто показан в составе
  const guests = players.filter(p => guestIds.includes(p.id));

  const canPickGroup = !match && !savedId;
  const Wrap = embedded ? 'div' : 'main';
  return (
    <Wrap className={embedded ? undefined : 'page'}>
      {!embedded && <BackNav onBack={onBack} managed />}
      {!embedded && <h1>{match ? tr('Матч') : tr('Новый матч')}</h1>}
      {canPickGroup && presetMissing && !admin && <p className="error" style={{ marginBottom: 8 }}>{tr('В клубе нет группы «{presetTeam}», поэтому матч для нее не сохранить. Вернитесь и выберите другую команду.', { presetTeam })}</p>}
      {canPickGroup && presetMissing && admin && <p className="muted" style={{ marginBottom: 8 }}>{tr('Команда «{presetTeam}» без группы: состав собирайте поиском по игрокам клуба.', { presetTeam })}</p>}
      {canPickGroup && !presetMissing && matchGroups.length > 1 && (
        <select className="ks-select" aria-label={tr('Группа')} value={(wholeTeam && hasLetter(groupName) ? 't:' : 'g:') + gid} onChange={e => {
          const whole = e.target.value.startsWith('t:');
          const next = e.target.value.slice(2);
          if (next === gid && whole === wholeTeam) return;
          saveGate.current = null;
          setWholeTeam(whole); setGid(next);
        }}>
          {matchGroups.map((g, i) => {
            const lettered = hasLetter(g.name);
            const firstOfTeam = lettered && matchGroups.findIndex(x => matchTeam(x.name) === matchTeam(g.name)) === i;
            return [
              firstOfTeam && <option key={'t' + g.id} value={'t:' + g.id}>{tr('{team} (все группы)', { team: matchTeam(g.name) })}</option>,
              <option key={g.id} value={'g:' + g.id}>{g.name}</option>,
            ];
          })}
        </select>
      )}
      {scopeGone && <div className="ks-card" role="alert">
        <p className="error">{goneText}</p>
        <button type="button" className="ks-btn secondary" onClick={reloadRoster}>{tr('Проверить еще раз')}</button>
      </div>}
      {match && admin && <p className="muted" style={{ marginBottom: 8 }}>{tr('Команда: {team}', { team: match.team })}</p>}
      <label className="ks-label" htmlFor="m-date">{tr('Дата')}</label>
      <input id="m-date" className="ks-input" type="date" value={date} disabled={rsvpLocked} onChange={e => { setDate(e.target.value); setMsg(null); }} />
      <label className="ks-label" htmlFor="m-opp">{tr('Соперник')}</label>
      <input id="m-opp" className="ks-input" value={opp} disabled={rsvpLocked} onChange={e => setOpp(e.target.value)} placeholder={tr('Название команды')} maxLength={80} />
      {rsvpLocked && <p className="muted" style={{ fontSize: 13 }}>{tr('Дата и соперник этого матча меняются в разделе «Состав и ответы», здесь только отметки игроков и счет.')}</p>}
      <p className="ks-label">{tr('Счет (наша команда : соперник)')}</p>
      <div className="ks-line">
        <input className="ks-input" style={{ width: 90 }} inputMode="numeric" aria-label={tr('Забила наша команда')} value={gf} onChange={e => setGf(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="—" />
        <b>:</b>
        <input className="ks-input" style={{ width: 90 }} inputMode="numeric" aria-label={tr('Забил соперник')} value={ga} onChange={e => setGa(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="—" />
      </div>
      <label className="ks-check" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={technical} onChange={e => { setTechnical(e.target.checked); setMsg(null); }} />
        <span>{tr('Технический результат (матч не играли)')}</span>
      </label>
      {technical && <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{tr('За технический результат баллы игрокам не начисляются. Счет остается в статистике команды.')}</p>}
      <h2 className="ks-sub">{tr('Состав')}{Object.values(lines).some(l => l.played) ? tr(' · играло {x}', { x: Object.values(lines).filter(l => l.played).length }) : ''}</h2>
      <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
        {tr('Баллы начисляются автоматически, когда внесен счет, только тем, кто играл: оценка тренера от D до A+, лучшему игроку матча еще +1, всего не больше 6 за матч. Голы и результат команды на баллы игрока не влияют. За технический результат баллов нет.')}
      </p>
      {savedId && rsvpLocked && invitedIds.length > 0 && <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{tr('Приглашенных добавляют и убирают в разделе «Состав и ответы»; здесь отмечается, кто играл.')}</p>}
      {scopeGone ? null : players.length === 0 ? (
        <EmptyState icon="users" title={tr('В составе пока никого')} text={tr('Найдите игрока ниже, чтобы добавить его в состав.')} />
      ) : (
        lineupPlayers.map(p => (
          <div className="ks-card" key={p.id}>
            <label className="ks-check">
              <input type="checkbox" checked={line(p.id).played} onChange={e => setLine(p.id, { played: e.target.checked, goals: e.target.checked ? line(p.id).goals : 0, rating: e.target.checked ? line(p.id).rating : null })} />
              <span style={{ overflowWrap: 'anywhere' }}>{p.full_name}</span>
            </label>
            {line(p.id).played && (
              <>
                <div className="ks-line" style={{ marginTop: 12 }}>
                  <span className="ks-muted">{tr('Голы')}</span>
                  <Stepper label={tr('Голы: {full_name}', { full_name: p.full_name })} value={line(p.id).goals} max={30} onChange={n => setLine(p.id, { played: true, goals: n, rating: line(p.id).rating })} />
                </div>
                <div className="ks-line" role="group" aria-label={tr('Оценка тренера: {full_name}', { full_name: p.full_name })} style={{ marginTop: 14, rowGap: 8 }}>
                  <span className="ks-muted">{tr('Оценка')}</span>
                  {[1, 2, 3, 4, 5].map(n => (
                    <button key={n} type="button" className={`ks-btn sm ${line(p.id).rating === n ? '' : 'secondary'}`} style={{ width: 'auto', minWidth: 40 }} aria-pressed={line(p.id).rating === n} aria-label={tr('Оценка {n}: {full_name}', { n: ratingLetter(n) ?? n, full_name: p.full_name })} onClick={() => setLine(p.id, { ...line(p.id), played: true, rating: line(p.id).rating === n ? null : n })}>{ratingLetter(n)}</button>
                  ))}
                </div>
                {ratingModel && line(p.id).rating !== null && gf !== '' && !technical && <p className="muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Баллов за матч: {x}', { x: matchPoints(line(p.id).rating, bestId === p.id) })}</p>}
                <button type="button" className={`ks-btn ${bestId === p.id ? '' : 'secondary'}`} style={{ marginTop: 14, minHeight: 40 }} aria-pressed={bestId === p.id} onClick={() => { setBestId(bestId === p.id ? null : p.id); setMsg(null); }}>
                  {bestId === p.id ? tr('★ Лучший игрок матча') : tr('Назначить лучшим игроком')}
                </button>
              </>
            )}
            {savedId && !invitedIds.includes(p.id) && ( // приглашенных RSVP-матча «Убрать из матча» не стирает: приглашение остается, для «не играл» снимается галочка
              <button type="button" className="ks-btn secondary" style={{ marginTop: 8, minHeight: 40 }} disabled={busy} aria-label={tr('Убрать из матча: {full_name}', { full_name: p.full_name })} onClick={() => void removeFromMatch(p)}>
                {tr('Убрать из матча')}
              </button>
            )}
          </div>
        ))
      )}
      {shownIds && !showAll && players.some(p => !shownIds.includes(p.id) && !line(p.id).played) && (
        <button type="button" className="ks-btn secondary" onClick={() => setShowAll(true)}>{tr('Показать всех игроков команды ({n})', { n: players.filter(p => !shownIds.includes(p.id) && !line(p.id).played).length })}</button>
      )}
      {!scopeGone && (
        <>
          <h2 className="ks-sub">{tr('Добавить в состав')}</h2>
          <div style={{ marginBottom: 16 }}>
            <PlayerSearch id="ks-add-player" ariaLabel={tr('Найти игрока')} placeholder={tr('Фамилия или имя игрока (от 2 букв)')} datalist exclude={id => players.some(p => p.id === id)}
              onPick={f => { setPlayers(list => [...(list ?? []), f].sort((a, b) => a.full_name.localeCompare(b.full_name))); setShownIds(ids => (ids ? [...ids, f.id] : ids)); }} />
          </div>
        </>
      )}
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
      {/* взнос можно назначить и отметить оплаты до игры: добавляются все игроки из состава формы, а не только отмеченные «Играл» */}
      {feeMode && savedId && (
        <EventFees mode="match" rsvp={rsvpLocked} coach={!admin} eventId={savedId} reloadKey={reload} onChanged={() => undefined} playedIds={players.filter(p => line(p.id).played).map(p => p.id)} addable={players.map(p => ({ id: p.id, name: p.full_name }))} />
      )}
      {/* Гостевой матчевый взнос отдельно от взноса соревнования и только с явно заданной суммой. */}
      {!feeMode && admin && savedId && rosterOf && (
        <>
          {guests.length > 0 && <p className="muted">{tr('Не заявлены в этом чемпионате, разовый взнос за матч: {names}.', { names: guests.map(g => g.full_name).join(', ') })}</p>}
          <EventFees mode="match" guest eventId={savedId} reloadKey={reload} onChanged={() => undefined} />
        </>
      )}
      {!native && (
        <button type="button" className="ks-btn" disabled={!maySave} onClick={() => void save()}>
          {tr('Сохранить матч')}
        </button>
      )}
      {confirmDialog}
    </Wrap>
  );
}

// Единый экран матча с подтверждением (PR 1 «Один матч — один экран»): разделы «Состав и ответы» (RsvpDetail) и «Результат» (MatchForm).
// Раздел по умолчанию определяет момент начала матча (starts_at, абсолютное время); оба раздела остаются в памяти, чтобы несохраненные правки не терялись.
// «Состав и ответы» всегда загружается (скрытым, если открыт «Результат»): он дает актуальный статус матча, а форма результата строится по свежей строке матча.
// Когда в «Составе» что-то изменилось (соперник, перенос, приглашенные), форма результата перечитывается; если в ней есть несохраненные отметки,
// сохранение блокируется до явного «Обновить форму», иначе форма отправила бы устаревшие дату, соперника и состав.
type HubTab = 'roster' | 'result';
type HubCtl = { onDirty: (dirty: boolean) => void; blocked: string | null };
const HUB_COLS = 'id, club_id, team, played_on, opponent, goals_for, goals_against, technical, lifecycle_status, starts_at';
function MatchHub({ match, groups, admin, note, onBack, renderResult }: { match: Match; groups: CoachGroup[]; admin: boolean; note?: Note; onBack: () => void; renderResult: (row: Match, active: boolean, ctl: HubCtl) => React.ReactNode }) {
  const { isCurrent } = useTodayMutations();
  const [live, setLive] = useState<{ lifecycle_status?: string; starts_at?: string | null; opponent?: string | null; team?: string }>({ lifecycle_status: match.lifecycle_status, starts_at: match.starts_at, opponent: match.opponent, team: match.team });
  const [tab, setTab] = useState<HubTab>(() => (match.starts_at && new Date(match.starts_at).getTime() <= Date.now() ? 'result' : 'roster'));
  const [opened, setOpened] = useState(() => tab === 'result');
  const [row, setRow] = useState<{ rev: number; match: Match } | null>(null); // свежая строка матча и номер ее чтения
  const [form, setForm] = useState<{ rev: number; match: Match } | null>(null); // строка, с которой собрана форма результата
  const [dirty, setDirty] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const rev = useRef(0);
  const choose = (t: HubTab) => { setTab(t); if (t === 'result') setOpened(true); };
  const refreshRow = async () => {
    if (!isCurrent()) return;
    const my = ++rev.current;
    const r = await supabase.from('matches').select(HUB_COLS).eq('id', match.id).maybeSingle();
    if (!isCurrent() || my !== rev.current) return; // пришел более новый ответ
    if (r.error) return setRowError(errMsg(r.error));
    if (!r.data) return setRowError(tr('Матч не найден'));
    setRowError(null);
    setRow({ rev: my, match: r.data as Match });
  };
  useEffect(() => { if (retry > 0) void refreshRow(); }, [retry]); // eslint-disable-line react-hooks/exhaustive-deps
  // форма собирается по первой прочитанной строке и обновляется на лету, пока в ней нет несохраненных отметок
  useEffect(() => {
    if (row && (!form || (!dirty && row.rev !== form.rev))) setForm(row);
  }, [row, form, dirty]);
  const stale = Boolean(row && form && row.rev !== form.rev);
  const status = live.lifecycle_status;
  const tabs: [HubTab, string][] = [['roster', tr('Состав и ответы')], ['result', tr('Результат')]];
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{live.opponent !== undefined && live.team ? (live.opponent ? `${live.team} · ${live.opponent}` : tr('{team} · соперник не указан', { team: live.team })) : (match.opponent ? `${match.team} · ${match.opponent}` : tr('{team} · соперник не указан', { team: match.team }))}</h1>
      <div role="tablist" aria-label={tr('Разделы матча')} style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" id={`hub-tab-${k}`} aria-controls={`hub-panel-${k}`} aria-selected={tab === k} tabIndex={tab === k ? 0 : -1} className={`ks-btn ${tab === k ? '' : 'secondary'}`} style={{ flex: 1, minHeight: 44 }} onClick={() => choose(k)}
            onKeyDown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const n: HubTab = k === 'roster' ? 'result' : 'roster'; choose(n); document.getElementById(`hub-tab-${n}`)?.focus(); } }}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" id="hub-panel-roster" aria-labelledby="hub-tab-roster" hidden={tab !== 'roster'}>
        <RsvpDetail id={match.id} groups={groups} admin={admin} onBack={onBack} note={note} embedded onOpenResult={() => choose('result')} onLoaded={(m: RsvpMatch) => { setLive({ lifecycle_status: m.lifecycle_status, starts_at: m.starts_at, opponent: m.opponent, team: m.team }); void refreshRow(); }} />
      </div>
      {opened && (
        <div role="tabpanel" id="hub-panel-result" aria-labelledby="hub-tab-result" hidden={tab !== 'result'}>
          {status === 'draft' || status === 'cancelled'
            ? <p className="muted">{status === 'cancelled' ? tr('Результат вносится после публикации и начала матча; отмененный матч результата не имеет.') : tr('Результат вносится после публикации и начала матча.')}</p>
            : rowError
              ? <Failure title={tr('Не удалось загрузить матч')} text={rowError} onRetry={() => setRetry(n => n + 1)} />
              : !form
                ? <Loading />
                : (
                  <>
                    {stale && (
                      <div className="card" role="status" style={{ marginBottom: 12 }}>
                        <p>{tr('В разделе «Состав и ответы» данные матча изменились. Сохранение отметок заблокировано, чтобы не затереть изменения.')}</p>
                        <button type="button" className="ks-btn secondary" style={{ minHeight: 44 }} onClick={() => { setDirty(false); if (row) setForm(row); }}>{tr('Обновить форму (несохраненные отметки сбросятся)')}</button>
                      </div>
                    )}
                    <div key={form.rev}>{renderResult(form.match, tab === 'result', { onDirty: setDirty, blocked: stale ? tr('Данные матча изменились в разделе «Состав и ответы». Обновите форму.') : null })}</div>
                  </>
                )}
        </div>
      )}
    </main>
  );
}

/** Черновики, созданные одной серией (общий series_id), по турниру; независимые черновики сюда не попадают (ревью #1053). */
function seriesGroups(matches: Match[], tours: Map<string, Tour>, eventId: string): { id: string; items: { id: string; starts_at: string | null; opponent: string | null }[] }[] {
  const by = new Map<string, { id: string; starts_at: string | null; opponent: string | null }[]>();
  for (const m of matches) {
    if (m.lifecycle_status !== 'draft' || !m.series_id || tours.get(m.id)?.tournament_id !== eventId) continue;
    const g = by.get(m.series_id) ?? [];
    g.push({ id: m.id, starts_at: m.starts_at ?? null, opponent: m.opponent });
    by.set(m.series_id, g);
  }
  return [...by.entries()].filter(([, g]) => g.length >= 2).map(([id, items]) => ({ id, items }));
}
