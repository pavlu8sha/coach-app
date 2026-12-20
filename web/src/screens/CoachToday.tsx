import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { tr } from '../i18n';
import { fmtDate, type CoachGroup } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { supabase } from '../lib/supabase';
import { TodayMutationScope } from '../lib/todayMutationScope';
import { useNav, useNavState, useNavStore } from '../nav';
import { ListRow, Pill, Segmented } from '../ui/components';
import { BackNav } from '../ui/nav';
import Sessions from './Sessions';
import { CoachTodayMatch } from './CoachMatches';
import './CoachToday.css';

type Slot = {
  day: string; time: string; original: string; location: string | null; name: string;
  gid: string | null; mine: boolean; ambiguous: boolean; cancelled: boolean;
  missing: number | null; total: number | null;
};
type Match = { id: string; team: string; opponent: string | null; day: string; time: string; venue: string | null };
type Report<T> = { day: string; assigned: boolean; items: T[] };

type IsCurrent = () => boolean;
const detachedActor = () => true;

function useBlock<T>(block: 'pending' | 'day' | 'match', revision: number, isActorCurrent: IsCurrent) {
  const [data, setData] = useState<Report<T>>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    setData(undefined);
    async function load() {
      if (!isActorCurrent()) return;
      const res = await supabase.rpc('coach_today', { p_block: block });
      if (res.error || !res.data?.day || !Array.isArray(res.data.items)) throw new Error();
      if (active && isActorCurrent()) setData(res.data);
    }
    void load().catch(() => { if (active && isActorCurrent()) setError(true); });
    return () => { active = false; };
  }, [block, revision, attempt, isActorCurrent]);
  const status = error ? <div role="alert" className="ks-card">{tr('Не удалось загрузить этот раздел')}
    <button className="ks-btn secondary" onClick={() => { if (isActorCurrent()) setAttempt(n => n + 1); }}>{tr('Повторить')}</button>
  </div> : !data ? <p role="status">{tr('Загрузка…')}</p> : null;
  return { data, status, settled: error || !!data };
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
    <Sessions groups={journalGroups} />
  </FocusFrame></TodayMutationScope.Provider>;
  return <Dashboard groups={groups} anchor={anchor} isActorCurrent={isActorCurrent} />;
}

function Dashboard({ groups, anchor, isActorCurrent }: { groups: CoachGroup[]; anchor: RefObject<string | null>; isActorCurrent: IsCurrent }) {
  const nav = useNav();
  const store = useNavStore();
  const [filter, setFilter] = useNavState<'mine' | 'club'>('today.filter', 'mine');
  const [revision, refresh] = useState(0);
  const pending = useBlock<Slot>('pending', revision, isActorCurrent);
  const schedule = useBlock<Slot>('day', revision, isActorCurrent);
  const match = useBlock<Match>('match', revision, isActorCurrent);
  const next = match.data?.items[0];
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
    nav.push('today.journal');
  }

  function lesson(s: Slot, i: number, queue: boolean) {
    const time = s.original === s.time || s.cancelled ? s.time : s.original + ' → ' + s.time;
    const review = s.ambiguous ? tr('Несколько занятий в один день') : s.total === 0 ? tr('Пустой состав') : null;
    const action = s.mine && !s.cancelled && !review && s.gid && groups.some(g => g.id === s.gid);
    const progress = s.total ? tr('Отмечено {x} из {y}', { x: s.total - (s.missing ?? 0), y: s.total }) : null;
    const opener = (queue ? 'pending:' : 'day:') + [s.day, s.original, s.gid ?? i].join(':');
    return <div key={opener} data-today-anchor={opener}><ListRow title={time + ' · ' + s.name}
      sub={[...(queue ? [fmtDate(s.day)] : []), ...(s.location ? [s.location] : []),
        ...(s.cancelled ? [tr('Отменено')] : s.mine && review ? [review, tr('Уточните у администратора')] :
          progress ? [progress] : [])]}
      end={s.cancelled ? <Pill tone="danger">{tr('Отмена')}</Pill> :
        queue ? <Pill tone="warning">{review ? tr('Проверить') : tr('Осталось {x}', { x: s.missing ?? 0 })}</Pill> :
          filter === 'club' && s.mine ? <Pill tone="primary">{tr('Моя группа')}</Pill> : undefined}
      onClick={action ? () => journal(opener, s) : undefined} /></div>;
  }

  return <main ref={main} className="page coach-today">
    <header><h1 tabIndex={-1}>{tr('Сегодня')}</h1><span>{fmtDate(schedule.data?.day ?? tbilisiToday())} · {tr('Тбилиси')}</span></header>
    {schedule.data && !schedule.data.assigned && <p className="ks-card">{tr('Нет подтвержденных групп. Проверьте назначения с администратором.')}</p>}
    <section>
      <h2>{tr('Незакрытые отметки')} <small>{tr('7 дней')}</small></h2>
      {pending.status ?? (pending.data?.items.length ? pending.data.items.map((s, i) => lesson(s, i, true))
        : <p className="muted">{pending.data?.assigned ? tr('Нет незакрытых занятий') : tr('Нет назначений для проверки')}</p>)}
      <button type="button" data-today-anchor="journal" className="ks-btn secondary" onClick={() => journal('journal')}>{tr('Все отметки')}</button>
    </section>
    <section>
      <h2>{tr('Расписание дня')}</h2>
      <Segmented label={tr('Расписание дня')} value={filter} onChange={value => { if (isActorCurrent()) setFilter(value); }}
        items={[{ value: 'mine', label: tr('Мои') }, { value: 'club', label: tr('Весь клуб') }]} />
      {schedule.status ?? (slots.length ? slots.map((s, i) => lesson(s, i, false))
        : <p className="muted">{tr('Сегодня нет групповых занятий')}</p>)}
    </section>
    <section>
      <h2>{tr('Ближайший матч')}</h2>
      {match.status ?? (next ? <div data-today-anchor={'match:' + next.id}><ListRow title={[next.team, next.opponent].filter(Boolean).join(' — ')}
        sub={[fmtDate(next.day) + ' · ' + next.time, ...(next.venue ? [next.venue] : [])]}
        onClick={() => { if (!isActorCurrent()) return; anchor.current = 'match:' + next.id; nav.push('today.match', { id: next.id }); }} /></div> :
        <p className="muted">{tr('Нет опубликованных матчей ваших групп')}</p>)}
    </section>
  </main>;
}
