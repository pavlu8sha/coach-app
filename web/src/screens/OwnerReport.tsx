import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { gel, monthIso, monthName } from './MonthPayments';
import { tbilisiToday } from './OwnerExpenses';
import { lastDay } from './OwnerIncome';

// Экран владельца клуба (#269, шаг 3): «Итоги за период». Условия: docs/acceptance/owner-finance-269-report-2026-12-10.md.
// Всё считает сервер (owner_report_summary; 0267): клуб и пользователь в вызов не передаются. Чистое движение показывается
// только после отметки владельца «источники подтверждены полными»; прибыль и остаток денег на дату не считаются.
interface Summary {
  received: number; expenses: number; salary_paid: number; salary_accrued: number; salary_balance_end: number;
  expenses_by_category: { name: string; total_sum: number }[];
  sources_complete: boolean; net: number | null;
}

const ERR: [string, string][] = [
  ['bad period', 'Период указан неверно.'],
  ['ambiguous club', 'У владельца несколько клубов: раздел пока не поддерживает такой случай.'],
  ['network', 'Нет связи. Попробуйте ещё раз.'],
];
const repErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? 'Не получилось. Попробуйте ещё раз.';
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const monthsBack = () => {
  const out: string[] = [];
  const [y, m] = tbilisiToday().split('-').map(Number); // месяцы по календарю Asia/Tbilisi, как и сервер
  for (let i = 0; i < 13; i++) out.push(monthIso(new Date(y, m - 1 - i, 1)));
  return out;
};

export default function OwnerReport() {
  const [month, setMonth] = useNavState('or.month', tbilisiToday().slice(0, 8) + '01');
  const [data, setData] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [busy, setBusy] = useState(false);
  const [markErr, setMarkErr] = useState<string | null>(null);
  const token = useRef(0);
  const from = month.slice(0, 8) + '01';
  const to = lastDay(from);

  useEffect(() => {
    const my = ++token.current; // ответ на прежний месяц не затирает свежий
    setErr(null); setDenied(false); setData(null);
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
  }, [from, to, bump]);

  const mark = async (complete: boolean) => {
    if (busy) return;
    setBusy(true); setMarkErr(null);
    try {
      const r = await supabase.rpc('owner_report_set_complete', { p_complete: complete });
      if (r.error) setMarkErr(repErr(r.error.message)); else setBump(b => b + 1);
    } catch { setMarkErr(repErr('network')); } finally { setBusy(false); }
  };

  const months = [...new Set([...monthsBack(), from])].sort().reverse();
  const empty = data && [data.received, data.expenses, data.salary_paid, data.salary_accrued, data.salary_balance_end].every(v => Number(v) === 0);
  const bal = data?.salary_balance_end ?? 0;

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>Итоги за период</h1>
      <label className="field">Месяц
        <select value={from} onChange={e => setMonth(e.target.value)}>
          {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </label>

      {denied && <p role="alert" className="ks-muted">Нет доступа к этому разделу.</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!denied && !err && !data && <Loading />}

      {data && !denied && (empty ? <EmptyState icon="box" title="За период данных нет" /> : (
        <>
          <h2 className="ks-list-head"><span>Деньги за месяц</span></h2>
          <ListRow title="Получено" sub={['Деньги от родителей по дате платежа, с учётом отмен']} end={<Pill tone="neutral">{gel(data.received)}</Pill>} />
          <ListRow title="Расходы клуба" sub={['Журнал расходов по дате расхода']} end={<Pill tone="neutral">{gel(data.expenses)}</Pill>} />
          <ListRow title="Выплачено сотрудникам" sub={['По дате выплаты; в журнал расходов не входит']} end={<Pill tone="neutral">{gel(data.salary_paid)}</Pill>} />
          {data.sources_complete && data.net !== null
            ? <ListRow title="Чистое движение" sub={['Получено минус расходы минус выплачено']} end={<Pill tone="neutral">{gel(data.net)}</Pill>} />
            : <p className="ks-muted" role="note" style={{ margin: '8px 0' }}>Итог не показываем: источники не подтверждены полными. Три суммы выше показаны отдельно и не складываются в результат клуба.</p>}
          <div className="ks-btns">
            {data.sources_complete
              ? <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void mark(false)}>Снять отметку о полноте</button>
              : <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void mark(true)}>Источники полные: показывать итог</button>}
          </div>
          {markErr && <p role="alert" className="ks-muted">{markErr}</p>}

          <h2 className="ks-list-head"><span>Зарплаты</span></h2>
          <ListRow title="Начислено за месяц" sub={['По месяцу работы']} end={<Pill tone="neutral">{gel(data.salary_accrued)}</Pill>} />
          <ListRow title={bal < 0 ? 'Переплачено на конец месяца' : 'К выплате на конец месяца'} sub={['Накопленный остаток: все начисления минус все выплаты']} end={<Pill tone="neutral">{gel(Math.abs(bal))}</Pill>} />

          {data.expenses_by_category.length > 0 && (
            <>
              <h2 className="ks-list-head"><span>Расходы по категориям</span><span>{data.expenses_by_category.length}</span></h2>
              {data.expenses_by_category.map(c => <ListRow key={c.name} title={c.name} end={<Pill tone="neutral">{gel(c.total_sum)}</Pill>} />)}
            </>
          )}
        </>
      ))}
    </main>
  );
}
