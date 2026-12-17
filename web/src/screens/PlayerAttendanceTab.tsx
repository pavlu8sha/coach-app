import { useCallback, useEffect, useRef, useState } from 'react';
import { errMsg, fmtDate } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill, Segmented } from '../ui/components';
import { Loading } from './Message';
import { STATUS_LABEL, type TrainingRow } from './PlayerProfile';
import { tr } from '../i18n';
import './PlayerAttendanceTab.css';

// Табель посещаемости в служебной карточке игрока (#924). Только чтение, данные из player_training_history (права функции не меняются).
export const ATTENDANCE_FLOOR = '2019-01-01'; // раньше приложения не было: ниже не заходим
const CHUNK = 400; // функция принимает не более 400 дней за вызов

type Mode = 'cur' | 'prev' | 'month' | 'all';
const TONE = { present: 'success', absent: 'danger', excused: 'warning', unmarked: 'neutral' } as const;

const shift = (iso: string, d: number) => {
  const x = new Date(iso + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
};
const monthStart = (ym: string) => `${ym}-01`;
const monthEnd = (ym: string) => {
  const d = new Date(`${ym}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
};
const addMonths = (ym: string, n: number) => {
  const d = new Date(`${ym}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const monthName = (n: number) => [tr('январь'), tr('февраль'), tr('март'), tr('апрель'), tr('май'), tr('июнь'), tr('июль'), tr('август'), tr('сентябрь'), tr('октябрь'), tr('ноябрь'), tr('декабрь')][n - 1];

function Attendance({ playerId }: { playerId: string }) {
  const today = tbilisiToday();
  const thisMonth = today.slice(0, 7);
  const [mode, setMode] = useState<Mode>('cur');
  const [month, setMonth] = useState(addMonths(thisMonth, -2));
  const [filter, setFilter] = useState<keyof typeof TONE | null>(null);
  const [draftMonth, setDraftMonth] = useState(month);
  const [start, setStart] = useState<{ status: 'loading' | 'error' } | { status: 'ready'; day: string | null }>({ status: 'loading' });
  const [startAttempt, setStartAttempt] = useState(0);
  const firstMonth = start.status === 'ready' ? start.day?.slice(0, 7) : undefined;
  const selectedMonth = firstMonth && month < firstMonth ? firstMonth : month;
  const pickerMonth = firstMonth && draftMonth < firstMonth ? firstMonth : draftMonth;
  const [rows, setRows] = useState<TrainingRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState<string | null>(null); // для «Вся история»: начало последней загруженной порции
  const live = useRef(true);
  const seq = useRef(0); // ответ устаревшего запроса отбрасывается
  useEffect(() => {
    live.current = true; // повторный setup в StrictMode возвращает true
    return () => { live.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setStart({ status: 'loading' });
    void (async () => {
      try {
        const r = await supabase.rpc('player_training_history_start', { p: playerId });
        if (!active) return;
        const day = r.data;
        if (r.error || !(day === null || (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= ATTENDANCE_FLOOR && day <= today))) {
          setStart({ status: 'error' });
        } else setStart({ status: 'ready', day });
      } catch {
        if (active) setStart({ status: 'error' });
      }
    })();
    return () => { active = false; };
  }, [playerId, startAttempt, today]);

  const fetchRange = useCallback(async (f: string, t: string, append: boolean) => {
    const id = ++seq.current;
    setBusy(true);
    setError(null);
    if (!append) {
      setRows(null);
      setFilter(null);
    }
    const r = await supabase.rpc('player_training_history', { p: playerId, p_from: f, p_to: t });
    if (!live.current || id !== seq.current) return;
    setBusy(false);
    if (r.error) return setError(errMsg(r.error));
    const data = (r.data ?? []) as TrainingRow[];
    setRows(prev => (append ? [...(prev ?? []), ...data] : data));
    setFrom(f);
  }, [playerId]);

  const chosenMonth = mode === 'month' ? selectedMonth : null;
  const chosenFirstMonth = mode === 'month' ? firstMonth : undefined;
  const run = useCallback(() => {
    if (mode === 'cur') return void fetchRange(`${thisMonth}-01`, today, false);
    if (mode === 'prev') { const pm = addMonths(thisMonth, -1); return void fetchRange(monthStart(pm), monthEnd(pm), false); }
    if (mode === 'month') {
      if (!chosenFirstMonth || !chosenMonth) { ++seq.current; setRows(null); setError(null); setBusy(false); return; }
      return void fetchRange(monthStart(chosenMonth), monthEnd(chosenMonth) > today ? today : monthEnd(chosenMonth), false);
    }
    return void fetchRange(shift(today, -(CHUNK - 1)) < ATTENDANCE_FLOOR ? ATTENDANCE_FLOOR : shift(today, -(CHUNK - 1)), today, false);
  }, [mode, chosenMonth, chosenFirstMonth, today, thisMonth, fetchRange]);
  useEffect(() => { run(); }, [run]);

  const more = () => {
    if (!from) return;
    const to = shift(from, -1);
    const f = shift(to, -(CHUNK - 1));
    void fetchRange(f < ATTENDANCE_FLOOR ? ATTENDANCE_FLOOR : f, to, true);
  };
  const canMore = mode === 'all' && from !== null && from > ATTENDANCE_FLOOR;
  const firstYear = Number(firstMonth?.slice(0, 4) ?? thisMonth.slice(0, 4));
  const firstMonthNumber = Number(firstMonth?.slice(5) ?? thisMonth.slice(5));
  const currentYear = Number(thisMonth.slice(0, 4));
  const currentMonth = Number(thisMonth.slice(5));
  const draftYear = Number(pickerMonth.slice(0, 4));
  const draftMonthNumber = Number(pickerMonth.slice(5));
  const monthFloor = draftYear === firstYear ? firstMonthNumber : 1;
  const monthLimit = draftYear === currentYear ? currentMonth : 12;
  const setDraft = (year: number, number: number) => setDraftMonth(`${year}-${String(number).padStart(2, '0')}`);
  const count = (s: TrainingRow['status']) => (rows ?? []).filter(r => r.status === s).length;

  return (
    <>
      <div className="attendance-period">
        <Segmented label={tr('Период')} value={mode} onChange={setMode} items={[{ value: 'cur', label: tr('Этот месяц') }, { value: 'prev', label: tr('Прошлый месяц') }, { value: 'month', label: tr('Другой месяц') }, { value: 'all', label: tr('Вся история') }]} />
      </div>
      {mode === 'month' && start.status === 'loading' && <Loading rows={1} />}
      {mode === 'month' && start.status === 'error' && (
        <div className="ks-card" role="alert">
          <p>{tr('Не удалось определить первый месяц истории.')}</p>
          <button type="button" className="ks-btn secondary sm" onClick={() => setStartAttempt(n => n + 1)}>{tr('Повторить')}</button>
        </div>
      )}
      {mode === 'month' && start.status === 'ready' && start.day === null && (
        <EmptyState icon="calendar" title={tr('Отмеченных тренировок за этот период нет')} />
      )}
      {mode === 'month' && firstMonth && (
        <form onSubmit={e => { e.preventDefault(); setMonth(pickerMonth); }} style={{ marginTop: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: 8 }}>
            <label className="field">
              {tr('Месяц')}
              <select value={draftMonthNumber} onChange={e => setDraft(draftYear, Number(e.target.value))}>
                {Array.from({ length: monthLimit - monthFloor + 1 }, (_, i) => <option key={i + monthFloor} value={i + monthFloor}>{monthName(i + monthFloor)}</option>)}
              </select>
            </label>
            <label className="field">
              {tr('Год')}
              <select value={draftYear} onChange={e => {
                const year = Number(e.target.value);
                setDraft(year, Math.max(year === firstYear ? firstMonthNumber : 1, Math.min(year === currentYear ? currentMonth : 12, draftMonthNumber)));
              }}>
                {Array.from({ length: currentYear - firstYear + 1 }, (_, i) => <option key={currentYear - i}>{currentYear - i}</option>)}
              </select>
            </label>
          </div>
          <button type="submit" className="ks-btn secondary sm" disabled={pickerMonth === selectedMonth}>{tr('Показать')}</button>
        </form>
      )}
      <p className="muted" style={{ margin: '10px 0' }}>{tr('История групповых занятий собирается с первой отметки ребенка. «Нет отметки» значит, что тренер не отметил посещение.')}</p>
      {error && (
        <p className="error" role="alert">
          {tr('Не удалось загрузить посещаемость: {error}', { error })}{' '}
          <button type="button" className="ks-btn secondary" onClick={() => (rows && mode === 'all' ? more() : run())}>{tr('Повторить')}</button>
        </p>
      )}
      {!rows && !error && (mode !== 'month' || firstMonth) && <div style={{ minHeight: 160 }}><Loading rows={3} /></div>}
      {rows && rows.length === 0 && !error && <EmptyState icon="calendar" title={tr('Отмеченных тренировок за этот период нет')} />}
      {rows && rows.length > 0 && (
        <section className="ks-card" aria-label={tr('Сводка периода')}>
          <p className="muted" style={{ marginTop: 0 }}>{mode === 'all' ? tr('Сводка за загруженный период') : tr('Сводка за выбранный период')}</p>
          {([null, 'present', 'absent', 'unmarked', ...(count('excused') ? ['excused'] as const : [])] as const).map(status => {
              const total = status ? count(status) : rows.length;
              return (
                <button key={status ?? 'all'} type="button" className="attendance-filter"
                  aria-pressed={filter === status} disabled={!total}
                  onClick={() => setFilter(filter === status ? null : status)}>
                  <span>{status ? STATUS_LABEL[status] : tr('Все тренировки')}</span>
                  <b>{total}</b>
                </button>
              );
            })}
        </section>
      )}
      {rows && (rows.length > 0 || (canMore && !error)) && (
        <section className="ks-card attendance-history" aria-label={tr('История тренировок')}>
          {rows.length > 0 && <ul className="ks-list attendance-history-list" aria-label={tr('Тренировки')}>
            {(filter ? rows.filter(r => r.status === filter) : rows).map((r, i) => (
              <li key={`${r.day}|${r.starts_at ?? ''}|${r.kind}|${i}`} className="ks-slot">
                <span className="ks-slot-main">
                  {r.title}
                  <span className="ks-muted">{[fmtDate(r.day), ...(r.starts_at ? [r.starts_at.slice(0, 5)] : []), ...(r.group_name && r.kind === 'group' ? [r.group_name] : [])].join(' · ')}</span>
                </span>
                <Pill tone={TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill>
              </li>
            ))}
          </ul>}
          {canMore && !error && (
            <div className="attendance-history-more">
              <button type="button" className="ks-btn secondary sm" disabled={busy} onClick={more}>{tr('Показать еще')}</button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

// key: смена игрока полностью сбрасывает период и ленту
export default function PlayerAttendanceTab({ playerId }: { playerId: string }) {
  return <Attendance key={playerId} playerId={playerId} />;
}
