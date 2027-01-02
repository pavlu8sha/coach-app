import { useEffect, useRef, useState } from 'react';
import { branchOf } from '../lib/branches';
import { coachError, fmtDate, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill, Segmented } from '../ui/components';
import { Loading } from './Message';
import OwnerSubsGroups from './OwnerSubsGroups';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { monthIso, monthName } from '../lib/monthFormat';
import { payerName } from '../lib/payerName';
import { tr } from '../i18n';
import { monthYearInText } from '../lib/monthYear';

// Экран владельца клуба (#269, PR-C): подтвержденные поступления за период, только чтение.
// Данные и право доступа дает сервер (owner_income_summary, owner_income_list; 0242): клуб и пользователь в вызов не передаются.
interface SrcSum { club_id: string; source: string; receipts_count: number; receipts_sum: number; reversals_count: number; reversals_sum: number; total_sum: number }
interface Summary {
  sources: SrcSum[];
  paid_flags_without_money: { match: number; tournament: number; individual: number; extra: number; visit?: number; own_visit?: number };
  // #1025: исторические отметки «оплачено» без денежной операции, сумма информационная (не деньги); у старого сервера ключа нет
  paid_flags_info?: Record<'match' | 'tournament' | 'individual' | 'extra' | 'visit' | 'own_visit' | 'total', { count: number; sum: number }>;
  currency_not_stored: boolean;
  branch_unknown: boolean;
  legacy_without_recorded_at: number;
}
interface IncomeRow { source: string; source_id: string; club_id: string; player_id?: string | null; player_name: string | null; kind: string | null; direction: 'receipt' | 'reversal'; amount: number; paid_on: string; method: string | null }
interface Page { total_count: number; rows: IncomeRow[] }

interface Slice { receipts_count: number; receipts_sum: number; reversals_count: number; reversals_sum: number; total_sum: number }
interface Breakdown {
  by_location: (Slice & { club_id: string; location: string | null })[];
  by_group: (Slice & { club_id: string; group_id: string | null; group_name: string | null })[];
  by_method: (Slice & { method: string })[];
  by_week: (Slice & { week_start: string })[];
  current: { receipts_sum: number; reversals_sum: number; total_sum: number };
  previous: { from: string; to: string; receipts_sum: number; reversals_sum: number; total_sum: number } | null;
}

type Preset = 'month' | 'custom';
type Dir = '' | 'receipt' | 'reversal';
const PAGE = 50;
const MAX_DAYS = 400;
const SOURCE_ORDER: [string, string][] = [['subscription', tr('Абонементы')], ['camp', tr('Сборы')], ['match', tr('Взносы за матчи')], ['tournament', tr('Взносы за турниры')], ['service', tr('Услуги')]];
const CAMP_KIND: Record<string, string> = { booking: tr('бронь'), payment: tr('платеж'), refund: tr('возврат') };
const SERVICE_KIND: Record<string, string> = { equipment: tr('Экипировка'), individual: tr('Индивидуальное'), extra: tr('Доп. занятие'), visit: tr('Доп. посещение'), own_visit: tr('Оплата за визит'), event: tr('Мероприятие'), remote: tr('Дистанционный тренер') };
const round2 = (n: number) => Math.round(n * 100) / 100;

export const lastDay = (monthStart: string) => {
  const [y, m] = monthStart.split('-').map(Number);
  return `${monthStart.slice(0, 8)}${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};
const monthsBack = () => {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; i < 13; i++) out.push(monthIso(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return out;
};
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

/** Период для сравнения: у месяца предыдущий календарный месяц, у произвольного периода равный по длине, идущий сразу перед ним. */
export function previousPeriod(preset: 'month' | 'custom', from: string, to: string): { from: string; to: string } {
  if (preset === 'month') {
    const prevTo = addDays(from.slice(0, 8) + '01', -1);
    return { from: prevTo.slice(0, 8) + '01', to: prevTo };
  }
  const len = days(from, to) + 1;
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(len - 1)), to: prevTo };
}

interface Merged { key: string; label: string; slice: Slice; unknown?: boolean }
const sumSlice = (a: Slice, b: Slice): Slice => ({
  receipts_count: a.receipts_count + b.receipts_count, receipts_sum: round2(a.receipts_sum + b.receipts_sum),
  reversals_count: a.reversals_count + b.reversals_count, reversals_sum: round2(a.reversals_sum + b.reversals_sum), total_sum: round2(a.total_sum + b.total_sum),
});
const ZERO: Slice = { receipts_count: 0, receipts_sum: 0, reversals_count: 0, reversals_sum: 0, total_sum: 0 };
/** Складывает числа сервера по общему названию (несколько клубов, разные написания одного филиала); порядок по сумме. */
function merge<T extends Slice>(rows: T[], keyOf: (r: T) => { key: string; label: string; unknown?: boolean }): Merged[] {
  const m = new Map<string, Merged>();
  for (const r of rows) {
    const k = keyOf(r);
    const cur = m.get(k.key);
    m.set(k.key, cur ? { ...cur, slice: sumSlice(cur.slice, r) } : { ...k, slice: sumSlice(ZERO, r) });
  }
  return [...m.values()].sort((a, b) => b.slice.total_sum - a.slice.total_sum || a.label.localeCompare(b.label));
}
const NO_BRANCH = tr('Филиал не определен');
const NO_GROUP = tr('Без группы');

const pct = (part: number, base: number) => (base > 0 ? `${Math.round((part / base) * 100)}%` : null);
const slSub = (x: Slice, base: number) => [
  x.reversals_sum === 0 ? tr('Поступления {x}', { x: gel(x.receipts_sum) }) : tr('Поступления {x} · возвраты {x2}', { x: gel(x.receipts_sum), x2: gel(x.reversals_sum) }),
  tr('записей {reversals_count}', { reversals_count: x.receipts_count + x.reversals_count }),
  pct(x.total_sum, base) ? tr('{x} от итога', { x: pct(x.total_sum, base) }) : null,
].filter(Boolean).join(' · ');
const weekLabel = (iso: string) => tr('Неделя с {x}', { x: fmtDate(iso) });

export const rowKind = (r: IncomeRow): string => {
  if (r.source === 'subscription') return tr('Абонемент');
  if (r.source === 'camp') return `${tr('Сбор')}${r.kind && CAMP_KIND[r.kind] ? ` · ${CAMP_KIND[r.kind]}` : ''}`;
  if (r.source === 'match') return tr('Взнос за матч');
  if (r.source === 'tournament') return tr('Взнос за турнир');
  if (r.source === 'service') return (r.kind && SERVICE_KIND[r.kind]) || tr('Услуга');
  return tr('Платеж');
};

function Breakdowns({ bd, branchNote }: { bd: Breakdown; branchNote: boolean }) {
  const base = bd.current.total_sum;
  const loc = merge(bd.by_location, r => {
    const b = r.location ? (branchOf(r.location) ?? r.location) : null;
    return b ? { key: `l:${b}`, label: b } : { key: 'l:none', label: NO_BRANCH, unknown: true };
  });
  const noBranchAtAll = loc.length > 0 && loc.every(x => x.unknown);
  const grp = merge(bd.by_group, r => (r.group_id ? { key: `g:${r.group_id}`, label: r.group_name ?? tr('Группа') } : { key: 'g:none', label: NO_GROUP, unknown: true }));
  const mth = merge(bd.by_method, r => ({ key: `m:${r.method}`, label: r.method ? tr(r.method) : r.method }));
  const prev = bd.previous;
  const diff = prev ? round2(bd.current.total_sum - prev.total_sum) : 0;
  const diffPct = prev && prev.total_sum > 0 ? `${diff >= 0 ? '+' : ''}${Math.round((diff / prev.total_sum) * 100)}%` : null;
  const rows = (items: Merged[]) => items.map(x => (
    <ListRow key={x.key} title={x.label} sub={[slSub(x.slice, base)]} end={<Pill tone={x.slice.total_sum < 0 ? 'danger' : 'success'}>{gel(x.slice.total_sum)}</Pill>} />
  ));
  return (
    <>
      {prev && (
        <>
          <h2 className="ks-list-head"><span>{tr('Прошлый период')}</span><span>{`${fmtDate(prev.from)} — ${fmtDate(prev.to)}`}</span></h2>
          <div className="ks-tiles">
            <div className="ks-tile"><b>{tr('Сейчас')}</b>{gel(bd.current.total_sum)}</div>
            <div className="ks-tile"><b>{tr('Было')}</b>{gel(prev.total_sum)}</div>
          </div>
          <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>
            {tr('Разница: {x}', { x: `${diff > 0 ? '+' : ''}${gel(diff)}` })}{diffPct ? ` (${diffPct})` : tr(' (процент: нет данных)')}. {tr('Прошлый период: поступления {a}, возвраты {b}.', { a: gel(prev.receipts_sum), b: gel(prev.reversals_sum) })}
          </p>
        </>
      )}
      <h2 className="ks-list-head"><span>{tr('Филиалы')}</span></h2>
      {noBranchAtAll && <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('Филиалов в данных нет: все записи без филиала.')}</p>}
      {rows(loc)}
      {loc.some(x => x.unknown) && !noBranchAtAll && (
        <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('«{NO_BRANCH}»: оплаты абонемента за текущий или прошлый месяц без сохраненной группы абонемента, старые записи на матчи, турниры, мероприятия и индивидуальные занятия (до сохранения филиала), а также записи ребенка без группы. К филиалу их никто не приписывает.', { NO_BRANCH })}</p>
      )}
      {branchNote && <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('Здесь абонемент относится к филиалу группы абонемента того месяца, за который платят. При оплате вперед, пока абонемента нет, берется текущая группа игрока. В кассовом отчете используется филиал на момент приема платежа.')}</p>}
      <h2 className="ks-list-head"><span>{tr('Группы')}</span></h2>
      {rows(grp)}
      <h2 className="ks-list-head"><span>{tr('Способ оплаты')}</span></h2>
      {rows(mth)}
      <h2 className="ks-list-head"><span>{tr('Недели')}</span></h2>
      {bd.by_week.map(w => (
        <ListRow key={w.week_start} title={weekLabel(w.week_start)} sub={[slSub(w, base)]} end={<Pill tone={w.total_sum < 0 ? 'danger' : 'success'}>{gel(w.total_sum)}</Pill>} />
      ))}
    </>
  );
}

interface SubsInfo { month: string; count: number; due_sum: number; paid_sum: number; paid_count: number; partial_count: number; unpaid_count: number; closed_count: number; other_paid_sum: number; paid_in_month_for_other_sum: number; paid_for_month_outside_sum: number }

interface OtherInc { id: string; received_on: string; amount: number; source: string; target_name: string | null }

// Прочие поступления, внесенные владельцем вручную (спонсоры и т.п.): отдельно, в суммы родителей ниже не входят (#269, шаг 4б).
function OtherIncomeBlock({ from, to }: { from: string; to: string }) {
  const [data, setData] = useState<{ total_sum: number; items: OtherInc[] } | null>(null);
  const token = useRef(0);
  useEffect(() => {
    const my = ++token.current;
    setData(null);
    void (async () => {
      try {
        const r = await supabase.rpc('owner_other_income_list', { p_from: from, p_to: to, p_include_voided: false });
        if (my === token.current && !r.error) setData(r.data as { total_sum: number; items: OtherInc[] });
      } catch { /* блок необязательный: при сбое поступления родителей показываются как обычно */ }
    })();
  }, [from, to]);
  if (!data || data.items.length === 0) return null;
  return (
    <>
      <h2 className="ks-list-head"><span>{tr('Прочие поступления')}</span><span>{gel(round2(Number(data.total_sum)))}</span></h2>
      <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('Внесены вручную (спонсоры и т.п.), в суммы платежей родителей ниже не входят. Журнал: «Еще → Прочие поступления».')}</p>
      {data.items.map(i => <ListRow key={i.id} title={i.source} sub={[[fmtDate(i.received_on), i.target_name].filter(Boolean).join(' · ')]} end={<Pill tone="neutral">{gel(Number(i.amount))}</Pill>} />)}
    </>
  );
}

// Абонементы по месяцу абонемента (а не по дате платежа): родители платят за следующий месяц с 22 числа. Сбой блока не прячет остальной экран.
function SubsBlock({ month }: { month: string }) {
  const [info, setInfo] = useState<SubsInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const token = useRef(0);
  useEffect(() => {
    const my = ++token.current; // ответ на прежний месяц не затирает свежий
    setInfo(null); setFailed(false);
    void (async () => {
      try {
        const r = await supabase.rpc('owner_income_subscriptions', { p_month: month });
        if (my !== token.current) return;
        if (r.error) setFailed(true); else setInfo(r.data as SubsInfo);
      } catch {
        if (my === token.current) setFailed(true);
      }
    })();
  }, [month]);
  if (failed) return <p className="ks-muted" role="note">{tr('Абонементы за месяц сейчас недоступны, остальные данные показаны.')}</p>;
  if (!info) return <Loading />;
  return (
    <>
      <section className="ks-card ks-income-basis" aria-labelledby="oi-subscription-basis">
        <h2 id="oi-subscription-basis">{tr('За месяц абонемента')}</h2>
        <p>{tr('Абонементы за {x}', { x: monthYearInText(month) })} · {info.count}</p>
        <div className="ks-tiles">
          <div className="ks-tile"><b>{tr('Начислено')}</b>{gel(Number(info.due_sum))}</div>
          <div className="ks-tile"><b>{tr('Оплачено')}</b>{gel(Number(info.paid_sum))}</div>
        </div>
      </section>
      <ListRow title={tr('Оплачено полностью')} end={<Pill tone="success">{info.paid_count}</Pill>} />
      <ListRow title={tr('Оплачено частично')} end={<Pill tone="neutral">{info.partial_count}</Pill>} />
      <ListRow title={tr('Не оплачено')} end={<Pill tone={info.unpaid_count > 0 ? 'danger' : 'neutral'}>{info.unpaid_count}</Pill>} />
      {info.closed_count > 0 && <ListRow title={tr('Закрыто вручную (скидка, списание или оплата вне приложения)')} end={<Pill tone="neutral">{info.closed_count}</Pill>} />}
      <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>
        {tr('Платеж считается за тот месяц, за который его внесли (родители платят за следующий месяц с 22 числа). Внесено в этом месяце за другие месяцы: {x}; за этот месяц внесено в другие месяцы: {x2}.{x3}', { x: gel(Number(info.paid_in_month_for_other_sum)), x2: gel(Number(info.paid_for_month_outside_sum)), x3: Number(info.other_paid_sum) !== 0 ? tr(' Игроки без абонемента этого месяца: {x}.', { x: gel(Number(info.other_paid_sum)) }) : '' })}
      </p>
      {info.count + info.closed_count > 0 && <OwnerSubsGroups key={month} month={month} />}
    </>
  );
}

interface SvcKind { count: number; due_sum: number; paid_sum: number; paid_count: number; partial_count: number; unpaid_count: number }
interface SvcInfo { month: string; individual: SvcKind; extra: SvcKind; paid_in_month_for_other_sum: number; paid_for_month_outside_sum: number }

// Индивидуальные и дополнительные занятия по месяцу занятия (а не по дате платежа). Сбой блока не прячет остальной экран; без занятий в месяце блока нет.
function ServicesBlock({ month }: { month: string }) {
  const [info, setInfo] = useState<SvcInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const token = useRef(0);
  useEffect(() => {
    const my = ++token.current; // ответ на прежний месяц не затирает свежий
    setInfo(null); setFailed(false);
    void (async () => {
      try {
        const r = await supabase.rpc('owner_income_services', { p_month: month });
        if (my !== token.current) return;
        if (r.error) setFailed(true); else setInfo(r.data as SvcInfo);
      } catch {
        if (my === token.current) setFailed(true);
      }
    })();
  }, [month]);
  if (failed) return <p className="ks-muted" role="note">{tr('Занятия за месяц сейчас недоступны, остальные данные показаны.')}</p>;
  if (!info) return <Loading />;
  const kinds: Array<[string, SvcKind]> = [[tr('Индивидуальные'), info.individual], [tr('Дополнительные'), info.extra]];
  if (info.individual.count + info.extra.count === 0) return null;
  return (
    <>
      <h2 className="ks-list-head"><span>{tr('Занятия за {x}', { x: monthYearInText(month) })}</span><span>{`${info.individual.count + info.extra.count}`}</span></h2>
      {kinds.filter(([, k]) => k.count > 0).map(([name, k]) => (
        <div key={name}>
          <h2 className="ks-list-head"><span>{name}</span><span>{`${k.count}`}</span></h2>
          <div className="ks-tiles">
            <div className="ks-tile"><b>{tr('Начислено')}</b>{gel(Number(k.due_sum))}</div>
            <div className="ks-tile"><b>{tr('Оплачено')}</b>{gel(Number(k.paid_sum))}</div>
          </div>
          <ListRow title={tr('Оплачено полностью')} end={<Pill tone="success">{k.paid_count}</Pill>} />
          <ListRow title={tr('Оплачено частично')} end={<Pill tone="neutral">{k.partial_count}</Pill>} />
          <ListRow title={tr('Не оплачено')} end={<Pill tone={k.unpaid_count > 0 ? 'danger' : 'neutral'}>{k.unpaid_count}</Pill>} />
        </div>
      ))}
      <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>
        {tr('Занятие считается за месяц, в котором оно проведено, независимо от даты платежа. Внесено в этом месяце за занятия других месяцев: {x}; за занятия этого месяца внесено в другие месяцы: {x2}.', { x: gel(Number(info.paid_in_month_for_other_sum)), x2: gel(Number(info.paid_for_month_outside_sum)) })}
      </p>
    </>
  );
}

const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);

export default function OwnerIncome() {
  const [preset, setPreset] = useNavState<Preset>('oi.preset', 'month');
  const [from, setFrom] = useNavState('oi.from', today().slice(0, 8) + '01');
  const [to, setTo] = useNavState('oi.to', lastDay(today().slice(0, 8) + '01'));
  const [dir, setDir] = useNavState<Dir>('oi.dir', '');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [bd, setBd] = useState<Breakdown | null>(null);
  const [bdFailed, setBdFailed] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [more, setMore] = useState(false);
  const token = useRef(0); // ответ на прежний период или фильтр не затирает свежий

  const periodOk = Boolean(from) && Boolean(to) && to >= from && days(from, to) <= MAX_DAYS;

  useEffect(() => {
    // любое изменение периода или фильтра сначала отменяет прежние запросы и убирает показанные суммы: на экране не бывает данных чужого периода
    const my = ++token.current;
    setErr(null); setDenied(false); setSummary(null); setPage(null); setBd(null); setBdFailed(false); setMore(false);
    if (!periodOk) return;
    void (async () => {
      try {
        const prev = previousPeriod(preset, from, to);
        const [s, l, b] = await Promise.all([
          preset === 'month'
            ? supabase.rpc('owner_income_month_summary', { p_month: from })
            : supabase.rpc('owner_income_summary', { p_from: from, p_to: to }),
          supabase.rpc('owner_income_list', { p_from: from, p_to: to, p_direction: dir || null, p_limit: PAGE, p_offset: 0 }),
          // сбой разрезов (в том числе сетевой отказ) не должен прятать уже полученные сводку и операции
          Promise.resolve(supabase.rpc('owner_income_breakdown', { p_from: from, p_to: to, p_prev_from: prev.from, p_prev_to: prev.to })).catch(() => ({ data: null, error: { message: 'network' } })),
        ]);
        if (my !== token.current) return;
        const bad = s.error ?? l.error;
        if (bad) { if (isForbidden(bad)) setDenied(true); else setErr(coachError(bad.message)); return; }
        setSummary(s.data as Summary);
        setPage(l.data as Page);
        if (b.error) setBdFailed(true); else setBd((b.data as Breakdown | null) ?? null);
      } catch {
        if (my === token.current) setErr(coachError('network'));
      }
    })();
  }, [from, to, dir, preset, periodOk]);

  const loadMore = async () => {
    if (!page) return;
    const my = token.current;
    setMore(true);
    try {
      const l = await supabase.rpc('owner_income_list', { p_from: from, p_to: to, p_direction: dir || null, p_limit: PAGE, p_offset: page.rows.length });
      if (my !== token.current) return;
      if (l.error) return setErr(coachError(l.error.message));
      const next = l.data as Page;
      setPage({ total_count: next.total_count, rows: [...page.rows, ...next.rows] });
    } catch {
      if (my === token.current) setErr(coachError('network'));
    } finally {
      if (my === token.current) setMore(false);
    }
  };

  const pickMonth = (m: string) => { setFrom(m); setTo(lastDay(m)); };
  const choose = (p: Preset) => {
    setPreset(p);
    if (p === 'month') pickMonth(from.slice(0, 8) + '01');
  };

  const bySource = (key: string) => (summary?.sources ?? []).filter(x => x.source === key);
  const sum = (key: string, f: 'receipts_sum' | 'reversals_sum' | 'total_sum') => round2(bySource(key).reduce((a, x) => a + Number(x[f]), 0));
  const receipts = round2((summary?.sources ?? []).reduce((a, x) => a + Number(x.receipts_sum), 0));
  const reversals = round2((summary?.sources ?? []).reduce((a, x) => a + Number(x.reversals_sum), 0));
  const clubs = new Set((summary?.sources ?? []).map(x => x.club_id)).size;
  const flags = summary?.paid_flags_without_money;
  const info = summary?.paid_flags_info;
  const flagsTotal = info ? Number(info.total.count) : flags ? flags.match + flags.tournament + flags.individual + flags.extra + (flags.visit ?? 0) + (flags.own_visit ?? 0) : 0;
  const flagKinds: { key: 'match' | 'tournament' | 'individual' | 'extra' | 'visit' | 'own_visit'; label: string }[] = [
    { key: 'match', label: tr('Матчи') }, { key: 'tournament', label: tr('Турниры') }, { key: 'individual', label: tr('Индивидуальные') },
    { key: 'extra', label: tr('Дополнительные') }, { key: 'visit', label: tr('Доп. посещения') }, { key: 'own_visit', label: tr('Оплата за визит') },
  ];

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Поступления')}</h1>
      <Segmented mode="filter" label={tr('Период')} value={preset} onChange={choose} items={[{ value: 'month', label: tr('Месяц') }, { value: 'custom', label: tr('Период') }]} />
      {preset === 'month' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Месяц')}
            <select value={from.slice(0, 8) + '01'} onChange={e => pickMonth(e.target.value)}>
              {[...new Set([...monthsBack(), from.slice(0, 8) + '01'])].sort().reverse().map(m => <option key={m} value={m}>{monthName(m)}</option>)}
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
      <div style={{ marginTop: 8 }}>
        <Segmented mode="filter" label={tr('Что показывать')} value={dir} onChange={setDir} wrap items={[{ value: '', label: tr('Все') }, { value: 'receipt', label: tr('Поступления') }, { value: 'reversal', label: tr('Отмены и возвраты') }]} />
      </div>

      {to < from && <p role="alert" className="ks-muted">{tr('Конец периода раньше начала.')}</p>}
      {to >= from && !periodOk && <p role="alert" className="ks-muted">{tr('Период не длиннее {MAX_DAYS} дней.', { MAX_DAYS })}</p>}
      {denied && <p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {periodOk && !denied && !err && !summary && <Loading />}

      {preset === 'month' && !denied && <SubsBlock month={from.slice(0, 8) + '01'} />}
      {preset === 'month' && !denied && <ServicesBlock month={from.slice(0, 8) + '01'} />}
      {periodOk && !denied && !err && <OtherIncomeBlock from={from} to={to} />}

      {summary && page && !denied && (
        <>
          {preset === 'month' && <p className="ks-muted" role="note">{tr('В сводке абонементы относятся к месяцу абонемента. Остальные поступления, разрезы и операции показаны по дате платежа.')}</p>}
          <h2 className="ks-list-head"><span>{from === to ? fmtDate(from) : `${fmtDate(from)} — ${fmtDate(to)}`}</span><span>{gel(round2(receipts + reversals))}</span></h2>
          <div className="ks-tiles">
            <div className="ks-tile"><b>{tr('Поступления')}</b>{gel(receipts)}</div>
            <div className="ks-tile"><b>{tr('Отмены и возвраты')}</b>{gel(reversals)}</div>
          </div>
          {clubs > 1 && <p className="ks-muted" style={{ margin: '0 0 8px' }}>{tr('Клубов: {clubs}, суммы показаны вместе.', { clubs })}</p>}

          <h2 className="ks-list-head"><span>{tr('По источникам')}</span></h2>
          {SOURCE_ORDER.map(([key, label]) => (
            <ListRow key={key} title={label}
              sub={[sum(key, 'reversals_sum') === 0 ? tr('Поступления {x}', { x: gel(sum(key, 'receipts_sum')) }) : tr('Поступления {x} · возвраты {x2}', { x: gel(sum(key, 'receipts_sum')), x2: gel(sum(key, 'reversals_sum')) })]}
              end={<Pill tone={sum(key, 'total_sum') < 0 ? 'danger' : 'success'}>{gel(sum(key, 'total_sum'))}</Pill>} />
          ))}

          <h2 className="ks-list-head"><span>{tr('Что учтено')}</span></h2>
          <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('Считаются только записи о деньгах: платеж, отмена, возврат.')}</p>
          {summary.currency_not_stored && <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('Валюта в данных не хранится: суммы показаны в лари, как в остальном приложении.')}</p>}
          {summary.branch_unknown && !bd && <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('В сводке разбивки по филиалам нет.')}</p>}
          {flagsTotal > 0 && flags && (
            <>
              <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>
                {tr('Исторические отметки «оплачено» без записи о деньгах за все время (не по периоду): {n}', { n: flagsTotal })}{info ? tr(' на {x}', { x: gel(Number(info.total.sum)) }) : ''}.
                {' '}{tr('Это не подтвержденные поступления, в суммы и графики не входят.')}
              </p>
              <ul aria-label={tr('Исторические отметки по видам')} className="ks-muted" style={{ margin: '0 0 4px', paddingLeft: 20 }}>
                {flagKinds.map(k => {
                  const n = info ? Number(info[k.key].count) : Number(flags[k.key] ?? 0);
                  return <li key={k.key}>{k.label}: {n}{info ? ` (${gel(Number(info[k.key].sum))})` : ''}</li>;
                })}
              </ul>
            </>
          )}
          {summary.legacy_without_recorded_at > 0 && (
            <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>{tr('Старых записей без времени внесения: {legacy_without_recorded_at}.', { legacy_without_recorded_at: summary.legacy_without_recorded_at })}</p>
          )}

          <section className="ks-card ks-income-basis" aria-labelledby="oi-payment-basis">
            <h2 id="oi-payment-basis">{tr('По дате оплаты')}</h2>
            <p>{tr('В разрезах и операциях учитывается дата платежа, а не месяц абонемента.')}</p>
          </section>
          {bd && <Breakdowns bd={bd} branchNote={summary.branch_unknown} />}
          {bdFailed && !bd && <p className="ks-muted" role="note" style={{ margin: '8px 0 4px' }}>{tr('Разрезы сейчас недоступны, сводка и операции выше не затронуты.')}</p>}

          <h2 className="ks-list-head"><span>{tr('Операции')}</span><span>{page.total_count}</span></h2>
          {page.rows.length === 0 && <EmptyState icon="box" title={tr('За период поступлений нет')} />}
          {page.rows.map(r => (
            <ListRow key={`${r.source}:${r.source_id}`} title={payerName({ player_name: r.player_name, guest: r.source === 'camp' && !r.player_id }, tr('Без имени'))}
              sub={[[r.direction === 'reversal' ? tr('Отмена') : null, rowKind(r), fmtDate(r.paid_on), r.method && tr(r.method)].filter(Boolean).join(' · ')]}
              end={<Pill tone={r.direction === 'reversal' ? 'danger' : 'success'}>{gel(r.amount)}</Pill>} />
          ))}
          {page.rows.length < page.total_count && (
            <button type="button" className="ks-btn" disabled={more} onClick={() => void loadMore()}>{more ? tr('Загружаю…') : tr('Показать еще')}</button>
          )}
        </>
      )}
    </main>
  );
}
