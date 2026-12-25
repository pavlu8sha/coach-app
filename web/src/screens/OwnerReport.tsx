import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill, Segmented } from '../ui/components';
import { Loading } from './Message';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { monthIso, monthName } from '../lib/monthFormat';
import { tbilisiToday } from './OwnerExpenses';
import { lastDay } from './OwnerIncome';
import { tr } from '../i18n';

const MAX_DAYS = 400;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Экран владельца клуба (#269, шаг 3): «Итоги за период». Условия: docs/acceptance/owner-finance-269-report-2026-12-10.md.
// Все считает сервер (owner_report_summary; 0267): клуб и пользователь в вызов не передаются. Чистое движение показывается
// только после отметки владельца «источники подтверждены полными»; прибыль и остаток денег на дату не считаются.
interface Summary {
  received: number; other_income?: number; expenses: number; salary_paid: number; salary_accrued: number; salary_balance_end: number;
  received_by_method?: { method: string; total_sum: number }[];
  expenses_by_category: { name: string; total_sum: number }[];
  sources_complete: boolean; net: number | null;
}

const ERR: [string, string][] = [
  ['bad period', tr('Период указан неверно.')],
  ['ambiguous club', tr('У владельца несколько клубов: раздел пока не поддерживает такой случай.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
const repErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const monthsBack = () => {
  const out: string[] = [];
  const [y, m] = tbilisiToday().split('-').map(Number); // месяцы по календарю клуба, как и сервер
  for (let i = 0; i < 13; i++) out.push(monthIso(new Date(y, m - 1 - i, 1)));
  return out;
};

export default function OwnerReport() {
  const [preset, setPreset] = useNavState<'month' | 'custom'>('or.preset', 'month');
  const [from, setFrom] = useNavState('or.from', tbilisiToday().slice(0, 8) + '01');
  const [to, setTo] = useNavState('or.to', lastDay(tbilisiToday().slice(0, 8) + '01'));
  const [data, setData] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [busy, setBusy] = useState(false);
  const [markErr, setMarkErr] = useState<string | null>(null);
  const token = useRef(0);
  const periodOk = Boolean(from) && Boolean(to) && to >= from && days(from, to) <= MAX_DAYS;
  const pickMonth = (m: string) => { setFrom(m); setTo(lastDay(m)); };
  const choose = (p: 'month' | 'custom') => { setPreset(p); if (p === 'month') pickMonth(from.slice(0, 8) + '01'); };

  useEffect(() => {
    const my = ++token.current; // ответ на прежний месяц не затирает свежий
    setErr(null); setDenied(false); setData(null);
    if (!periodOk) return;
    void (async () => {
      try {
        const r = await supabase.rpc('owner_report_summary', { p_from: from, p_to: to });
        if (my !== token.current) return;
        if (r.error) { if (isForbidden(r.error)) setDenied(true); else setErr(repErr(r.error.message)); return; }
        setData(r.data as Summary);
      } catch {
        if (my === token.current) setErr(repErr('network'));
      }
    })();
  }, [from, to, bump, periodOk]);

  const mark = async (complete: boolean) => {
    if (busy) return;
    setBusy(true); setMarkErr(null);
    try {
      const r = await supabase.rpc('owner_report_set_complete', { p_complete: complete });
      if (r.error) setMarkErr(repErr(r.error.message)); else setBump(b => b + 1);
    } catch { setMarkErr(repErr('network')); } finally { setBusy(false); }
  };

  const months = [...new Set([...monthsBack(), from.slice(0, 8) + '01'])].sort().reverse();
  const empty = data && [data.received, data.other_income ?? 0, data.expenses, data.salary_paid, data.salary_accrued, data.salary_balance_end].every(v => Number(v) === 0);
  const bal = data?.salary_balance_end ?? 0;

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Итоги за период')}</h1>
      <Segmented mode="filter" label={tr('Период')} value={preset} onChange={choose} items={[{ value: 'month', label: tr('Месяц') }, { value: 'custom', label: tr('Период') }]} />
      {preset === 'month' && (
        <label className="field">{tr('Месяц')}
          <select value={from.slice(0, 8) + '01'} onChange={e => pickMonth(e.target.value)}>
            {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </label>
      )}
      {preset === 'custom' && (
        <div className="ks-pair">
          <label className="field">{tr('С')}<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label className="field">{tr('По')}<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        </div>
      )}
      {to < from && <p role="alert" className="ks-muted">{tr('Конец периода раньше начала.')}</p>}
      {to >= from && !periodOk && <p role="alert" className="ks-muted">{tr('Период не длиннее {MAX_DAYS} дней.', { MAX_DAYS })}</p>}

      {denied && <p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {periodOk && !denied && !err && !data && <Loading />}

      {periodOk && data && !denied && (empty ? <EmptyState icon="box" title={tr('За период данных нет')} /> : (
        <>
          <h2 className="ks-list-head"><span>{tr('Деньги за период')}</span></h2>
          <ListRow title={tr('Получено')} sub={[tr('Деньги от родителей по дате платежа, с учетом отмен')]} end={<Pill tone="neutral">{gel(data.received)}</Pill>} />
          {Number(data.other_income ?? 0) !== 0 && <ListRow title={tr('Прочие поступления')} sub={[tr('Внесены владельцем вручную, например спонсоры; платежи участников сюда не входят')]} end={<Pill tone="neutral">{gel(data.other_income ?? 0)}</Pill>} />}
          <ListRow title={tr('Расходы клуба')} sub={[tr('Журнал расходов по дате расхода')]} end={<Pill tone="neutral">{gel(data.expenses)}</Pill>} />
          <ListRow title={tr('Выплачено сотрудникам')} sub={[tr('По дате выплаты; в журнал расходов не входит')]} end={<Pill tone="neutral">{gel(data.salary_paid)}</Pill>} />
          {data.sources_complete && data.net !== null
            ? <ListRow title={tr('Чистое движение')} sub={[(Number(data.other_income ?? 0) !== 0 ? tr('Получено плюс прочие поступления минус расходы минус выплачено') : tr('Получено минус расходы минус выплачено'))]} end={<Pill tone="neutral">{gel(data.net)}</Pill>} />
            : <p className="ks-muted" role="note" style={{ margin: '8px 0' }}>{tr('Итог не показываем: источники не подтверждены полными. Три суммы выше показаны отдельно и не складываются в результат клуба.')}</p>}
          <div className="ks-btns">
            {data.sources_complete
              ? <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void mark(false)}>{tr('Снять отметку о полноте')}</button>
              : <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void mark(true)}>{tr('Источники полные: показывать итог')}</button>}
          </div>
          {markErr && <p role="alert" className="ks-muted">{markErr}</p>}

          <h2 className="ks-list-head"><span>{tr('Зарплаты')}</span></h2>
          <ListRow title={tr('Начислено за период')} sub={[tr('По месяцу работы: месяцы, которые целиком или частично входят в период')]} end={<Pill tone="neutral">{gel(data.salary_accrued)}</Pill>} />
          <ListRow title={bal < 0 ? tr('Переплачено на конец периода') : tr('К выплате на конец периода')} sub={[tr('Накопленный остаток: все начисления минус все выплаты')]} end={<Pill tone="neutral">{gel(Math.abs(bal))}</Pill>} />

          {(data.received_by_method ?? []).length > 0 && (
            <>
              <h2 className="ks-list-head"><span>{tr('Получено по способу оплаты')}</span></h2>
              {(data.received_by_method ?? []).map(m => <ListRow key={m.method} title={m.method ? tr(m.method) : tr('Способ не указан')} end={<Pill tone="neutral">{gel(m.total_sum)}</Pill>} />)}
            </>
          )}

          {data.expenses_by_category.length > 0 && (
            <>
              <h2 className="ks-list-head"><span>{tr('Расходы по категориям')}</span><span>{data.expenses_by_category.length}</span></h2>
              {data.expenses_by_category.map(c => <ListRow key={c.name} title={c.name} end={<Pill tone="neutral">{gel(c.total_sum)}</Pill>} />)}
            </>
          )}
        </>
      ))}
    </main>
  );
}
