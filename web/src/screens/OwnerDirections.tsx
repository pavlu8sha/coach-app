import { useEffect, useRef, useState } from 'react';
import { canonicalLocation } from '../lib/branches';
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

// Экран владельца клуба (#269, шаг 5): «Результат по направлениям». Условия: docs/acceptance/owner-finance-269-directions-2026-12-11.md.
// Все считает сервер одним вызовом owner_direction_report (0272): клуб и пользователь в вызов не передаются; при сбое только ошибка, без частичных сумм.
// Деньги по дате платежа. Прямой результат только у мероприятий и сборов (к ним привязываются расходы); общие расходы не распределяются.
interface Dir { source: string; kind: string | null; received: number; direct_expense: number | null }
interface Item { kind: 'event' | 'camp'; id: string; name: string; received: number; other_income?: number; direct_expense: number; result: number }
interface Report {
  received_total: number; other_income_total?: number; other_income_unlinked?: number; expenses_total: number; expenses_direct: number; expenses_general: number;
  directions: Dir[]; items: Item[];
  branches: { location: string | null; received: number }[];
  expenses_by_location: { location: string | null; total: number }[];
}

const SERVICE: Record<string, string> = { equipment: tr('Экипировка'), individual: tr('Индивидуальные занятия'), extra: tr('Доп. занятия'), visit: tr('Доп. посещения'), own_visit: tr('Оплата за визит'), event: tr('Мероприятия'), remote: tr('Дистанционный тренер') };
const SOURCE: Record<string, string> = { subscription: tr('Абонементы'), camp: tr('Сборы'), match: tr('Взносы за матчи'), tournament: tr('Взносы за турниры') };
const dirLabel = (d: Dir) => (d.source === 'service' ? SERVICE[d.kind ?? ''] ?? tr('Услуги') : SOURCE[d.source] ?? tr('Прочее'));
const ERR: [string, string][] = [
  ['bad period', tr('Период указан неверно.')],
  ['ambiguous club', tr('У владельца несколько клубов: раздел пока не поддерживает такой случай.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
const dirErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const monthsBack = () => {
  const out: string[] = [];
  const [y, m] = tbilisiToday().split('-').map(Number);
  for (let i = 0; i < 13; i++) out.push(monthIso(new Date(y, m - 1 - i, 1)));
  return out;
};
/** Складывает суммы сервера по каноническому названию филиала (разные написания одного филиала); без названия отдельной строкой. */
const byBranch = <T extends { location: string | null }>(rows: T[], val: (r: T) => number, none: string) => {
  const m = new Map<string, number>();
  for (const r of rows) { const k = r.location ? canonicalLocation(r.location) : none; m.set(k, Math.round(((m.get(k) ?? 0) + val(r)) * 100) / 100); }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'));
};

export default function OwnerDirections() {
  const [preset, setPreset] = useNavState<'month' | 'custom'>('od.preset', 'month');
  const [from, setFrom] = useNavState('od.from', tbilisiToday().slice(0, 8) + '01');
  const [to, setTo] = useNavState('od.to', lastDay(tbilisiToday().slice(0, 8) + '01'));
  const [data, setData] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const token = useRef(0);
  const periodOk = Boolean(from) && Boolean(to) && to >= from && days(from, to) <= MAX_DAYS;
  const pickMonth = (m: string) => { setFrom(m); setTo(lastDay(m)); };
  const choose = (p: 'month' | 'custom') => { setPreset(p); if (p === 'month') pickMonth(from.slice(0, 8) + '01'); };

  useEffect(() => {
    const my = ++token.current;
    setErr(null); setDenied(false); setData(null);
    if (!periodOk) return;
    void (async () => {
      try {
        const r = await supabase.rpc('owner_direction_report', { p_from: from, p_to: to });
        if (my !== token.current) return;
        if (r.error) { if (isForbidden(r.error)) setDenied(true); else setErr(dirErr(r.error.message)); return; }
        setData(r.data as Report);
      } catch { if (my === token.current) setErr(dirErr('network')); }
    })();
  }, [from, to, periodOk]);

  const months = [...new Set([...monthsBack(), from.slice(0, 8) + '01'])].sort().reverse();
  const empty = data && data.directions.length === 0 && data.items.length === 0 && Number(data.expenses_total) === 0 && Number(data.other_income_total ?? 0) === 0;
  const branchIn = data ? byBranch(data.branches, r => Number(r.received), tr('Филиал не определен')) : [];
  const branchOut = data ? byBranch(data.expenses_by_location, r => Number(r.total), tr('Расходы без филиала')) : [];

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Результат по направлениям')}</h1>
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
          <p className="ks-muted" role="note" style={{ margin: '8px 0' }}>{tr('Деньги за период: платежи по дате платежа, расходы по дате расхода. Начисленный доход здесь не показывается.')}</p>
          <h2 className="ks-list-head"><span>{tr('Направления')}</span></h2>
          {data.directions.map(d => {
            const direct = d.direct_expense;
            const res = direct === null ? null : Math.round((Number(d.received) - Number(direct)) * 100) / 100;
            return (
              <ListRow key={`${d.source}:${d.kind ?? ''}`} title={dirLabel(d)}
                sub={[direct === null ? tr('Получено. Прямых расходов у направления нет') : tr('Получено {x} · прямые расходы {x2}', { x: gel(d.received), x2: gel(direct) }), res === null ? null : tr('Прямой результат')]}
                end={<Pill tone={res !== null && res < 0 ? 'danger' : 'neutral'}>{gel(res ?? d.received)}</Pill>} />
            );
          })}
          {Number(data.other_income_total ?? 0) !== 0 && <ListRow title={tr('Прочие поступления')} sub={[tr('Внесены вручную, из них без привязки к мероприятию или сбору {x}', { x: gel(data.other_income_unlinked ?? 0) })]} end={<Pill tone="neutral">{gel(data.other_income_total ?? 0)}</Pill>} />}
          <ListRow title={tr('Общие расходы клуба (не распределяются)')} sub={[tr('Не входят в прямой результат')]} end={<Pill tone="neutral">{gel(data.expenses_general)}</Pill>} />

          {data.items.length > 0 && (
            <>
              <h2 className="ks-list-head"><span>{tr('Мероприятия и сборы')}</span><span>{data.items.length}</span></h2>
              {data.items.map(i => (
                <ListRow key={`${i.kind}:${i.id}`} title={i.name} sub={[tr('{kind} · получено {x}{x2} · прямые расходы {x3}', { kind: i.kind === 'camp' ? tr('Сбор') : tr('Мероприятие'), x: gel(i.received), x2: Number(i.other_income ?? 0) !== 0 ? tr(' · прочие {x}', { x: gel(i.other_income ?? 0) }) : '', x3: gel(i.direct_expense) })]}
                  end={<Pill tone={Number(i.result) < 0 ? 'danger' : 'neutral'}>{gel(i.result)}</Pill>} />
              ))}
            </>
          )}

          <h2 className="ks-list-head"><span>{tr('Филиалы: получено')}</span></h2>
          {branchIn.map(([n, v]) => <ListRow key={n} title={n} end={<Pill tone="neutral">{gel(v)}</Pill>} />)}
          {branchIn.some(([n]) => n === tr('Филиал не определен')) && <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('Филиала нет у старых записей на матчи, турниры, мероприятия и индивидуальные занятия и у записей ребенка без группы.')}</p>}
          <h2 className="ks-list-head"><span>{tr('Филиалы: расходы клуба')}</span></h2>
          {branchOut.map(([n, v]) => <ListRow key={n} title={n} end={<Pill tone="neutral">{gel(v)}</Pill>} />)}
          <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Прибыль филиала не считаем: часть платежей филиала не имеет.')}</p>
        </>
      ))}
    </main>
  );
}
