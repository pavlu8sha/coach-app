import { useCallback, useEffect, useRef, useState } from 'react';
import { errMsg, fmtDate } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill, Segmented } from '../ui/components';
import { Loading } from './Message';
import { STATUS_LABEL, type TrainingRow } from './PlayerProfile';
import { tr } from '../i18n';

// Табель посещаемости в служебной карточке игрока (#924). Только чтение, данные из player_training_history (права функции не меняются).
export const ATTENDANCE_FLOOR = '2019-01-01'; // раньше приложения не было: ниже не заходим
const CHUNK = 400; // функция принимает не более 400 дней за вызов

const MAX_MORE_RANGES = 3;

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
const monthLabel = (ym: string) => tr('{x} {x2}', { x: [tr('январь'), tr('февраль'), tr('март'), tr('апрель'), tr('май'), tr('июнь'), tr('июль'), tr('август'), tr('сентябрь'), tr('октябрь'), tr('ноябрь'), tr('декабрь')][Number(ym.slice(5)) - 1], x2: ym.slice(0, 4) });

function Attendance({ playerId }: { playerId: string }) {
  const today = tbilisiToday();
  const thisMonth = today.slice(0, 7);
  const [mode, setMode] = useState<Mode>('cur');
  const [month, setMonth] = useState(addMonths(thisMonth, -2));
  const [filter, setFilter] = useState<keyof typeof TONE | null>(null);
  const [rows, setRows] = useState<TrainingRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emptyPage, setEmptyPage] = useState(false);
  const paging = useRef(false);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState<string | null>(null); // для «Вся история»: начало последней загруженной порции
  const live = useRef(true);
  const seq = useRef(0); // ответ устаревшего запроса отбрасывается
  useEffect(() => {
    live.current = true; // повторный setup в StrictMode возвращает true
    return () => { live.current = false; };
  }, []);

  const fetchRange = useCallback(async (f: string, t: string) => {
    const id = ++seq.current;
    setBusy(true);
    setError(null);
    paging.current = false;
    setEmptyPage(false);
    setRows(null);
    setFilter(null);
    const r = await supabase.rpc('player_training_history', { p: playerId, p_from: f, p_to: t });
    if (!live.current || id !== seq.current) return;
    setBusy(false);
    if (r.error) return setError(errMsg(r.error));
    const data = (r.data ?? []) as TrainingRow[];
    setRows(data);
    setFrom(f);
  }, [playerId]);

  const run = useCallback(() => {
    if (mode === 'cur') return void fetchRange(`${thisMonth}-01`, today);
    if (mode === 'prev') { const pm = addMonths(thisMonth, -1); return void fetchRange(monthStart(pm), monthEnd(pm)); }
    if (mode === 'month') return void fetchRange(monthStart(month), monthEnd(month) > today ? today : monthEnd(month));
    return void fetchRange(shift(today, -(CHUNK - 1)) < ATTENDANCE_FLOOR ? ATTENDANCE_FLOOR : shift(today, -(CHUNK - 1)), today);
  }, [mode, month, today, thisMonth, fetchRange]);
  useEffect(() => { run(); }, [run]);

  const more = async () => {
    if (!from || from <= ATTENDANCE_FLOOR || busy || paging.current) return;
    paging.current = true;
    const id = ++seq.current;
    setBusy(true);
    setError(null);
    setEmptyPage(false);
    let cursor = from;
    const loaded: TrainingRow[] = [];
    try {
      for (let i = 0; i < MAX_MORE_RANGES && cursor > ATTENDANCE_FLOOR; i += 1) {
        const to = shift(cursor, -1);
        const start = shift(to, -(CHUNK - 1));
        cursor = start < ATTENDANCE_FLOOR ? ATTENDANCE_FLOOR : start;
        const r = await supabase.rpc('player_training_history', { p: playerId, p_from: cursor, p_to: to });
        if (!live.current || id !== seq.current) return;
        if (r.error) throw r.error;
        const page = (r.data ?? []) as TrainingRow[];
        loaded.push(...page);
        if (page.some(row => !filter || row.status === filter)) break;
      }
      setRows(prev => [...(prev ?? []), ...loaded]);
      setFrom(cursor);
      setEmptyPage(!loaded.some(row => !filter || row.status === filter));
    } catch (error) {
      if (live.current && id === seq.current) setError(errMsg(error));
    } finally {
      if (live.current && id === seq.current) {
        paging.current = false;
        setBusy(false);
      }
    }
  };
  const canMore = mode === 'all' && from !== null && from > ATTENDANCE_FLOOR;
  const months: string[] = [];
  for (let m = thisMonth; m >= ATTENDANCE_FLOOR.slice(0, 7); m = addMonths(m, -1)) months.push(m);
  const count = (s: keyof typeof TONE) => (rows ?? []).filter(r => r.status === s).length;

  return (
    <>
      <Segmented label={tr('Период')} value={mode} onChange={setMode} items={[{ value: 'cur', label: tr('Этот месяц') }, { value: 'prev', label: tr('Прошлый месяц') }, { value: 'month', label: tr('Другой месяц') }, { value: 'all', label: tr('Вся история') }]} />
      {mode === 'month' && (
        <label className="field" style={{ marginTop: 8 }}>
          {tr('Месяц')}
          <select value={month} onChange={e => setMonth(e.target.value)}>
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </label>
      )}
      <p className="muted" style={{ margin: '10px 0' }}>{tr('История групповых занятий собирается с первой отметки ребенка. «Нет отметки» значит, что тренер не отметил посещение.')}</p>
      {error && (
        <p className="error" role="alert">
          {tr('Не удалось загрузить посещаемость: {error}', { error })}{' '}
          <button type="button" className="ks-btn secondary" onClick={() => (rows && mode === 'all' ? void more() : run())}>{tr('Повторить')}</button>
        </p>
      )}
      {!rows && !error && <div style={{ minHeight: 160 }}><Loading rows={3} /></div>}
      {rows && rows.length === 0 && !error && <EmptyState icon="calendar" title={tr('Отмеченных тренировок за этот период нет')} />}
      {rows && rows.length > 0 && (
        <>
          <section className="ks-card" aria-label={tr('Сводка периода')}>
            <p className="muted" style={{ marginTop: 0 }}>{mode === 'all' ? tr('Сводка за загруженный период') : tr('Сводка за выбранный период')}</p>
            {([null, 'present', 'absent', 'unmarked', ...(count('excused') ? ['excused'] as const : [])] as const).map(status => {
              const total = status ? count(status) : rows.length;
              return (
                <button key={status ?? 'all'} type="button" className="attendance-filter"
                  aria-pressed={filter === status} disabled={busy || !total}
                  onClick={() => { setEmptyPage(false); setFilter(filter === status ? null : status); }}>
                  <span>{status ? STATUS_LABEL[status] : tr('Все тренировки')}</span>
                  <b>{total}</b>
                </button>
              );
            })}
          </section>
          <ul className="ks-list" aria-label={tr('Тренировки')} style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }}>
            {(filter ? rows.filter(r => r.status === filter) : rows).map((r, i) => (
              <li key={`${r.day}|${r.starts_at ?? ''}|${r.kind}|${i}`} className="ks-slot">
                <span className="ks-slot-main">
                  {r.title}
                  <span className="ks-muted">{[fmtDate(r.day), ...(r.starts_at ? [r.starts_at.slice(0, 5)] : []), ...(r.group_name && r.kind === 'group' ? [r.group_name] : [])].join(' · ')}</span>
                </span>
                <Pill tone={TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill>
              </li>
            ))}
          </ul>
        </>
      )}
      {emptyPage && <p className="muted" role="status">{tr('За проверенный период больше подходящих тренировок не найдено')}</p>}
      {rows && canMore && !error && <button type="button" className="ks-btn secondary" style={{ marginTop: 10 }} disabled={busy} onClick={() => void more()}>{busy ? tr('Загружаю…') : tr('Показать еще')}</button>}
    </>
  );
}

// key: смена игрока полностью сбрасывает период и ленту
export default function PlayerAttendanceTab({ playerId }: { playerId: string }) {
  return <Attendance key={playerId} playerId={playerId} />;
}
