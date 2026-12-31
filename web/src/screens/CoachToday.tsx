import { clubCity } from '../lib/clubTime';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { tr } from '../i18n';
import { fmtDate, type CoachGroup } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { loadHomeworkState } from '../lib/homework';
import { supabase } from '../lib/supabase';
import { clubChanged, loadToday, type TodayBlock, type TodayMatch, type TodayReport, type TodayReadScope } from '../lib/coachToday';
import { TodayMutationScope } from '../lib/todayMutationScope';
import { useNav, useNavState, useNavStore } from '../nav';
import { ListRow, Pill, Segmented } from '../ui/components';
import { BackNav } from '../ui/nav';
import { squadFits } from '../lib/touchline';
import CoachTouchline, { type SlotCheck } from './CoachTouchline';
import HomeworkStaff from './HomeworkStaff';
import Sessions from './Sessions';
import { CoachTodayMatch } from './CoachMatches';
import './CoachToday.css';

type Slot = {
  day: string; time: string; original: string; location: string | null; name: string;
  gid: string | null; mine: boolean; ambiguous: boolean; cancelled: boolean;
  missing: number | null; total: number | null;
  slot_kind?: 'moved-source' | 'moved' | 'unscheduled';
  from_day?: string | null; to_day?: string; to_time?: string; source_key?: string;
};

type SlotRef = Pick<Slot, 'gid' | 'day' | 'original' | 'time' | 'source_key'>;
/** Занятие все еще есть в свежем ответе сервера, оно свое, не отменено, не перенесено и однозначно. */
const openSlot = (items: Slot[], ref: SlotRef) => items.find(s => s.gid === ref.gid && s.day === ref.day && s.original === ref.original &&
  s.time === ref.time && (s.source_key ?? '') === (ref.source_key ?? '') && s.mine && !s.cancelled && !s.ambiguous &&
  s.slot_kind !== 'moved-source' && s.total !== 0);

type IsCurrent = () => boolean;
const detachedActor = () => true;

type ClubScope = { clubId?: string | null; onClubChanged?: () => void; readScope?: TodayReadScope };
function useBlock<T>(block: TodayBlock, revision: number, isActorCurrent: IsCurrent, { clubId, onClubChanged, readScope }: ClubScope) {
  const [attempt, setAttempt] = useState(0);
  // Even the render before effect cleanup must not show a response for the previous scope.
  const request = useMemo(() => ({ block, revision, attempt, isActorCurrent, clubId, onClubChanged, readScope }),
    [block, revision, attempt, isActorCurrent, clubId, onClubChanged, readScope]);
  const [result, setResult] = useState<{ request: typeof request; data?: TodayReport<T>; legacy?: boolean; error?: 'missing-api' | 'failed' }>();
  const data = result?.request === request ? result.data : undefined;
  const error = result?.request === request ? result.error : undefined;
  useEffect(() => {
    let active = true;
    async function load() {
      if (!request.isActorCurrent()) return;
      const valid = () => active && request.isActorCurrent();
      const res = await loadToday<T>(request.block, request.clubId, valid, request.readScope);
      if (!valid()) return;
      if (clubChanged(res.error) && request.onClubChanged) return request.onClubChanged(); // экран откроется заново с новым клубом
      if (res.error || !res.data?.day || !Array.isArray(res.data.items)) {
        setResult({ request, error: (request.block === 'club-match' || request.block === 'match') && res.error?.code === 'PGRST202' ? 'missing-api' : 'failed' });
      } else {
        setResult({ request, data: res.data, legacy: res.legacy });
      }
    }
    void load().catch(() => { if (active && request.isActorCurrent()) setResult({ request, error: 'failed' }); });
    return () => { active = false; };
  }, [request]);
  const status = error ? <div role="alert" className="ks-card">
    {error === 'missing-api' ? tr(clubId === undefined ? 'Просмотр матчей всего клуба пока недоступен' : 'Список матчей недели пока недоступен') : tr('Не удалось загрузить этот раздел')}
    <button className="ks-btn secondary" onClick={() => { if (isActorCurrent()) setAttempt(n => n + 1); }}>{tr('Повторить')}</button>
  </div> : !data ? <p role="status">{tr('Загрузка…')}</p> : null;
  return { data, legacy: result?.request === request && result.legacy, status, settled: !!error || !!data };
}

function FocusFrame({ children }: { children: ReactNode }) {
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => { node.current?.focus({ preventScroll: true }); }, []);
  return <div ref={node} tabIndex={-1} className="coach-today-frame">{children}</div>;
}

function OpenGate({ children, readScope, clubId, onClubChanged, isActorCurrent, back, onReady }: ClubScope & { children: ReactNode; isActorCurrent: IsCurrent; back: () => void; onReady: (ready: boolean) => void }) {
  const detached = !readScope && clubId === undefined;
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<'checking' | 'ready' | 'error'>('checking');
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (detached) return;
    let live = true, sequence = 0, confirmed = false;
    const check = async () => {
      if (!isActorCurrent()) return;
      const own = ++sequence;
      // Повторная сверка идет тихо: тренер в этот момент ставит отметки. Каждая запись сверяет клуб сама.
      if (!confirmed) { setState('checking'); onReady(false); }
      const current = () => live && own === sequence && isActorCurrent();
      const response = await loadToday('context', clubId, current, readScope);
      if (!current()) return;
      if (clubChanged(response.error)) { confirmed = false; onReady(false); onClubChanged?.(); setState('error'); return; }
      if (response.error || !response.data) { if (!confirmed) setState('error'); return; }
      confirmed = true; onReady(true); setOpened(true); setState('ready');
    };
    void check();
    const update = () => { if (!document.hidden) void check(); };
    document.addEventListener('visibilitychange', update);
    const timer = setInterval(update, 60_000);
    return () => { live = false; sequence++; onReady(false); clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [detached, attempt, clubId, readScope, onClubChanged, isActorCurrent, onReady]);
  if (detached) return <>{children}</>;
  return <>
    {state !== 'ready' && <main className="page">
      <BackNav managed onBack={back} />
      {state === 'checking' ? <p role="status">{tr('Загрузка…')}</p> : <div role="alert" className="ks-card">
        {tr('Не удалось загрузить этот раздел')}
        <button className="ks-btn secondary" onClick={() => retry(n => n + 1)}>{tr('Повторить')}</button>
      </div>}
    </main>}
    {opened && <div hidden={state !== 'ready'}>{children}</div>}
  </>;
}

export default function CoachToday({ groups, journalGroups = groups, isActorCurrent = detachedActor, actorId, actorSignal, clubId, onClubChanged }: {
  groups: CoachGroup[]; journalGroups?: CoachGroup[]; isActorCurrent?: IsCurrent; actorId?: string | null; actorSignal?: AbortSignal;
} & ClubScope) {
  const nav = useNav();
  const anchor = useRef<string | null>(null);
  const readScope = useMemo<TodayReadScope | undefined>(() => actorSignal
    ? { id: actorId ?? null, clubId: clubId ?? null, current: isActorCurrent, signal: actorSignal } : undefined,
    [actorId, actorSignal, clubId, isActorCurrent]);
  const confirmClub = useCallback(async () => {
    if (!isActorCurrent()) return;
    const result = await loadToday('context', clubId, isActorCurrent, readScope);
    if (isActorCurrent() && clubChanged(result.error)) onClubChanged?.();
  }, [clubId, readScope, isActorCurrent, onClubChanged]);
  const verifiedOpen = useRef(false);
  const onOpenReady = useCallback((ready: boolean) => { verifiedOpen.current = ready; }, []);
  const mutationActor = useMemo(() => readScope
    ? { ...readScope, current: () => isActorCurrent() && verifiedOpen.current, rejected: () => { void confirmClub(); } } : undefined,
    [readScope, confirmClub, isActorCurrent]);
  const next = nav.entries[1];
  const back = () => { if (isActorCurrent()) nav.back(); };
  if (next?.screen === 'today.match') return <TodayMutationScope.Provider value={mutationActor}><FocusFrame>
    <OpenGate key={JSON.stringify([clubId, next.params.id])} readScope={readScope} clubId={clubId} onClubChanged={onClubChanged} isActorCurrent={isActorCurrent} back={back} onReady={onOpenReady}>
      <CoachTodayMatch key={JSON.stringify([clubId, next.params.id])} groups={journalGroups} matchId={next.params.id} back={back} isActorCurrent={isActorCurrent}
        clubId={clubId} readScope={readScope} onClubChanged={onClubChanged} />
    </OpenGate>
  </FocusFrame></TodayMutationScope.Provider>;
  if (next?.screen === 'today.journal') return <TodayMutationScope.Provider value={mutationActor}><FocusFrame>
    <OpenGate key={JSON.stringify([clubId, next.params.gid, next.params.day, next.params.specialKey])} readScope={readScope} clubId={clubId} onClubChanged={onClubChanged} isActorCurrent={isActorCurrent} back={back} onReady={onOpenReady}>
    {nav.depth === 2 && <div className="coach-return"><BackNav managed onBack={back} /></div>}
    {next.params.specialKey ? (
      <Sessions groups={groups} existing={{ gid: next.params.gid, day: next.params.day, key: next.params.specialKey }} />
    ) : <Sessions groups={journalGroups} />}
    </OpenGate>
  </FocusFrame></TodayMutationScope.Provider>;
  if (next?.screen === 'today.touchline') {
    const p = next.params;
    const ref: SlotRef = { gid: p.gid, day: p.day, original: p.original, time: p.time, source_key: p.specialKey };
    // Перед каждой передачей файла и перед показом выбранного плана занятие, группа и клуб сверяются с сервером заново.
    const check = async (): Promise<SlotCheck> => {
      if (!isActorCurrent()) return null;
      const response = await loadToday<Slot>('day', clubId, isActorCurrent, readScope);
      if (!isActorCurrent()) return null;
      if (clubChanged(response.error)) { onClubChanged?.(); return null; }
      if (response.error || !Array.isArray(response.data?.items)) return { error: 'failed' };
      const s = groups.some(g => g.id === ref.gid) ? openSlot(response.data.items, ref) : undefined;
      return s && squadFits(s.total) ? { slot: { name: s.name, day: s.day, time: s.time, total: s.total } } : { error: 'changed' };
    };
    const key = JSON.stringify([actorId, clubId, ref]);
    return <FocusFrame>
      <OpenGate key={key} readScope={readScope} clubId={clubId} onClubChanged={onClubChanged} isActorCurrent={isActorCurrent} back={back} onReady={onOpenReady}>
        <CoachTouchline initial={{ name: p.name, day: p.day, time: p.time, total: Number(p.total) }} check={check} onBack={back} />
      </OpenGate>
    </FocusFrame>;
  }
  if (next?.screen === 'today.homework') return <FocusFrame><HomeworkStaff groups={groups} onBack={back} /></FocusFrame>;
  return <Dashboard groups={groups} anchor={anchor} isActorCurrent={isActorCurrent} clubId={clubId} onClubChanged={onClubChanged} readScope={readScope} />;
}

function Dashboard({ groups, anchor, isActorCurrent, clubId, onClubChanged, readScope }: {
  groups: CoachGroup[]; anchor: RefObject<string | null>; isActorCurrent: IsCurrent;
} & ClubScope) {
  const scope = { clubId, onClubChanged, readScope };
  const nav = useNav();
  const store = useNavStore();
  const [filter, setFilter] = useNavState<'mine' | 'club'>('today.filter', 'mine');
  const [revision, refresh] = useState(0);
  const live = useRef(true);
  const opening = useRef(0);
  const [actionError, setActionError] = useState('');
  useEffect(() => { live.current = true; return () => { live.current = false; opening.current++; }; }, []);
  const pending = useBlock<Slot>('pending', revision, isActorCurrent, scope);
  const schedule = useBlock<Slot>('day', revision, isActorCurrent, scope);
  const match = useBlock<TodayMatch>(filter === 'club' ? 'club-match' : 'match', revision, isActorCurrent, scope);
  // Домашние видеозадания (#265): строка есть, только если раздел доступен тренеру; сбой проверки ее просто не показывает
  const [homework, setHomework] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void loadHomeworkState().then(s => { if (live && isActorCurrent()) setHomework(s?.staff ? s.pending ?? 0 : null); });
    return () => { live = false; };
  }, [revision, isActorCurrent]);
  const main = useRef<HTMLElement>(null);
  const ready = [pending, schedule, match].every(block => block.settled);
  useEffect(() => {
    if (!isActorCurrent() || !anchor.current || !main.current) return;
    const opener = [...main.current.querySelectorAll<HTMLElement>('[data-today-anchor]')]
      .find(el => el.dataset.todayAnchor === anchor.current);
    const target = opener?.matches('button') ? opener : opener?.querySelector('button');
    const focusTarget = target ?? (ready ? main.current.querySelector('h1') : null);
    if (!focusTarget) return;
    // The browser finishes traversal after NavRoot has unmounted the Back handler.
    // Wait across that paint so it cannot restore focus to the old journal button.
    const requested = anchor.current;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (!isActorCurrent() || anchor.current !== requested || !focusTarget.isConnected) return;
        const active = document.activeElement;
        if (!active || active === document.body || active === document.documentElement) {
          focusTarget.focus({ preventScroll: true });
        }
        anchor.current = null;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [anchor, ready, pending.data, schedule.data, match.data, isActorCurrent]);
  const slots = schedule.data?.items.filter(s => filter === 'club' || s.mine) ?? [];
  // Остальные матчи недели показывает «Неделя». Старый ответ без клуба отдает один ближайший матч любого дня.
  const matches = match.data?.items.filter(m => match.legacy || m.day === match.data?.day) ?? [];
  useEffect(() => {
    const update = () => { if (isActorCurrent() && !document.hidden) refresh(n => n + 1); };
    document.addEventListener('visibilitychange', update);
    const timer = setInterval(update, 60_000);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [isActorCurrent]);

  async function journal(opener: string, slot?: Slot, queue = false, touchline = false) {
    if (!isActorCurrent()) return;
    const attempt = ++opening.current;
    const current = () => live.current && opening.current === attempt && isActorCurrent();
    setActionError('');
    let seen = slot; // экран плана открывается с тем составом, который сейчас подтвердил сервер (#1653)
    if (readScope || clubId !== undefined) {
      const response = await loadToday<Slot>(slot ? (queue ? 'pending' : 'day') : 'context', clubId, current, readScope);
      if (!current()) return;
      if (clubChanged(response.error)) { onClubChanged?.(); return; }
      if (response.error || !response.data) { setActionError(tr('Не удалось загрузить этот раздел')); return; }
      if (slot) seen = openSlot(response.data.items, slot);
      if (slot && (!seen || (touchline && !squadFits(seen.total)))) {
        setActionError(tr('Занятие изменилось или больше недоступно')); refresh(n => n + 1); return;
      }
    }
    if (!current()) return;
    anchor.current = opener;
    if (slot && seen && touchline) {
      nav.push('today.touchline', { gid: slot.gid ?? '', day: slot.day, original: slot.original, time: slot.time, name: seen.name,
        total: String(seen.total), ...(slot.source_key ? { specialKey: slot.source_key } : {}) });
      return;
    }
    if (slot) {
      store.setUi(nav.root, 0, 'date', slot.day);
      store.setUi(nav.root, 0, 'tab', 'grp');
      store.setUi(nav.root, 0, 'gid', slot.gid);
      store.setUi(nav.root, 0, 'all', true);
    } else if (store.getUi(nav.root, 0, 'date') == null) {
      store.setUi(nav.root, 0, 'date', tbilisiToday());
    }
    nav.push('today.journal', slot?.source_key ? { gid: slot.gid ?? '', day: slot.day, specialKey: slot.source_key } : undefined);
  }

  function lesson(s: Slot, i: number, queue: boolean) {
    const time = s.original === s.time || s.cancelled ? s.time : s.original + ' → ' + s.time;
    const review = s.ambiguous ? tr('Несколько занятий в один день') : s.total === 0 ? tr('Пустой состав') : null;
    const isSource = s.slot_kind === 'moved-source';
    const special = s.slot_kind === 'moved' || s.slot_kind === 'unscheduled';
    const action = s.mine && !s.cancelled && !isSource && !review && (!special || !!s.source_key)
      && s.gid && groups.some(g => g.id === s.gid);
    const change = isSource && s.to_day && s.to_time
      ? tr('Перенесено на {day} в {time}', { day: fmtDate(s.to_day), time: s.to_time })
      : s.slot_kind === 'moved' && s.from_day ? tr('Перенос вместо {day}', { day: fmtDate(s.from_day) })
      : s.slot_kind === 'unscheduled' ? tr('Внеплановая тренировка') : null;
    const progress = s.total ? tr('Отмечено {x} из {y}', { x: s.total - (s.missing ?? 0), y: s.total }) : null;
    const opener = (queue ? 'pending:' : 'day:') + [s.day, s.original, s.source_key ?? s.gid ?? i].join(':');
    const plan = action && !queue && squadFits(s.total) ? 'touchline:' + opener : null;
    const row = <div key={opener} id={plan ? opener : undefined} data-today-anchor={opener}><ListRow title={time + ' · ' + s.name}
      sub={[...(queue ? [fmtDate(s.day)] : []), ...(s.location ? [s.location] : []), ...(change ? [change] : []),
        ...(s.cancelled ? [tr('Отменено')] : s.mine && review ? [review, tr('Уточните у администратора')] :
          progress ? [progress] : [])]}
      end={s.cancelled ? <Pill tone="danger">{tr('Отмена')}</Pill> :
        isSource ? <Pill tone="warning">{tr('Перенос')}</Pill> :
        queue ? <Pill tone="warning">{review ? tr('Проверить') : tr('Осталось {x}', { x: s.missing ?? 0 })}</Pill> :
          filter === 'club' && s.mine ? <Pill tone="primary">{tr('Моя группа')}</Pill> : undefined}
      onClick={action ? () => void journal(opener, s, queue) : undefined} /></div>;
    return plan ? <div key={opener}>{row}<div data-today-anchor={plan}>
      <button type="button" className="ks-link" aria-describedby={opener}
        onClick={() => void journal(plan, s, false, true)}>{tr('План Touchline')}</button>
    </div></div> : row;
  }

  return <main ref={main} className="page coach-today">
    <header><h1 tabIndex={-1}>{tr('Сегодня')}</h1><span>{fmtDate(schedule.data?.day ?? tbilisiToday())} · {clubCity()}</span></header>
    {actionError && <p className="error" role="alert">{actionError}</p>}
    {schedule.data && !schedule.data.assigned && <p className="ks-card">{tr('Нет подтвержденных групп. Проверьте назначения с администратором.')}</p>}
    <section>
      <h2>{tr('Незакрытые отметки')} <small>{tr('7 дней')}</small></h2>
      {pending.status ?? (pending.data?.items.length ? pending.data.items.map((s, i) => lesson(s, i, true))
        : <p className="muted">{pending.data?.assigned ? tr('Нет незакрытых занятий') : tr('Нет назначений для проверки')}</p>)}
      <button type="button" data-today-anchor="journal" className="ks-btn secondary" onClick={() => void journal('journal')}>{tr('Все отметки')}</button>
    </section>
    {homework !== null && <div data-today-anchor="homework" style={{ marginTop: 12 }}><ListRow title={tr('Домашние задания')} sub={[homework ? tr('Видео на проверке: {n}', { n: homework }) : tr('Задания и проверка видео')]}
      end={homework ? <Pill tone="warning">{homework}</Pill> : undefined} onClick={() => { if (!isActorCurrent()) return; anchor.current = 'homework'; nav.push('today.homework'); }} /></div>}
    <Segmented mode="filter" label={tr(clubId === undefined ? 'Тренировки и матчи' : 'Тренировки и матчи сегодня')} value={filter} onChange={value => { if (isActorCurrent()) setFilter(value); }}
      items={[{ value: 'mine', label: tr('Мои') }, { value: 'club', label: tr('Весь клуб') }]} />
    <section>
      <h2>{tr('Расписание дня')}</h2>
      {schedule.status ?? (slots.length ? slots.map((s, i) => lesson(s, i, false))
        : <p className="muted">{tr('Сегодня нет групповых занятий')}</p>)}
    </section>
    <section>
      <h2>{match.legacy ? tr('Ближайший матч') : tr('Матчи сегодня')}</h2>
      {match.status ?? (matches.length ? matches.map((m, i) => {
        // У матча чужой группы нет id: это сводка без перехода.
        const opener = m.id ? 'match:' + m.id : undefined;
        return <div key={opener ?? [m.day, m.time, m.team, i].join(':')} data-today-anchor={opener}><ListRow title={(match.legacy ? '' : m.time + ' · ') + [m.team, m.opponent].filter(Boolean).join(' — ')}
          sub={[...(match.legacy ? [fmtDate(m.day) + ' · ' + m.time] : []), ...(m.venue ? [m.venue] : [])]}
          onClick={opener ? () => { if (!isActorCurrent()) return; opening.current++; anchor.current = opener; nav.push('today.match', { id: m.id ?? '' }); } : undefined} /></div>;
      }) : <p className="muted">{!match.legacy ? tr('Предстоящих матчей сегодня нет')
        : filter === 'club' ? tr('Нет предстоящих опубликованных матчей клуба') : tr('Нет опубликованных матчей ваших групп')}</p>)}
    </section>
  </main>;
}
