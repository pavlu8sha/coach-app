import { useEffect, useState } from 'react';
import { groupInOrder, errMsg } from '../lib/coach';
import { useNavState } from '../nav';
import { loadMyChildren } from '../lib/myChildren';
import { supabase } from '../lib/supabase';
import { currentUserId } from '../lib/auth';
import { MATCH_DURATION_KEY, matchDurationFor, type ScopedValues, type SettingValues } from '../lib/clubSettings';
import { teamResults } from '../lib/teamResults';
import { EmptyState, ListRow, Pill, Segmented, SkeletonRows, type Tone } from '../ui/components';
import { type MyRsvp } from '../lib/matchRsvp';
import Message, { Failure, Loading } from './Message';
import RsvpSection from './MatchRsvp';
import MatchResultRow, { ResultTiles } from '../ui/MatchResultRow';
import { participation, type Part } from '../lib/parentMatches';
import { tr } from '../i18n';
import { loadPlayerSex, playedWord, type Sex } from '../lib/playerSex';
import { tbilisiNow } from '../lib/extraSessionPhase';

interface Kid { id: string; name: string; sex?: Sex | null }
interface Match { id: string; team: string; played_on: string; opponent: string | null; goals_for: number | null; goals_against: number | null }
// Команда матча совпадает с группой по названию или по названию без суффикса -A/-B/-C («U10-A» → «U10»); то же правило в can_see_team (миграция 0048)
export function teamNames(groupNames: string[]): string[] {
  return [...new Set(groupNames.flatMap(n => [n, n.replace(/-[ABC]$/, '')]))];
}
type Filter = 'all' | 'upcoming' | 'past';
type ScoreCheck = 'loading' | 'success' | 'error';
export interface Tour { match_id: string; tournament_name: string | null; tournament_kind: string | null; match_kind: string | null }
interface MyTour { id: string; team: string; kind: string; name: string | null; starts_on: string | null; games: number; status?: string; cancel_reason?: string | null }
const FORM: Record<'w' | 'd' | 'l', { letter: string; name: string; tone: Tone }> = { w: { letter: tr('В'), name: tr('Победа'), tone: 'success' }, d: { letter: tr('Н'), name: tr('Ничья'), tone: 'warning' }, l: { letter: tr('П'), name: tr('Поражение'), tone: 'danger' } };
const KIND_LABEL: Record<string, string> = { championship: tr('Чемпионат'), festival: tr('Фестиваль'), cup: tr('Кубок') };
const FRIENDLY = 'friendly';
// подпись турнира для фильтра: название, иначе тип; товарищеские — отдельным пунктом
// матч без турнира считается товарищеским (так же в статистике: миграция 0060)
export const tourLabel = (t: Tour | undefined) => (t && (t.match_kind === FRIENDLY || (!t.tournament_name && !t.tournament_kind)) ? tr('Товарищеские') : t?.tournament_name ?? (t?.tournament_kind ? KIND_LABEL[t.tournament_kind] ?? null : null));

const matchWord = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? tr('матч') : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? tr('матча') : tr('матчей'));
const fmtDate = (iso: string) => iso.split('-').reverse().join('.');
// #1347: «сегодня» по календарному дню клуба (0429), как в календаре родителя (0353), а не по часовому поясу телефона
const today = () => tbilisiNow().day;

const isResult = (m: Match) => m.goals_for !== null && m.goals_against !== null;

// Матчи групп, в которых играют дети текущего пользователя: ближайшие и сыгранные.
export default function Matches({competitionEntry}: {competitionEntry?: import('react').ReactNode} = {}) {
  const [matches0, setMatches] = useState<Match[] | null>(null);
  const [multi, setMulti] = useState(false);
  const [noGroups, setNoGroups] = useState(false);
  const [ungrouped, setUngrouped] = useState<string[]>([]); // привязанные дети без группы (#733): состояние отличается от «нет привязанных детей»
  const [kids, setKids] = useState<Kid[]>([]);
  const [parts, setParts] = useState<Map<string, Part>>(new Map()); // «матч|ребенок» → участие
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useNavState<Filter>('pm.filter', 'all', { persist: { kind: 'enum', values: ['all', 'upcoming', 'past'] } });
  const [tours, setTours] = useState<Map<string, string>>(new Map()); // матч → подпись турнира
  const [myTours, setMyTours] = useState<MyTour[]>([]); // турниры ребенка, в том числе без матчей
  const [tour, setTour] = useNavState('pm.tour', ''); // название турнира на диск не пишем
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false); // идет загрузка: «Повторить» на это время отключена
  const [rsvpFailed, setRsvpFailed] = useState(false); // загрузка подтверждений не удалась (#737): это не «подтверждений нет»
  const [rsvp, setRsvp] = useState<MyRsvp[]>([]); // матчи с подтверждением участия (миграция 0134); без нее список пуст
  const [scoreCheck, setScoreCheck] = useState<ScoreCheck>('loading'); // проверка счета матчей с подтверждением: до успеха «счета нет» неизвестно (#770, #804)
  const [rsvpScored, setRsvpScored] = useState<Set<string>>(new Set()); // матчи с подтверждением, у которых внесен счет
  const [durations, setDurations] = useState<{ values: SettingValues; scoped: ScopedValues }>({ values: {}, scoped: {} }); // длительность матча из настроек клуба (0168)

  useEffect(() => {
    // устаревший ответ (перекрывающиеся перезагрузки, #737) не применяется: после каждого ожидания проверяем, что эта загрузка последняя
    let cancelled = false;
    setLoading(true);
    // после ошибки оставляем error: блок с повтором остается видимым и на время новой проверки; при обычной перезагрузке счет снова неизвестен
    setScoreCheck(s => s === 'error' ? 'error' : 'loading');
    const load = async () => {
      const who = await currentUserId();
      if (cancelled) return;
      if (who.error !== undefined) return setError(who.error);
      const me = who.id;
      const links = await loadMyChildren();
      if (cancelled) return;
      if (links.error) return setError(errMsg(links.error));
      const ps = (links.kids ?? []).map(k => ({ id: k.player_id, full_name: k.full_name, groups: k.group_name ? { name: k.group_name } : null }));
      const names = [...new Set(ps.map(p => p.groups?.name as string | undefined).filter((n): n is string => Boolean(n)))];
      const ids = ps.map(p => p.id as string);
      // #864: пол детей для «играла»; ошибка не ломает экран (подписи как раньше)
      const sexes = await loadPlayerSex(ids);
      if (cancelled) return;
      const myKids = ps.map(p => ({ id: p.id as string, name: (p.full_name ?? '') as string, sex: sexes.get(p.id as string) ?? null }));
      setKids(myKids);
      setMulti(names.length > 1);
      setNoGroups(!names.length);
      setUngrouped(ps.filter(p => !p.groups?.name).map(p => (p.full_name ?? '') as string).filter(Boolean));
      // нет привязанных детей: запросы не нужны. Ребенок без группы (#1285) идет дальше: личные приглашения от группы не зависят
      if (!ids.length) return setMatches([]);
      // участие своих детей: база отдает родителю только записи его ребенка (без чужих голов)
      const mp = await supabase.from('match_players').select('match_id, player_id, played, goals, best, performance_rating').in('player_id', myKids.map(k => k.id));
      if (cancelled) return;
      if (mp.error) return setError(errMsg(mp.error));
      const map = new Map<string, Part>();
      for (const r of (mp.data ?? []) as { match_id: string; player_id: string; played: boolean; goals: number; best?: boolean; performance_rating?: number | null }[]) map.set(`${r.match_id}|${r.player_id}`, { played: r.played, goals: r.goals, best: r.best, rating: r.performance_rating });
      setParts(map);
      const rs = await supabase.rpc('match_rsvp_my_matches');
      if (cancelled) return;
      setRsvpFailed(Boolean(rs.error)); // ошибку не выдаем за пустой список: ниже показывается блок с повтором
      const rsRows = rs.error ? [] : ((rs.data ?? []) as MyRsvp[]);
      setRsvp(rsRows);
      // счет прошедших матчей с подтверждением: без него статус «Прошел» не определить
      const rsIds = [...new Set(rsRows.map(r => r.match_id))];
      // сбой сети (отклоненный запрос) тоже ошибка проверки счета, а не «счета нет»
      let sc: { error?: unknown; data?: unknown } | null = null;
      if (rsIds.length) {
        try {
          sc = await supabase.from('matches').select('id, goals_for, goals_against').in('id', rsIds);
        } catch (e) {
          console.error('Matches.score', e);
          sc = { error: e, data: null };
        }
      }
      if (cancelled) return;
      // длительность матча по командам; без миграции 0168 или при ошибке действует 90 минут
      const du = rsIds.length ? await supabase.rpc('match_duration_minutes') : null;
      if (cancelled) return;
      const dv: SettingValues = {};
      const dt: Record<string, string> = {};
      for (const x of ((du && !du.error ? du.data : null) ?? []) as { team: string | null; value: string | null }[]) {
        if ((x.team ?? '') === '') dv[MATCH_DURATION_KEY] = x.value ?? '';
        else dt[x.team as string] = x.value ?? '';
      }
      setDurations({ values: dv, scoped: { [MATCH_DURATION_KEY]: dt } });
      // ошибка или некорректный ответ проверки счета не равны «счета нет»: матчи с неизвестным счетом ниже скрываются, показывается блок с повтором
      const scoreBad = Boolean(sc && (sc.error || !Array.isArray(sc.data)));
      setRsvpScored(new Set(scoreBad ? [] : ((sc?.data ?? []) as { id: string; goals_for: number | null; goals_against: number | null }[]).filter(x => x.goals_for !== null && x.goals_against !== null).map(x => x.id)));
      setScoreCheck(scoreBad ? 'error' : 'success');
      // без группы командных матчей и турниров нет: остаются личные приглашения выше (#1285)
      // и матчи с подтвержденным участием ребенка (played = true): участие от группы не зависит, как в календаре (#1347)
      if (!names.length) {
        setTours(new Map());
        setMyTours([]);
        const playedIds = [...new Set([...map.entries()].filter(([, v]) => v.played).map(([k]) => k.split('|')[0]))];
        if (!playedIds.length) return setMatches([]);
        const own = await supabase.from('matches').select('id, team, played_on, opponent, goals_for, goals_against').in('id', playedIds);
        if (cancelled) return;
        if (own.error) return setError(errMsg(own.error));
        return setMatches(((own.data ?? []) as Match[]).sort((a, b) => (a.played_on < b.played_on ? 1 : -1)));
      }
      const m = await supabase.from('matches').select('id, team, played_on, opponent, goals_for, goals_against').in('team', teamNames(names)).order('played_on', { ascending: false }).limit(100);
      if (cancelled) return;
      if (m.error) return setError(errMsg(m.error));
      const rows = (m.data ?? []) as Match[];
      // матчи другой команды, в которых играл ребенок (например, гостем)
      const extraIds = [...new Set([...map.entries()].filter(([, v]) => v.played).map(([k]) => k.split('|')[0]))].filter(id => !rows.some(r => r.id === id));
      if (extraIds.length) {
        const ex = await supabase.from('matches').select('id, team, played_on, opponent, goals_for, goals_against').in('id', extraIds);
        if (cancelled) return;
        if (ex.error) return setError(errMsg(ex.error));
        rows.push(...((ex.data ?? []) as Match[]));
        rows.sort((a, b) => (a.played_on < b.played_on ? 1 : -1));
      }
      // турнир нужен только для фильтра: при ошибке просто не показываем фильтр
      const trs = rows.length ? await supabase.rpc('match_tournaments', { p_match_ids: rows.map(m => m.id) }) : { data: [] as Tour[], error: null };
      if (cancelled) return;
      const tm = new Map<string, string>();
      for (const t of (trs.data ?? []) as Tour[]) { const l = tourLabel(t); if (l) tm.set(t.match_id, l); }
      setTours(tm);
      // турниры ребенка без матчей: в источнике могут быть только состав и взносы
      const mt = await supabase.rpc('my_tournaments');
      if (cancelled) return;
      setMyTours(((mt.data ?? []) as MyTour[]).filter(t => t.games === 0));
      setMatches(rows);
    };
    void load().finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reload]);

  if (error) { const retry=()=>{setError(null);setReload(n=>n+1);}; return competitionEntry?<main className="page"><h1>{tr('Матчи')}</h1>{competitionEntry}<EmptyState icon="alert" title={tr('Не удалось загрузить матчи')} text={error} action={{label:tr('Повторить'),run:retry}}/></main>:<Failure title={tr('Не удалось загрузить матчи')} text={error} onRetry={retry}/>; }
  if (!matches0) return competitionEntry?<main className="page"><h1>{tr('Матчи')}</h1>{competitionEntry}<SkeletonRows count={3} card/></main>:<Loading title={tr('Матчи')} card rows={3}/>;
  let matches = matches0;
  const nameList = ungrouped.join(', ');
  if (noGroups && ungrouped.length && !rsvp.length && !rsvpFailed && !matches.length) {
    // ребенок привязан, но группу ему еще не назначили: это не «связь не подтверждена».
    // Если есть личное приглашение, его загрузка не удалась или есть матч с участием ребенка, показываем экран целиком (#1285, #1347)
    return <main className="page"><h1>{tr('Матчи')}</h1>{competitionEntry}<EmptyState icon="trophy" title={tr('Группа еще не назначена')} text={tr('Матчи появятся, когда администратор клуба назначит группу: {nameList}.', { nameList })} /></main>;
  }
  if (noGroups && !ungrouped.length) return <main className="page"><h1>{tr('Матчи')}</h1>{competitionEntry}<EmptyState icon="box" title={tr('Пока пусто')} text={tr('Матчи появятся, когда администратор подтвердит связь с ребенком.')} /></main>;

  const t = today();
  // матчи с подтверждением показываются карточками ниже и в общем списке не дублируются
  // со счетом матч переходит в «Результаты» и в итоги команды; отмененный остается карточкой
  // пока проверка счета не завершилась успешно (идет или ошибка), начавшиеся неотмененные матчи с подтверждением не показываем ни карточкой «результат не внесен», ни в общем списке: счет неизвестен
  const isUpcomingRsvp = (r: MyRsvp) => r.lifecycle_status === 'published' && new Date(r.starts_at).getTime() > Date.now();
  const scoreUnknown = (r: MyRsvp) => scoreCheck !== 'success' && r.lifecycle_status !== 'cancelled' && !isUpcomingRsvp(r);
  const rsvpShown = rsvp.filter(r => !scoreUnknown(r));
  const rsvpIds = new Set(rsvp.filter(r => r.lifecycle_status === 'cancelled' || !rsvpScored.has(r.match_id)).map(r => r.match_id));
  matches = matches.filter(m => !rsvpIds.has(m.id));
  const hasRsvpUpcoming = rsvpShown.some(isUpcomingRsvp);
  const hasRsvpPast = rsvpShown.some(r => !isUpcomingRsvp(r) && (r.lifecycle_status === 'cancelled' || !rsvpScored.has(r.match_id)));
  // ближайшие: приглашенные матчи показывает блок подтверждения выше, здесь только матчи, где ребенок отмечен как игравший.
  // Та же проверка, что в календаре (0353): приглашение или played; строка состава с played = false матч не открывает (#1284).
  // Матч команды, на который ребенка не пригласили, сюда не попадает (правило Павла 18.12); «Результаты» команды остаются.
  const upcoming = matches.filter(m => m.played_on >= t && m.goals_for === null && kids.some(k => parts.get(`${m.id}|${k.id}`)?.played === true)).reverse();
  // сыгранные: со счетом, а также прошедшие без счета (например, товарищеские без результата): их тоже показываем, но в итоги команды они не входят
  const finished = (m: Match) => isResult(m) || m.played_on < t;
  const tourNames = [...new Set(matches.filter(finished).map(m => tours.get(m.id)).filter((n): n is string => Boolean(n)))].sort();
  const played = matches.filter(finished).filter(m => !tour || tours.get(m.id) === tour);
  const past = played.filter(isResult);
  const res = teamResults(past.map(m => ({ played_on: m.played_on, opponent: m.opponent, goals_for: m.goals_for ?? 0, goals_against: m.goals_against ?? 0 })));
  const showUpcoming = filter !== 'past';
  const showPast = filter !== 'upcoming';
  const eventCards = myTours.filter(e => filter === 'upcoming' ? e.status !== 'cancelled' && (e.starts_on ?? '') >= t : filter === 'past' ? (!e.starts_on || e.starts_on < t) : true);
  const sub = (m: Match) => [fmtDate(m.played_on), ...(multi ? [m.team] : [])].join(' · ');
  // «играл, голов: N» показываем только там, где запись об участии есть; отсутствие записи не значит «не играл»
  const kidShort = (n: string) => n.split(/\s+/)[1] ?? n;
  const lines = (m: Match) =>
    kids.flatMap(k => {
      const r = parts.get(`${m.id}|${k.id}`);
      return r?.played ? [`${kids.length > 1 ? kidShort(k.name) + ': ' : ''}${playedWord(k.sex)}${r.goals > 0 ? tr(', голов: {goals}', { goals: r.goals }) : ''}`] : [];
    });

  const kidRows = (m: Match) => kids.map(k => { const r = parts.get(`${m.id}|${k.id}`); return { name: kids.length > 1 ? kidShort(k.name) : undefined, status: participation(r), goals: r?.goals, best: r?.best, rating: r?.rating, sex: k.sex }; });

  return (
    <main className="page">
      <h1>{tr('Матчи')}</h1>{competitionEntry}
      {ungrouped.length > 0 && (
        <p className="ks-card note" role="status">
          {tr('Группа еще не назначена: {nameList}. Матчи команды появятся после назначения группы.', { nameList })}
        </p>
      )}
      {rsvpFailed && (
        <div className="ks-card" role="alert">
          <b>{tr('Не удалось загрузить подтверждения участия')}</b>
          <p className="muted note">{tr('Матчи ниже показаны без запросов на подтверждение. Это не значит, что отвечать не нужно: повторите загрузку.')}</p>
          <button type="button" className="ks-btn secondary" disabled={loading} onClick={() => setReload(n => n + 1)}>
            {loading ? tr('Загружаю…') : tr('Повторить')}
          </button>
        </div>
      )}
      {scoreCheck === 'error' && (
        <div className="ks-card" role="alert">
          <b>{tr('Не удалось проверить результаты матчей')}</b>
          <p className="muted note">{tr('Часть прошедших матчей скрыта: пока неизвестно, внесен ли по ним счет. Повторите загрузку.')}</p>
          <button type="button" className="ks-btn secondary" disabled={loading} onClick={() => setReload(n => n + 1)}>
            {loading ? tr('Загружаю…') : tr('Повторить')}
          </button>
        </div>
      )}
      <Segmented
        mode="filter"
        label={tr('Фильтр матчей')}
        value={filter}
        onChange={setFilter}
        items={[
          { value: 'all', label: tr('Все') },
          { value: 'upcoming', label: tr('Предстоящие') },
          { value: 'past', label: tr('Прошедшие') },
        ]}
      />

      {tourNames.length > 0 && filter !== 'upcoming' && (
        <select aria-label={tr('Турнир')} className="ks-select" value={tour} onChange={e => setTour(e.target.value)}>
          <option value="">{tr('Все турниры')}</option>
          {tourNames.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      )}

      {eventCards.length > 0 && (
        <>
          <h2 className="ks-sub">{tr('Турниры')}</h2>
          {eventCards.map(e => (
            <ListRow key={e.id} title={e.name ?? KIND_LABEL[e.kind] ?? tr('Турнир')} sub={[e.starts_on ? fmtDate(e.starts_on) : '', e.team, e.status === 'cancelled' ? `${tr('Турнир отменен')}${e.cancel_reason ? `: ${e.cancel_reason}` : ''}` : tr('Матчей пока нет')].filter(Boolean)} end={e.status === 'cancelled' ? <Pill tone="neutral">{tr('Отменен')}</Pill> : <Pill tone="primary">{tr('Турнир')}</Pill>} />
          ))}
        </>
      )}

      {/* без группы итогов команды нет: личные матчи ребенка не равны результатам команды (#1347) */}
      {filter !== 'upcoming' && !noGroups && res.games > 0 && (
        <div className="ks-card" aria-label={tr('Итоги команды')}>
          <div className="ks-line"><span>{tr('Сыграно: {games}', { games: res.games })}</span></div>
          <ResultTiles wins={res.wins} draws={res.draws} losses={res.losses} />
          <div className="ks-line" style={{ marginTop: 10 }}>
            <span className="ks-muted">{tr('Последние матчи')}</span>
            <span role="list" aria-label={tr('Последние матчи')} style={{ display: 'inline-flex', gap: 4 }}>
              {res.form.map((k, i) => <span role="listitem" key={i} aria-label={FORM[k].name}><Pill tone={FORM[k].tone}>{FORM[k].letter}</Pill></span>)}
            </span>
          </div>
          <div className="ks-line"><span className="ks-muted">{tr('Мячи: {goalsFor}:{goalsAgainst}', { goalsFor: res.goalsFor, goalsAgainst: res.goalsAgainst })}</span>{res.unbeaten > 1 && <span className="ks-muted">{tr('Без поражений: {unbeaten}', { unbeaten: res.unbeaten })}</span>}</div>
          {res.best && <div className="ks-line"><span className="ks-muted">{tr('Лучший матч: {name}', { name: res.best.opponent ?? tr('Матч') })}</span><span className="ks-score">{res.best.goals_for}:{res.best.goals_against}</span></div>}
        </div>
      )}

      {showUpcoming && (
        <>
          <RsvpSection rows={rsvpShown} part="upcoming" onChanged={() => setReload(n => n + 1)} />
          {filter === 'all' && upcoming.length > 0 && <h2 className="ks-sub">{tr('Ближайшие')}</h2>}
          {upcoming.map(m => (
            <ListRow key={m.id} title={m.opponent ?? tr('Соперник уточняется')} sub={[sub(m), ...lines(m)]} end={<Pill tone="primary">{tr('Предстоит')}</Pill>} />
          ))}
          {filter === 'upcoming' && upcoming.length === 0 && !hasRsvpUpcoming && !rsvpFailed && <EmptyState icon="trophy" title={tr('Нет ближайших матчей')} text={tr('Когда ребенка пригласят на матч, он появится здесь.')} />}
        </>
      )}

      {showPast && (
        <>
          <RsvpSection rows={rsvpShown} part="past" scored={rsvpScored} durationMin={team => matchDurationFor(durations.values, durations.scoped, team)} onChanged={() => setReload(n => n + 1)} />
          {filter === 'all' && played.length > 0 && <h2 className="ks-sub">{tr('Результаты')}</h2>}
          {groupInOrder(played, m => m.played_on.slice(0, 7)).map(([ym, items]) => (
            <details className="ks-group" key={ym}>
              <summary><div className="ks-line"><b>{ym.slice(5)}.{ym.slice(0, 4)}</b><span className="muted">{items.length} {matchWord(items.length)}</span></div></summary>
              {items.map(m => {
                const friendly = tours.get(m.id) === tr('Товарищеские');
                return <MatchResultRow key={m.id} title={m.opponent ?? (isResult(m) ? tr('Матч') : friendly ? tr('Товарищеская игра') : tr('Матч'))} meta={sub(m)} gf={m.goals_for} ga={m.goals_against} kids={kidRows(m)} />;
              })}
            </details>
          ))}
          {filter === 'past' && played.length === 0 && !hasRsvpPast && !rsvpFailed && scoreCheck === 'success' && <EmptyState icon="trophy" title={tr('Нет результатов')} text={tr('Сыгранных матчей пока нет.')} />}
        </>
      )}

      {filter === 'all' && upcoming.length === 0 && played.length === 0 && eventCards.length === 0 && !rsvp.length && !rsvpFailed && scoreCheck === 'success' && <EmptyState icon="trophy" title={tr('Матчей пока нет')} text={tr('Ближайшие матчи и результаты появятся здесь.')} />}
    </main>
  );
}
