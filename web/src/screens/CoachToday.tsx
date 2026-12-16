import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate, type CoachGroup } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { supabase } from '../lib/supabase';
import { useNav, useNavState, useNavStore } from '../nav';
import { ListRow, Pill, Segmented } from '../ui/components';
import { BackNav } from '../ui/nav';
import Sessions from './Sessions';
import CoachMatches from './CoachMatches';
import './CoachToday.css';

type Slot = {
  day: string; time: string; original: string; location: string | null; name: string;
  gid: string | null; mine: boolean; ambiguous: boolean; cancelled: boolean;
  missing: number | null; total: number | null;
};
type Match = { id: string; team: string; opponent: string | null; day: string; time: string; venue: string | null };
type Report<T> = { day: string; assigned: boolean; items: T[] };

function useBlock<T>(block: 'pending' | 'day' | 'match', revision: number) {
  const [data, setData] = useState<Report<T>>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    setData(undefined);
    async function load() {
      const res = await supabase.rpc('coach_today', { p_block: block });
      if (res.error || !res.data?.day || !Array.isArray(res.data.items)) throw new Error();
      if (active) setData(res.data);
    }
    void load().catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [block, revision, attempt]);
  const status = error ? <div role="alert" className="ks-card">{tr('Не удалось загрузить этот раздел')}
    <button className="ks-btn secondary" onClick={() => setAttempt(n => n + 1)}>{tr('Повторить')}</button>
  </div> : !data ? <p role="status">{tr('Загрузка…')}</p> : null;
  return { data, status };
}

export default function CoachToday({ groups }: { groups: CoachGroup[] }) {
  const nav = useNav();
  if (nav.entries[1]?.screen === 'form') return <CoachMatches groups={groups} allTeams directId={nav.entries[1].params.id} />;
  if (nav.depth > 1) return <>
    {nav.depth === 2 && <div className="coach-return"><BackNav managed onBack={nav.back} /></div>}
    <Sessions groups={groups} />
  </>;
  return <Dashboard groups={groups} />;
}

function Dashboard({ groups }: { groups: CoachGroup[] }) {
  const nav = useNav();
  const store = useNavStore();
  const [filter, setFilter] = useNavState<'mine' | 'club'>('today.filter', 'mine');
  const [revision, refresh] = useState(0);
  const pending = useBlock<Slot>('pending', revision);
  const schedule = useBlock<Slot>('day', revision);
  const match = useBlock<Match>('match', revision);
  const next = match.data?.items[0];
  const slots = schedule.data?.items.filter(s => filter === 'club' || s.mine) ?? [];
  useEffect(() => {
    const update = () => { if (!document.hidden) refresh(n => n + 1); };
    document.addEventListener('visibilitychange', update);
    const timer = setInterval(update, 60_000);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  function journal(slot?: Slot) {
    store.setUi(nav.root, 0, 'date', slot?.day ?? tbilisiToday());
    store.setUi(nav.root, 0, 'tab', 'grp');
    if (slot) {
      store.setUi(nav.root, 0, 'gid', slot.gid);
      store.setUi(nav.root, 0, 'all', true);
    }
    nav.push('journal');
  }

  function lesson(s: Slot, i: number, queue: boolean) {
    const time = s.original === s.time || s.cancelled ? s.time : s.original + ' → ' + s.time;
    const review = s.ambiguous ? tr('Несколько занятий в один день') : s.total === 0 ? tr('Пустой состав') : null;
    const action = s.mine && !s.cancelled && !review && s.gid && groups.some(g => g.id === s.gid);
    const progress = s.total ? tr('Отмечено {x} из {y}', { x: s.total - (s.missing ?? 0), y: s.total }) : null;
    return <ListRow key={i} title={time + ' · ' + s.name}
      sub={[...(queue ? [fmtDate(s.day)] : []), ...(s.location ? [s.location] : []),
        ...(s.cancelled ? [tr('Отменено')] : s.mine && review ? [review, tr('Уточните у администратора')] :
          progress ? [progress] : [])]}
      end={s.cancelled ? <Pill tone="danger">{tr('Отмена')}</Pill> :
        queue ? <Pill tone="warning">{review ? tr('Проверить') : tr('Осталось {x}', { x: s.missing ?? 0 })}</Pill> :
          filter === 'club' && s.mine ? <Pill tone="primary">{tr('Моя группа')}</Pill> : undefined}
      onClick={action ? () => journal(s) : undefined} />;
  }

  return <main className="page coach-today">
    <header><h1>{tr('Сегодня')}</h1><span>{fmtDate(schedule.data?.day ?? tbilisiToday())} · {tr('Тбилиси')}</span></header>
    {schedule.data && !schedule.data.assigned && <p className="ks-card">{tr('Нет подтвержденных групп. Проверьте назначения с администратором.')}</p>}
    <section>
      <h2>{tr('Незакрытые отметки')} <small>{tr('7 дней')}</small></h2>
      {pending.status ?? (pending.data?.items.length ? pending.data.items.map((s, i) => lesson(s, i, true))
        : <p className="muted">{pending.data?.assigned ? tr('Нет незакрытых занятий') : tr('Нет назначений для проверки')}</p>)}
      <button className="ks-btn secondary" onClick={() => journal()}>{tr('Все отметки')}</button>
    </section>
    <section>
      <h2>{tr('Расписание дня')}</h2>
      <Segmented label={tr('Расписание дня')} value={filter} onChange={setFilter}
        items={[{ value: 'mine', label: tr('Мои') }, { value: 'club', label: tr('Весь клуб') }]} />
      {schedule.status ?? (slots.length ? slots.map((s, i) => lesson(s, i, false))
        : <p className="muted">{tr('Сегодня нет групповых занятий')}</p>)}
    </section>
    <section>
      <h2>{tr('Ближайший матч')}</h2>
      {match.status ?? (next ? <ListRow title={[next.team, next.opponent].filter(Boolean).join(' — ')}
        sub={[fmtDate(next.day) + ' · ' + next.time, ...(next.venue ? [next.venue] : [])]}
        onClick={() => nav.push('form', { id: next.id })} /> :
        <p className="muted">{tr('Нет опубликованных матчей ваших групп')}</p>)}
    </section>
  </main>;
}
