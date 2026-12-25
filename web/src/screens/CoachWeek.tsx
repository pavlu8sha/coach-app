import { useEffect, useState } from 'react';
import { lang, tr } from '../i18n';
import { canonicalLocation } from '../lib/branches';
import { clubCity } from '../lib/clubTime';
import { addDays, fmtDate, fmtShort } from '../lib/coach';
import { clubChanged, loadWeek, type TodayReadScope, type WeekItem, type WeekReport } from '../lib/coachToday';
import { useNavState } from '../nav';
import { ListRow, Pill, Segmented } from '../ui/components';
import './CoachToday.css';
import { upFirst } from '../lib/monthYear';

type Which = 'this' | 'next';
type State = { scope: TodayReadScope; which: Which; data?: WeekReport; error?: 'missing' | 'failed' };

// «U10-A» не должно рваться по дефису на узком экране.
const solid = (name: string) => name.replace(/-(?=[A-Z]$)/, '\u2060-\u2060');

const weekday = (day: string) => {
  const name = new Date(day + 'T12:00:00Z').toLocaleDateString(lang(), { weekday: 'long', timeZone: 'UTC' });
  return upFirst(name);
};

/** Расписание тренера на неделю, только чтение. Условия: docs/acceptance/coach-week-911.md. */
export default function CoachWeek({ scope, onClubChanged }: { scope: TodayReadScope; onClubChanged?: () => void }) {
  const [which, setWhich] = useNavState<Which>('week.which', 'this');
  const [filter, setFilter] = useNavState<'mine' | 'club'>('week.filter', 'mine');
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<State>();
  // Ответ другой недели или прежнего аккаунта не показываем даже в одном кадре.
  const shown = state?.scope === scope && state.which === which ? state : undefined;

  useEffect(() => {
    let live = true, sequence = 0;
    const load = async () => {
      const own = ++sequence;
      const current = () => live && own === sequence && scope.current();
      const res = await loadWeek(which === 'next', scope, current);
      if (!current()) return;
      if (clubChanged(res.error)) { onClubChanged?.(); return; }
      if (res.data) setState({ scope, which, data: res.data });
      // Тихое обновление не удалось: показанное расписание остается на экране.
      else setState(prev => prev?.scope === scope && prev.which === which && prev.data ? prev
        : { scope, which, error: res.error?.code === 'PGRST202' ? 'missing' : 'failed' });
    };
    void load();
    const update = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', update);
    const timer = setInterval(update, 60_000);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [which, attempt, scope, onClubChanged]);

  const data = shown?.data;
  const days: string[] = [];
  if (data) for (let d = data.from; d <= data.to; d = addDays(d, 1)) days.push(d);
  const items = data?.items.filter(i => filter === 'club' || i.mine) ?? [];

  function row(i: WeekItem, key: number) {
    const match = i.type === 'match';
    const until = i.end ? i.time + '–' + i.end : i.time;
    const time = !i.time ? tr('Время не указано') : i.original && i.original !== i.time && !i.cancelled ? i.original + ' → ' + until : until;
    const named = i.kind && i.kind === i.name ? tr(i.name) : solid(i.name);
    const change = i.to_day && i.to_time ? tr('Перенесено на {day} в {time}', { day: fmtDate(i.to_day), time: i.to_time })
      : i.from_day ? tr('Перенос вместо {day}', { day: fmtDate(i.from_day) })
      : i.unscheduled ? tr('Внеплановая тренировка') : null;
    return <ListRow key={key} title={time + ' · ' + (match ? [i.name, i.opponent].filter(Boolean).join(' — ') : named)}
      sub={[...(match ? [tr('Матч')] : []), ...(i.location ? [canonicalLocation(i.location)] : []), ...(i.coaches ? [i.coaches] : []), ...(change ? [change] : [])]}
      end={i.cancelled ? <Pill tone="danger">{tr('Отменено')}</Pill> : i.to_day ? <Pill tone="warning">{tr('Перенос')}</Pill>
        : filter === 'club' && i.mine ? <Pill tone="primary">{tr('Мое')}</Pill> : undefined} />;
  }

  return <main className="page coach-today">
    <header><h1>{tr('Неделя')}</h1><span>{data ? fmtShort(data.from) + ' – ' + fmtShort(data.to) + ' · ' : ''}{clubCity()}</span></header>
    <Segmented mode="filter" label={tr('Какая неделя')} value={which} onChange={setWhich}
      items={[{ value: 'this', label: tr('Эта неделя') }, { value: 'next', label: tr('Следующая') }]} />
    <Segmented mode="filter" label={tr('Чьи занятия')} value={filter} onChange={setFilter}
      items={[{ value: 'mine', label: tr('Мои') }, { value: 'club', label: tr('Весь клуб') }]} />
    {data && !data.linked && <p className="ks-card">{tr('Ваш аккаунт не связан с карточкой тренера, поэтому «Мои» пусто. Попросите администратора связать его.')}</p>}
    {shown?.error === 'missing' ? <p className="ks-card">{tr('Расписание недели пока недоступно')}</p>
      : shown?.error ? <div role="alert" className="ks-card">{tr('Не удалось загрузить этот раздел')}
        <button type="button" className="ks-btn secondary" onClick={() => { setState(undefined); retry(n => n + 1); }}>{tr('Повторить')}</button></div>
      : !data ? <p role="status">{tr('Загрузка…')}</p>
      : days.map(day => {
        const list = items.filter(i => i.day === day);
        return <section key={day} aria-label={weekday(day)}>
          <h2>{weekday(day)} <small>{day === data.day ? tr('Сегодня') + ' · ' : ''}{fmtShort(day)}</small></h2>
          {list.length ? list.map(row) : <p className="muted">{tr('Занятий нет')}</p>}
        </section>;
      })}
  </main>;
}
