import { clubDay, intlZone } from '../lib/clubTime';
import { PAYMENT_METHODS, UNSPECIFIED_METHOD } from '../lib/paymentMethods';
import { useEffect, useState } from 'react';
import { coachError, fmtDate, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, Segmented } from '../ui/components';
import { canonicalLocation, locationOptions, useBranchNames } from '../lib/branches';
import { Loading } from './Message';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { monthIso, monthName } from '../lib/monthFormat';
import { ledgerStart } from '../lib/debtSeason';
import { useNavState } from '../nav';
import { payerName } from '../lib/payerName';
import { tr } from '../i18n';

interface StaffSum { staff_id: string | null; name: string; sum: number }
interface MethodSum { method: string; sum: number }
interface Row { id: string; kind: string; player: string; guest?: boolean | null; amount: number; paid_on: string; method: string; staff: string; recorded_at: string | null; location: string | null }
interface Report { total: number; by_method: MethodSum[]; by_staff: StaffSum[]; rows: Row[] }

type Preset = 'today' | 'day' | 'month' | 'custom';
const CAMP_KIND = tr('Сбор'); // вид операции из cash_report (0210)
const methodFilters = () => [{ value: '', label: tr('Все') }, ...PAYMENT_METHODS.map(value => ({ value, label: tr(value) })), { value: UNSPECIFIED_METHOD, label: tr('Не указан') }];

/** Оставляет операции, подходящие под условие: итоги, суммы по способам и по сотрудникам пересчитываются из показанных операций и сходятся с ними. */
function subset(r: Report, keep: (x: Row) => boolean): Report {
  const rows = r.rows.filter(keep);
  const sum = (key: (x: Row) => string) => {
    const m = new Map<string, number>();
    for (const x of rows) m.set(key(x), (m.get(key(x)) ?? 0) + x.amount);
    return [...m.entries()];
  };
  return {
    total: rows.reduce((a, x) => a + x.amount, 0),
    by_method: sum(x => x.method).map(([method, s]) => ({ method, sum: s })).sort((a, b) => a.method.localeCompare(b.method)),
    by_staff: sum(x => x.staff).map(([name, s]) => ({ staff_id: null, name, sum: s })).sort((a, b) => a.name.localeCompare(b.name)),
    rows,
  };
}

/** Порядок внесения (14.12): последние внесенные сверху, как в «Приеме оплат»; записи без времени (импорт) в конце. */
const entered = (x: Row) => { const t = x.recorded_at ? Date.parse(x.recorded_at) : NaN; return Number.isFinite(t) ? t : -Infinity; };
export const byEntry = (rows: Row[]): Row[] => [...rows].sort((a, b) => entered(b) - entered(a) || (a.paid_on < b.paid_on ? 1 : a.paid_on > b.paid_on ? -1 : 0) || String(a.id).localeCompare(String(b.id)));
const timeOf = (iso: string) => new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: intlZone() }).format(new Date(iso));
const dayOf = (iso: string) => clubDay(iso); // YYYY-MM-DD по часам клуба
/** Когда внесли: в день оплаты только время, иначе «внесено 14.12.2026 18:40», чтобы запись задним числом было видно. */
const whenOf = (x: Row) => (!x.recorded_at || !Number.isFinite(Date.parse(x.recorded_at)) ? null : dayOf(x.recorded_at) === x.paid_on ? timeOf(x.recorded_at) : tr('внесено {x} {x2}', { x: fmtDate(dayOf(x.recorded_at)), x2: timeOf(x.recorded_at) }));

const NO_CAMPS = '__nocamps'; // пункт списка «Без сборов»: все виды, кроме сбора

export const lastDay = (monthStart: string) => {
  const [y, m] = monthStart.split('-').map(Number);
  return `${monthStart.slice(0, 8)}${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};
/** Месяцы для выбора: от начала учета до текущего. */
const reportMonths = () => {
  const out: string[] = [];
  for (let d = new Date(); monthIso(d) >= ledgerStart(); d = new Date(d.getFullYear(), d.getMonth() - 1, 1)) out.push(monthIso(d));
  return out;
};

// Кассовый отчет (#264): поступления за день, месяц или период. Суммы считает сервер (0078): по сотрудникам и способам они сходятся с итогом.
// Отмена — строка с минусом. Способ вне «Наличные»/«Перевод» показан как «не указан».
export default function CashReport() {
  const branchNames = useBranchNames();
  const [preset, setPreset] = useNavState<Preset>('cr.preset', 'today');
  const [from, setFrom] = useNavState('cr.from', today());
  const [to, setTo] = useNavState('cr.to', today());
  const [location, setLocation] = useNavState('cr.location', '');
  const [method, setMethod] = useNavState('cr.method', '');
  const [report, setReport] = useState<Report | null>(null);
  const [vid, setVid] = useNavState('cr.vid', ''); // вид оплаты (#920): пусто = все виды, NO_CAMPS = без сборов
  const [err, setErr] = useState<string | null>(null);

  const choose = (p: Preset) => {
    setPreset(p);
    if (p === 'today') { setFrom(today()); setTo(today()); }
    if (p === 'day') setTo(from);
    if (p === 'month') pickMonth(from.slice(0, 8) + '01' >= ledgerStart() && from.slice(0, 8) + '01' <= today() ? from.slice(0, 8) + '01' : today().slice(0, 8) + '01');
  };
  // календарный месяц целиком: с 1-го по последнее число включительно (#921)
  const pickMonth = (m: string) => { setFrom(m); setTo(lastDay(m)); };

  useEffect(() => {
    if (!from || !to || to < from) return;
    setErr(null);
    setReport(null);
    void supabase.rpc('cash_report', { p_from: from, p_to: to, p_location: canonicalLocation(location) || null, p_staff: null, p_method: method || null }).then(r => {
      if (r.error) return setErr(coachError(r.error.message));
      const d = r.data as Report;
      setReport({ ...d, rows: byEntry(d.rows ?? []) });
    });
  }, [from, to, location, method]);

  // в rows нет идентификатора сотрудника: при двух сотрудниках с одним именем суммы по людям после фильтра вида были бы склеены, поэтому фильтр недоступен
  const ambiguousStaff = report ? new Set(report.by_staff.map(x => x.name)).size < report.by_staff.length : false;
  const vids = report ? [...new Set(report.rows.map(x => x.kind))] : [];
  const vidOk = vid === NO_CAMPS ? vids.includes(CAMP_KIND) : vids.includes(vid);
  const vidNow = !ambiguousStaff && vidOk ? vid : '';
  const sumOf = (k: string) => (report ? report.rows.filter(x => x.kind === k).reduce((a, x) => a + x.amount, 0) : 0);
  const shown = report ? (vidNow === NO_CAMPS ? subset(report, x => x.kind !== CAMP_KIND) : vidNow ? subset(report, x => x.kind === vidNow) : report) : null;

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Кассовый отчет')}</h1>
      <Segmented mode="filter" label={tr('Период отчета')} value={preset} onChange={choose} items={[{ value: 'today', label: tr('Сегодня') }, { value: 'day', label: tr('День') }, { value: 'month', label: tr('Месяц') }, { value: 'custom', label: tr('Период') }]} />
      {preset === 'day' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Дата')}<input type="date" value={from} onChange={e => { setFrom(e.target.value); setTo(e.target.value); }} /></label>
        </div>
      )}
      {preset === 'month' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Месяц')}
            <select value={from.slice(0, 8) + '01'} onChange={e => pickMonth(e.target.value)}>
              {reportMonths().map(m => <option key={m} value={m}>{monthName(m)}</option>)}
            </select>
          </label>
        </div>
      )}
      {preset === 'custom' && (
        <div className="ks-pair">
          <label className="field">{tr('С')}<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label className="field">{tr('По')}<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        </div>
      )}
      <div className="ks-pair" style={{ marginTop: 8 }}>
        <label className="field">{tr('Локация')}
          <select value={canonicalLocation(location)} onChange={e => setLocation(e.target.value)}>
            <option value="">{tr('Все локации')}</option>
            {locationOptions(location, branchNames).map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label className="field">{tr('Вид оплаты')}
          <select value={vidNow} disabled={ambiguousStaff} onChange={e => setVid(e.target.value)}>
            <option value="">{tr('Все виды')}</option>
            {vids.includes(CAMP_KIND) && <option value={NO_CAMPS}>{tr('Без сборов')}</option>}
            {vids.map(k => <option key={k} value={k}>{k} · {gel(sumOf(k))}</option>)}
          </select>
        </label>
      </div>
      {ambiguousStaff && <p role="status" className="ks-muted" style={{ margin: '0 0 8px' }}>{tr('Фильтр по виду недоступен: в отчете есть сотрудники с одинаковым именем, суммы по ним нельзя разделить.')}</p>}
      <div style={{ marginTop: 8 }}>
        <Segmented mode="filter" label={tr('Способ оплаты')} value={method} onChange={setMethod} items={methodFilters()} />
      </div>

      {to < from && <p role="alert" className="ks-muted">{tr('Конец периода раньше начала.')}</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!err && to >= from && !report && <Loading />}

      {report && shown && (
        <>
          <h2 className="ks-list-head"><span>{from === to ? fmtDate(from) : `${fmtDate(from)} — ${fmtDate(to)}`}</span><span>{gel(shown.total)}</span></h2>
          <div className="ks-tiles">
            {shown.by_method.map(m => <div key={m.method} className="ks-tile"><b>{m.method ? tr(m.method) : tr('Способ не указан')}</b>{gel(m.sum)}</div>)}
          </div>

          <h2 className="ks-list-head"><span>{tr('По сотрудникам')}</span></h2>
          {shown.by_staff.length === 0 && <div className="ks-muted">{tr('Нет поступлений')}</div>}
          {shown.by_staff.map(s => <ListRow key={s.staff_id ?? s.name} title={s.name} end={<Pill tone={s.sum < 0 ? 'danger' : 'success'}>{gel(s.sum)}</Pill>} />)}

          <h2 className="ks-list-head"><span>{tr('Операции')}</span><span>{shown.rows.length}</span></h2>
          {shown.rows.length === 0 && <EmptyState icon="box" title={tr('За период платежей нет')} />}
          {shown.rows.map(x => (
            <ListRow key={x.id} title={payerName({ player_name: x.player, guest: x.guest }, '')}
              sub={[[from !== to ? fmtDate(x.paid_on) : null, whenOf(x), x.kind, x.method && tr(x.method), x.staff, x.location].filter(Boolean).join(' · ')]}
              end={<Pill tone={x.amount < 0 ? 'danger' : 'success'}>{gel(x.amount)}</Pill>} />
          ))}
        </>
      )}
    </main>
  );
}
