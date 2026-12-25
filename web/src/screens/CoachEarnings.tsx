import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { fmtShort } from '../lib/coach';
import { formatGroupedClubAmount as money } from '../lib/currency';
import { monthName, nextMonth } from '../lib/monthFormat';
import { monthYearInText } from '../lib/monthYear';
import { salaryKindName } from '../lib/salary';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import './CoachHistory.css';

interface Accrual { kind: string; day: string | null; title: string | null; amount: number }
interface Payment { day: string; method: string; period: string | null; amount: number }
interface Earnings { state: 'off' | 'ready'; day: string; month: string; first: string | null; accrued: number; paid: number; accruals: Accrual[]; payments: Payment[] }

const monthsOf = (d: Earnings) => {
  const last = `${d.day.slice(0, 7)}-01`;
  const out: string[] = [];
  for (let m = `${(d.first ?? d.day).slice(0, 7)}-01`; m <= last; m = nextMonth(m)) out.push(m);
  return [...new Set([...out, d.month])].sort().reverse();
};

/** Заработок самого тренера (0459). Чей он и открыт ли, решает сервер по сессии; экран передает только месяц. */
export default function CoachEarnings({ back }: { back: () => void }) {
  const [month, setMonth] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Earnings | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true; // ответ прежнего месяца не заменяет новый
    setLoading(true);
    setFailed(false);
    void (async () => {
      const r = await Promise.resolve(supabase.rpc('coach_earnings', { p_month: month })).catch(() => null);
      if (!active) return;
      if (!r || r.error || !r.data?.state) setFailed(true);
      else setData(r.data as Earnings);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [month, attempt]);

  const body = () => {
    if (failed) return <Failure embedded title={tr('Не удалось загрузить заработок')} text={tr('Проверьте связь и попробуйте еще раз.')} onRetry={() => setAttempt(n => n + 1)} />;
    if (!data) return <Loading avatar={false} />;
    if (data.state !== 'ready') return <EmptyState icon="box" title={tr('Раздел закрыт')} text={tr('Заработок открывает владелец клуба.')} />;
    return <>
      <select className="ks-select" aria-label={tr('Месяц')} value={month ?? data.month} onChange={e => setMonth(e.target.value)}>
        {monthsOf(data).map(m => <option key={m} value={m}>{monthName(m)}</option>)}
      </select>
      {loading ? <Loading avatar={false} /> : <>
        <div className="coach-history-sum">
          <div className="ks-card"><b>{money(data.accrued)}</b><span>{tr('Начислено за месяц')}</span></div>
          <div className="ks-card"><b>{money(data.paid)}</b><span>{tr('Выплачено в этом месяце')}</span></div>
        </div>
        <p className="muted note">{tr('Начисления появляются после расчета владельца клуба. Если что-то не сходится, напишите ему.')}</p>
        <h2 className="ks-sub">{tr('Начисления')}</h2>
        {data.accruals.length === 0 && <p className="muted">{tr('Начислений за месяц нет.')}</p>}
        {data.accruals.map((a, i) => (
          <ListRow key={i} title={[a.day && fmtShort(a.day), a.title].filter(Boolean).join(' · ') || salaryKindName(a.kind)}
            sub={a.day || a.title ? [salaryKindName(a.kind)] : undefined} end={<b>{money(a.amount)}</b>} />
        ))}
        <h2 className="ks-sub">{tr('Выплаты')}</h2>
        {data.payments.length === 0 && <p className="muted">{tr('Выплат за месяц нет.')}</p>}
        {data.payments.map((p, i) => (
          <ListRow key={i} title={fmtShort(p.day)} sub={[[tr(p.method), p.period ? tr('за {month}', { month: monthYearInText(p.period) }) : tr('аванс')].join(' · ')]} end={<b>{money(p.amount)}</b>} />
        ))}
      </>}
    </>;
  };
  return <main className="page"><BackNav onBack={back} managed /><h1>{tr('Мой заработок')}</h1>{body()}</main>;
}
