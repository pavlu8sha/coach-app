import { clubDay } from '../lib/clubTime';
import { SectionTabs } from '../ui/SectionTabs';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavState } from '../nav';
import { fmtDate, playerTeam, plural, errMsg } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import { fetchLedgerTotals } from '../lib/pointsLedger';
import { firstRecordDate, participation, resultKind, type Part } from '../lib/parentMatches';
import MatchResultRow, { ResultTiles } from '../ui/MatchResultRow';
import { teamNames, tourLabel, type Tour } from './Matches';
import { groupInOrder } from '../lib/coach';
import { trainingTitle } from '../lib/trainingTitle';
import { supabase } from '../lib/supabase';
import { BackNav } from '../ui/nav';
import { EmptyState, Pill, Segmented, type Tone } from '../ui/components';
import { Failure, Loading } from './Message';
import PointsLedger, { prefetchPoints } from './PointsLedger';
import PlayerProgress from './PlayerProgress';
import PlayerCardImage from './PlayerCardImage';
import FamilyPlayerAvatar from '../ui/FamilyPlayerAvatar';
import { CARD_PLAYER_SELECT, playerCardInput, type CardPlayer } from '../lib/playerCardInput';
import { tr } from '../i18n';
import { loadPlayerSex, playedLabel, playedWord, type Sex } from '../lib/playerSex';

// Профиль игрока для родителя и ребенка (#266, этапы 1–2; условия П1.*, П2.11–П2.14 в docs/PLAYER_PROFILE_ACCEPTANCE.md).
// Только данные этого ребенка: строку игрока, его матчи и посещения отдает сервер по правам (RLS и player_training_history).
// «Прогресс» (этап 3) — вкладка PlayerProgress. Аватар использует сохраненное фото; без него — инициалы.

type PartFilter = 'all' | 'played' | 'not';
// Фильтры вкладки «Матчи» живут в состоянии навигации: их читает список и ставит переход из обзора.
const usePartFilter = () => useNavState<PartFilter>('pc.part', 'all', { persist: { kind: 'enum', values: ['all', 'played', 'not'] } });
const useTourFilter = () => useNavState('pc.tour', ''); // название турнира на диск не пишем
type Section = 'overview' | 'matches' | 'trainings' | 'points' | 'progress';

type Player = CardPlayer;
interface MatchInfo { played_on: string; team: string; opponent: string | null; goals_for: number | null; goals_against: number | null }
interface MatchRow { match_id: string; played: boolean; goals: number; best?: boolean; performance_rating?: number | null; matches: MatchInfo | null }
/** Строка списка матчей ребенка: матч и его участие (если запись есть) */
interface ChildMatch { id: string; m: MatchInfo; part: Part | undefined }
export interface TrainingRow { day: string; starts_at: string | null; kind: 'group' | 'guest' | 'individual' | 'goalkeeper' | 'extra'; title: string; group_name: string | null; status: 'present' | 'absent' | 'excused' | 'unmarked' }

const WINDOW = 90; // дней в одной порции ленты
const MAX_BACK = 360; // лента не глубже примерно года (четыре порции)

/** Сегодня по часам клуба (YYYY-MM-DD), как считает сервер. */
export const tbilisiToday = () => clubDay();
const shiftDay = (iso: string, d: number) => {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
};

export const STATUS_LABEL: Record<TrainingRow['status'], string> = { present: tr('Был'), absent: tr('Не был'), excused: tr('Уважительная причина'), unmarked: tr('Нет отметки') };
const STATUS_TONE: Record<TrainingRow['status'], Tone> = { present: 'success', absent: 'danger', excused: 'warning', unmarked: 'neutral' };

/** Строка обзора. С onOpen вся строка открывает раздел профиля (#1533); без него остается простым текстом. */
function Line({ label, value, action, onOpen }: { label: string; value: string; action?: ReactNode; onOpen?: () => void }) {
  if (onOpen) {
    return (
      <button type="button" className="ks-slot ks-slot-open" onClick={onOpen}>
        <span className="ks-slot-main">{label}</span>
        <span className="ks-slot-open-end"><b>{value}</b><span className="ks-chev" aria-hidden="true" /></span>
      </button>
    );
  }
  return (
    <div className="ks-slot">
      <span className="ks-slot-main">{label}</span>
      {action ? (
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, textAlign: 'right' }}>
          <b role="status">{value}</b>
          {action}
        </div>
      ) : <b style={{ textAlign: 'right' }}>{value}</b>}
    </div>
  );
}

function Trainings(props: { rows: TrainingRow[] | null; error: string | null; busy: boolean; canMore: boolean; onMore: () => void; onRetry: () => void }) {
  const { rows } = props;
  return (
    <section className="ks-card" aria-label={tr('Тренировки')}>
      <p className="muted" style={{ marginTop: 0 }}>
        {tr('История групповых занятий собирается с первой отметки ребенка. «Нет отметки» значит, что тренер не отметил посещение.')}
      </p>
      {rows && rows.length === 0 && !props.error && <EmptyState icon="calendar" title={tr('Отмеченных тренировок за этот период нет')} />}
      {rows && rows.length > 0 && (
        <ul className="ks-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {rows.map((r, i) => (
            <li key={`${r.day}|${r.starts_at ?? ''}|${r.kind}|${i}`} className="ks-slot">
              <span className="ks-slot-main">
                {trainingTitle(r.title)}
                <span className="ks-muted">{[fmtDate(r.day), ...(r.starts_at ? [r.starts_at.slice(0, 5)] : []), ...(r.group_name && r.kind === 'group' ? [r.group_name] : [])].join(' · ')}</span>
              </span>
              <Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill>
            </li>
          ))}
        </ul>
      )}
      {props.error && (
        <p className="error" role="alert">
          {tr('Не удалось загрузить тренировки: {error}', { error: props.error })}{' '}
          <button type="button" className="ks-btn secondary" onClick={props.onRetry}>
            {tr('Повторить')}
          </button>
        </p>
      )}
      {rows && props.canMore && !props.error && (
        <button type="button" className="ks-btn secondary" disabled={props.busy} onClick={props.onMore}>
          {tr('Показать еще {WINDOW} дней', { WINDOW })}
        </button>
      )}
    </section>
  );
}

/** Вкладка «Матчи» ребенка: матчи команды с пометкой «Играл / Не играл» (у девочек «Играла / Не играла», #864), светофором результата и оценкой (условия К1-К4). */
function ChildMatchesList({ list, tours, sex = null }: { list: ChildMatch[]; tours: Map<string, string>; sex?: Sex | null }) {
  const [partF, setPartF] = usePartFilter();
  const [tourF, setTourF] = useTourFilter();
  const firstOn = firstRecordDate(list.filter(x => x.part).map(x => x.m.played_on));
  // матчи раньше первой записи ребенка (его еще не было в команде) не показываем; будущие матчи без счета здесь не нужны
  const today = tbilisiToday();
  const visible = list.filter(x => firstOn !== null && x.m.played_on >= firstOn && (x.m.goals_for !== null || x.m.played_on < today || x.part?.played));
  if (!visible.length) {
    return (
      <section className="ks-card" aria-label={tr('Матчи')}>
        <EmptyState icon="trophy" title={tr('Отмеченных матчей пока нет')} text={tr('Здесь матчи, где тренер отметил участие ребенка. Все матчи команды есть во вкладке «Матчи».')} />
      </section>
    );
  }
  const tourNames = [...new Set(visible.map(x => tours.get(x.id)).filter((n): n is string => Boolean(n)))].sort();
  // выбранный турнир действует, только пока он есть среди доступных: иначе (ошибка запроса, турнир пропал) фильтр не применяется, чтобы список не оказался пустым без выхода
  const tourEff = tourNames.includes(tourF) ? tourF : '';
  const shown = visible.filter(x => (partF === 'all' || participation(x.part, x.m.played_on, firstOn) === partF) && (!tourEff || tours.get(x.id) === tourEff));
  const scored = shown.filter(x => x.m.goals_for !== null && x.m.goals_against !== null);
  const kinds = scored.map(x => resultKind(x.m.goals_for, x.m.goals_against));
  const cnt = (k: string) => kinds.filter(v => v === k).length;
  const playedN = shown.filter(x => x.part?.played).length;
  const goals = shown.reduce((s, x) => s + (x.part?.played ? x.part.goals : 0), 0);
  const form = kinds.slice(0, 5) as ('w' | 'd' | 'l')[];
  const word = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? tr('матч') : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? tr('матча') : tr('матчей'));
  return (
    <section aria-label={tr('Матчи')}>
      <Segmented<PartFilter> mode="filter" label={tr('Участие')} value={partF} onChange={setPartF} items={[{ value: 'all', label: tr('Все') }, { value: 'played', label: playedLabel(true, sex) }, { value: 'not', label: playedLabel(false, sex) }]} />
      {tourNames.length > 0 && (
        <select aria-label={tr('Турнир')} className="ks-select" value={tourEff} onChange={e => setTourF(e.target.value)}>
          <option value="">{tr('Все турниры')}</option>
          {tourNames.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      )}
      {!shown.length && <p className="muted" role="status">{tr('По выбранным условиям матчей нет')}</p>}
      {shown.length > 0 && <div className="ks-card" aria-label={tr('Итоги ребенка')}>
        {/* верхние плитки зависят от фильтра: «играл» только при «Все» (иначе он равен «матчей»), «голов» только если ребенок играл */}
        <div className="ks-mres-tiles" style={{ gridTemplateColumns: `repeat(${1 + (partF === 'all' ? 1 : 0) + (partF !== 'not' ? 1 : 0)}, minmax(0, 1fr))` }}>
          <div className="ks-tile"><b>{tr('матчей')}</b>{shown.length}</div>
          {partF === 'all' && <div className="ks-tile"><b>{playedWord(sex)}</b>{playedN}</div>}
          {partF !== 'not' && <div className="ks-tile"><b>{tr('голов')}</b>{goals}</div>}
        </div>
        <ResultTiles wins={cnt('w')} draws={cnt('d')} losses={cnt('l')} />
        {form.length > 0 && (
          <div className="ks-line" style={{ marginTop: 10 }}>
            <span className="ks-muted">{tr('Последние матчи')}</span>
            <span role="list" aria-label={tr('Последние матчи')} style={{ display: 'inline-flex', gap: 4 }}>
              {form.map((k, i) => <span role="listitem" key={i} aria-label={{ w: tr('Победа'), d: tr('Ничья'), l: tr('Поражение') }[k]}><Pill tone={{ w: 'success', d: 'warning', l: 'danger' }[k] as Tone}>{{ w: tr('В'), d: tr('Н'), l: tr('П') }[k]}</Pill></span>)}
            </span>
          </div>
        )}
      </div>}
      {groupInOrder(shown, x => x.m.played_on.slice(0, 7)).map(([ym, items], gi) => (
        <details className="ks-group" key={ym} open={gi === 0}>
          <summary><div className="ks-line"><b>{ym.slice(5)}.{ym.slice(0, 4)}</b><span className="muted">{items.length} {word(items.length)}</span></div></summary>
          {items.map(x => (
            <MatchResultRow
              key={x.id}
              title={x.m.opponent ?? (x.m.team ? tr('Матч {team}', { team: x.m.team }) : tr('Матч'))}
              meta={[fmtDate(x.m.played_on), x.m.team].join(' · ')}
              gf={x.m.goals_for}
              ga={x.m.goals_against}
              kids={[{ status: participation(x.part, x.m.played_on, firstOn), goals: x.part?.goals, best: x.part?.best, rating: x.part?.rating, sex }]}
            />
          ))}
        </details>
      ))}
    </section>
  );
}

export default function PlayerProfile({ playerId, onBack, onPhotoChange }: { playerId: string; onBack: () => void; onPhotoChange?: (photo: string | null, cut: string | null) => void }) {
  const [player, setPlayer] = useState<Player | null | undefined>(undefined); // undefined — загрузка, null — нет доступа
  const [matches, setMatches] = useState<MatchRow[]>([]); // матчи, где ребенок играл
  const [tours, setTours] = useState<Map<string, string>>(new Map()); // матч → подпись турнира (для фильтра)
  const [list, setList] = useState<ChildMatch[]>([]); // все матчи команды ребенка для вкладки «Матчи»
  const [sex, setSex] = useState<Sex | null>(null); // #864: пол для подписей; не загрузился — как раньше
  useEffect(() => {
    let live = true;
    void loadPlayerSex([playerId]).then(m => live && setSex(m.get(playerId) ?? null));
    return () => {
      live = false;
    };
  }, [playerId]);
  const [points, setPoints] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [showCard, setShowCard] = useState(false);
  const [section, setSection] = useNavState<Section>('profile.section', 'overview');
  // при смене вкладки обертка на миг держит прежнюю высоту: страница не схлопывается и не прыгает
  const bodyRef = useRef<HTMLDivElement>(null);
  const [hold, setHold] = useState<number | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const pick = (s: Section) => {
    setHold(bodyRef.current?.offsetHeight ?? 0);
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => setHold(null), 300);
    setSection(s);
  };
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);
  // Переход из строки обзора: сама строка исчезает, поэтому фокус переводим на открытую вкладку.
  const [, setPartF] = usePartFilter();
  const [, setTourF] = useTourFilter();
  const focusTab = useRef(false);
  const openFromOverview = (s: Section) => {
    focusTab.current = true;
    pick(s);
  };
  const openPlayed = () => {
    setPartF('played');
    setTourF('');
    openFromOverview('matches');
  };
  useEffect(() => {
    if (!focusTab.current) return;
    focusTab.current = false;
    const tab = bodyRef.current?.getAttribute('aria-labelledby');
    if (tab) document.getElementById(tab)?.focus({ preventScroll: true });
  }, [section]);
  // лента тренировок: загружено от from до сегодня; догружается порциями назад
  const [train, setTrain] = useState<TrainingRow[] | null>(null);
  const [trainFrom, setTrainFrom] = useState<string | null>(null);
  const [trainErr, setTrainErr] = useState<{ text: string; to: string } | null>(null);
  const [trainBusy, setTrainBusy] = useState(false);

  const trainRequest = useRef<object | null>(null);
  const loadTrain = useCallback(async (to: string) => {
    if (trainRequest.current) return;
    const request = {};
    trainRequest.current = request;
    const from = shiftDay(to, -(WINDOW - 1));
    setTrainBusy(true);
    setTrainErr(null);
    try {
      const r = await supabase.rpc('player_training_history', { p: playerId, p_from: from, p_to: to });
      if (trainRequest.current !== request) return;
      if (r.error) return setTrainErr({ text: errMsg(r.error), to });
      setTrain(prev => [...(prev ?? []), ...((r.data ?? []) as TrainingRow[])]);
      setTrainFrom(from);
    } catch (e) {
      if (trainRequest.current === request) setTrainErr({ text: errMsg(e), to });
    } finally {
      if (trainRequest.current === request) {
        trainRequest.current = null;
        setTrainBusy(false);
      }
    }
  }, [playerId]);

  const retryTrain = () => { if (trainErr) void loadTrain(trainErr.to); };

  useEffect(() => {
    let live = true;
    setPlayer(undefined);
    setError(null);
    setTrain(null);
    setTrainFrom(null);
    setTrainErr(null);
    setTrainBusy(false);
    void (async () => {
      const pl = await supabase.from('players').select(CARD_PLAYER_SELECT).eq('id', playerId).maybeSingle();
      if (!live) return;
      if (pl.error) return setError(errMsg(pl.error));
      if (!pl.data) return setPlayer(null);
      const [mp, led] = await Promise.all([
        supabase.from('match_players').select('match_id, played, goals, best, performance_rating, matches(played_on, team, opponent, goals_for, goals_against)').eq('player_id', playerId),
        fetchLedgerTotals([playerId]),
      ]);
      if (!live) return;
      if (mp.error) return setError(errMsg(mp.error));
      if (led.error) return setError(led.error);
      const own = ((mp.data ?? []) as unknown as MatchRow[]).filter(r => r.matches);
      const rows = own.filter(r => r.played);
      rows.sort((a, b) => (a.matches!.played_on < b.matches!.played_on ? 1 : -1));
      // матчи команды ребенка: чтобы показать и те, где он не играл; ошибка этого запроса не ломает профиль (остаются матчи с записью)
      const gname = (pl.data as unknown as Player).groups?.name;
      const tm = gname ? await supabase.from('matches').select('id, team, played_on, opponent, goals_for, goals_against').in('team', teamNames([gname])).order('played_on', { ascending: false }).limit(100) : null;
      if (!live) return;
      const byId = new Map<string, ChildMatch>();
      for (const r of own) byId.set(r.match_id, { id: r.match_id, m: r.matches!, part: { played: r.played, goals: r.goals, best: r.best, rating: r.performance_rating } });
      for (const x of ((tm && !tm.error ? tm.data : null) ?? []) as (MatchInfo & { id: string })[]) if (!byId.has(x.id)) byId.set(x.id, { id: x.id, m: x, part: undefined });
      setList([...byId.values()].sort((a, b) => (a.m.played_on < b.m.played_on ? 1 : -1)));
      // турниры нужны только для фильтра: при ошибке фильтр турнира просто не показывается
      const tr = byId.size ? await supabase.rpc('match_tournaments', { p_match_ids: [...byId.keys()] }) : { data: [] as Tour[], error: null };
      if (!live) return;
      const tmap = new Map<string, string>();
      for (const t of ((tr.error ? [] : tr.data) ?? []) as Tour[]) { const l = tourLabel(t); if (l) tmap.set(t.match_id, l); }
      setTours(tmap);
      setMatches(rows);
      setPoints(led.totals[playerId] ?? 0);
      setPlayer(pl.data as unknown as Player);
      void loadTrain(tbilisiToday());
      prefetchPoints(playerId); // вкладка «Баллы» открывается без пустого экрана
    })();
    return () => {
      live = false;
      trainRequest.current = null;
    };
  }, [playerId, reload, loadTrain]);

  const back = (
    <div style={{ marginBottom: 8 }}>
      <BackNav onBack={onBack} managed />
    </div>
  );
  if (error) return <Failure title={tr('Не удалось загрузить профиль')} text={error} onRetry={() => setReload(n => n + 1)} back={back} />;
  if (player === undefined) return <Loading title={tr('Профиль игрока')} />;
  if (player === null) {
    return (
      <main className="page">
        {back}
        <h1>{tr('Профиль недоступен')}</h1>
        <p className="muted">{tr('Этот профиль сейчас недоступен вашему аккаунту.')}</p>
      </main>
    );
  }

  const goals = matches.reduce((s, m) => s + (m.goals ?? 0), 0);
  const lastPresent = train?.find(r => r.status === 'present');
  const canMore = trainFrom !== null && trainFrom > shiftDay(tbilisiToday(), -(MAX_BACK - 1));
  const profile = player.player_profiles;
  const currentJersey = profile && profile.jersey_number !== null
    && profile.jersey_team === playerTeam(player.groups?.name)
    && profile.jersey_season_start === seasonStart(tbilisiToday()) ? profile.jersey_number : null;

  if (showCard) {
    return (
      <PlayerCardImage
        playerId={player.id}
        onBack={() => setShowCard(false)}
        onPhotoChange={onPhotoChange}
        input={playerCardInput(player)}
      />
    );
  }

  return (
    <main className="page">
      {back}
      <section className="ks-card" aria-label={tr('Игрок')}>
        <div className="ks-kid-head">
          <FamilyPlayerAvatar key={player.id} playerId={player.id === playerId ? player.id : null} name={player.full_name} large />
          <div className="ks-kid-who">
            <h1 style={{ margin: 0 }}>{player.full_name}</h1>
            {player.groups?.name && <p className="muted">{player.groups.name}</p>}
            {profile?.primary_position && <p className="muted">{tr('Позиция: {primary_position}', { primary_position: profile.primary_position })}</p>}
            {currentJersey !== null && <p className="muted">{tr('Номер: {currentJersey}', { currentJersey })}</p>}
            {player.birth_date && <p className="muted">{tr('Дата рождения: {x}', { x: fmtDate(player.birth_date) })}</p>}
          </div>
        </div>
        <button type="button" className="ks-btn secondary" style={{ marginTop: 12 }} onClick={() => setShowCard(true)}>{tr('Карточка игрока')}</button>
      </section>

      <SectionTabs<Section>
        label={tr('Разделы профиля')}
        value={section}
        onChange={pick}
        items={[
          { value: 'overview', label: tr('Обзор') },
          { value: 'matches', label: tr('Матчи') },
          { value: 'trainings', label: tr('Тренировки') },
          { value: 'points', label: tr('Баллы') },
          { value: 'progress', label: tr('Прогресс') },
        ]}
        panelProps={{ ref: bodyRef, className: 'ks-prof-body', style: hold !== null ? { minHeight: hold } : undefined }}
      >
      {section === 'overview' && (
        <section className="ks-card ks-prof-overview" aria-label={tr('Обзор')}>
          {matches.length ? <Line label={tr('Сыграно матчей')} value={tr('{matchesN} · голов: {goals}', { matchesN: matches.length, goals })} onOpen={openPlayed} /> : <Line label={tr('Матчи')} value={tr('Пока нет отмеченных матчей')} />}
          <Line label={tr('Баллы')} value={`${points} ${plural(points)}`} onOpen={() => openFromOverview('points')} />
          <Line
            label={tr('Последняя тренировка')}
            value={trainErr ? tr('Не удалось загрузить') : trainBusy || !train ? '…' : lastPresent ? fmtDate(lastPresent.day) : tr('За {WINDOW} дней посещений не отмечено', { WINDOW })}
            action={trainErr && <button type="button" className="ks-btn secondary sm" onClick={retryTrain}>{tr('Повторить')}</button>}
            onOpen={trainErr || trainBusy || !train ? undefined : () => openFromOverview('trainings')}
          />
        </section>
      )}

      {section === 'matches' && <ChildMatchesList list={list} tours={tours} sex={sex} />}

      {section === 'trainings' && (
        <Trainings
          rows={train}
          error={trainErr?.text ?? null}
          busy={trainBusy}
          canMore={canMore}
          onMore={() => trainFrom && void loadTrain(shiftDay(trainFrom, -1))}
          onRetry={retryTrain}
        />
      )}

      {section === 'points' && <PointsLedger playerId={player.id} showEmpty />}

      {section === 'progress' && <PlayerProgress playerId={player.id} />}
      </SectionTabs>
    </main>
  );
}
