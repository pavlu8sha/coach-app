import { clubCity } from '../lib/clubTime';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { tr } from '../i18n';
import { fmtDate, type CoachGroup } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { loadHomeworkState } from '../lib/homework';
import { supabase } from '../lib/supabase';
import { TodayMutationScope } from '../lib/todayMutationScope';
import { useNav, useNavState, useNavStore } from '../nav';
import { ListRow, Pill, Segmented } from '../ui/components';
import { BackNav } from '../ui/nav';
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
type Match = { id?: string; team: string; opponent: string | null; day: string; time: string; venue: string | null };
type Report<T> = { day: string; assigned: boolean; items: T[] };

type IsCurrent = () => boolean;
const detachedActor = () => true;

type Block = 'pending' | 'day' | 'match' | 'club-match';
function useBlock<T>(block: Block, revision: number, isActorCurrent: IsCurrent) {
  const [attempt, setAttempt] = useState(0);
  // Even the render before effect cleanup must not show a response for the previous scope.
  const request = useMemo(() => ({ block, revision, attempt, isActorCurrent }), [block, revision, attempt, isActorCurrent]);
  const [result, setResult] = useState<{ request: typeof request; data?: Report<T>; error?: 'missing-api' | 'failed' }>();
  const data = result?.request === request ? result.data : undefined;
  const error = result?.request === request ? result.error : undefined;
  useEffect(() => {
    let active = true;
    async function load() {
      if (!request.isActorCurrent()) return;
      const valid = () => active && request.isActorCurrent();
      const args = { p_block: request.block };
      let res;
      if (request.block === 'club-match') {
        res = await supabase.rpc('coach_today_club_match');
      } else if (request.block === 'match') {
        res = await supabase.rpc('coach_today', args);
      } else {
        res = await supabase.rpc('coach_today_schedule', args);
        // Old DB before 0422: only an absent endpoint allows the old report.
        if (valid() && res.error?.code === 'PGRST202') res = await supabase.rpc('coach_today', args);
      }
      if (!valid()) return;
      if (res.error || !res.data?.day || !Array.isArray(res.data.items)) {
        setResult({ request, error: request.block === 'club-match' && res.error?.code === 'PGRST202' ? 'missing-api' : 'failed' });
      } else {
        setResult({ request, data: res.data });
      }
    }
    void load().catch(() => { if (active && request.isActorCurrent()) setResult({ request, error: 'failed' }); });
    return () => { active = false; };
  }, [request]);
  const status = error ? <div role="alert" className="ks-card">
    {error === 'missing-api' ? tr('Просмотр матчей всего клуба пока недоступен') : tr('Не удалось загрузить этот раздел')}
    <button className="ks-btn secondary" onClick={() => { if (isActorCurrent()) setAttempt(n => n + 1); }}>{tr('Повторить')}</button>
  </div> : !data ? <p role="status">{tr('Загрузка…')}</p> : null;
  return { data, status, settled: !!error || !!data };
}

function FocusFrame({ children }: { children: ReactNode }) {
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => { node.current?.focus({ preventScroll: true }); }, []);
  return <div ref={node} tabIndex={-1} className="coach-today-frame">{children}</div>;
}

export default function CoachToday({ groups, journalGroups = groups, isActorCurrent = detachedActor, actorId, actorSignal }: {
  groups: CoachGroup[]; journalGroups?: CoachGroup[]; isActorCurrent?: IsCurrent; actorId?: string | null; actorSignal?: AbortSignal;
}) {
  const nav = useNav();
  const anchor = useRef<string | null>(null);
  const mutationActor = useMemo(() => actorSignal ? { id: actorId ?? null, current: isActorCurrent, signal: actorSignal } : undefined,
    [actorId, actorSignal, isActorCurrent]);
  const next = nav.entries[1];
  const back = () => { if (isActorCurrent()) nav.back(); };
  if (next?.screen === 'today.match') return <TodayMutationScope.Provider value={mutationActor}><FocusFrame>
    <CoachTodayMatch key={next.params.id} groups={journalGroups} matchId={next.params.id} back={back} isActorCurrent={isActorCurrent} />
  </FocusFrame></TodayMutationScope.Provider>;
  if (next?.screen === 'today.journal') return <TodayMutationScope.Provider value={mutationActor}><FocusFrame>
    {nav.depth === 2 && <div className="coach-return"><BackNav managed onBack={back} /></div>}
    {next.params.specialKey ? (
      <Sessions groups={groups} existing={{ gid: next.params.gid, day: next.params.day, key: next.params.specialKey }} />
    ) : <Sessions groups={journalGroups} />}
  </FocusFrame></TodayMutationScope.Provider>;
  if (next?.screen === 'today.homework') return <FocusFrame><HomeworkStaff groups={groups} onBack={back} /></FocusFrame>;
  return <Dashboard groups={groups} anchor={anchor} isActorCurrent={isActorCurrent} />;
}

function Dashboard({ groups, anchor, isActorCurrent }: { groups: CoachGroup[]; anchor: RefObject<string | null>; isActorCurrent: IsCurrent }) {
  const nav = useNav();
  const store = useNavStore();
  const [filter, setFilter] = useNavState<'mine' | 'club'>('today.filter', 'mine');
  const [revision, refresh] = useState(0);
  const pending = useBlock<Slot>('pending', revision, isActorCurrent);
  const schedule = useBlock<Slot>('day', revision, isActorCurrent);
  const match = useBlock<Match>(filter === 'club' ? 'club-match' : 'match', revision, isActorCurrent);
  // Домашние видеозадания (#265): строка есть, только если раздел доступен тренеру; сбой проверки ее просто не показывает
  const [homework, setHomework] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void loadHomeworkState().then(s => { if (live && isActorCurrent()) setHomework(s?.staff ? s.pending ?? 0 : null); });
    return () => { live = false; };
  }, [revision, isActorCurrent]);
  const next = match.data?.items[0];
  const matchId = next?.id; // Club summaries for other teams deliberately omit the personal drilldown ID.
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
  useEffect(() => {
    const update = () => { if (isActorCurrent() && !document.hidden) refresh(n => n + 1); };
    document.addEventListener('visibilitychange', update);
    const timer = setInterval(update, 60_000);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [isActorCurrent]);

  function journal(opener: string, slot?: Slot) {
    if (!isActorCurrent()) return;
    anchor.current = opener;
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
    return <div key={opener} data-today-anchor={opener}><ListRow title={time + ' · ' + s.name}
      sub={[...(queue ? [fmtDate(s.day)] : []), ...(s.location ? [s.location] : []), ...(change ? [change] : []),
        ...(s.cancelled ? [tr('Отменено')] : s.mine && review ? [review, tr('Уточните у администратора')] :
          progress ? [progress] : [])]}
      end={s.cancelled ? <Pill tone="danger">{tr('Отмена')}</Pill> :
        isSource ? <Pill tone="warning">{tr('Перенос')}</Pill> :
        queue ? <Pill tone="warning">{review ? tr('Проверить') : tr('Осталось {x}', { x: s.missing ?? 0 })}</Pill> :
          filter === 'club' && s.mine ? <Pill tone="primary">{tr('Моя группа')}</Pill> : undefined}
      onClick={action ? () => journal(opener, s) : undefined} /></div>;
  }

  return <main ref={main} className="page coach-today">
    <header><h1 tabIndex={-1}>{tr('Сегодня')}</h1><span>{fmtDate(schedule.data?.day ?? tbilisiToday())} · {clubCity()}</span></header>
    {schedule.data && !schedule.data.assigned && <p className="ks-card">{tr('Нет подтвержденных групп. Проверьте назначения с администратором.')}</p>}
    <section>
      <h2>{tr('Незакрытые отметки')} <small>{tr('7 дней')}</small></h2>
      {pending.status ?? (pending.data?.items.length ? pending.data.items.map((s, i) => lesson(s, i, true))
        : <p className="muted">{pending.data?.assigned ? tr('Нет незакрытых занятий') : tr('Нет назначений для проверки')}</p>)}
      <button type="button" data-today-anchor="journal" className="ks-btn secondary" onClick={() => journal('journal')}>{tr('Все отметки')}</button>
    </section>
    {homework !== null && <div data-today-anchor="homework" style={{ marginTop: 12 }}><ListRow title={tr('Домашние задания')} sub={[homework ? tr('Видео на проверке: {n}', { n: homework }) : tr('Задания и проверка видео')]}
      end={homework ? <Pill tone="warning">{homework}</Pill> : undefined} onClick={() => { if (!isActorCurrent()) return; anchor.current = 'homework'; nav.push('today.homework'); }} /></div>}
    <Segmented mode="filter" label={tr('Тренировки и ближайший матч')} value={filter} onChange={value => { if (isActorCurrent()) setFilter(value); }}
      items={[{ value: 'mine', label: tr('Мои') }, { value: 'club', label: tr('Весь клуб') }]} />
    <section>
      <h2>{tr('Расписание дня')}</h2>
      {schedule.status ?? (slots.length ? slots.map((s, i) => lesson(s, i, false))
        : <p className="muted">{tr('Сегодня нет групповых занятий')}</p>)}
    </section>
    <section>
      <h2>{tr('Ближайший матч')}</h2>
      {match.status ?? (next ? <div data-today-anchor={matchId ? 'match:' + matchId : undefined}><ListRow title={[next.team, next.opponent].filter(Boolean).join(' — ')}
        sub={[fmtDate(next.day) + ' · ' + next.time, ...(next.venue ? [next.venue] : [])]}
        onClick={matchId ? () => { if (!isActorCurrent()) return; anchor.current = 'match:' + matchId; nav.push('today.match', { id: matchId }); } : undefined} /></div> :
        <p className="muted">{filter === 'club' ? tr('Нет предстоящих опубликованных матчей клуба') : tr('Нет опубликованных матчей ваших групп')}</p>)}
    </section>
  </main>;
}
