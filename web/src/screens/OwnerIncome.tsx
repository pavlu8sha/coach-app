import { useEffect, useRef, useState } from 'react';
import { coachError, fmtDate, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill, Segmented } from '../ui/components';
import { Loading } from './Message';
import { gel, monthIso, monthName } from './MonthPayments';

// Экран владельца клуба (#269, PR-C): подтверждённые поступления за период, только чтение.
// Данные и право доступа даёт сервер (owner_income_summary, owner_income_list; 0242): клуб и пользователь в вызов не передаются.
interface SrcSum { club_id: string; source: string; receipts_count: number; receipts_sum: number; reversals_count: number; reversals_sum: number; total_sum: number }
interface Summary {
  sources: SrcSum[];
  paid_flags_without_money: { match: number; tournament: number; individual: number; extra: number };
  currency_not_stored: boolean;
  branch_unknown: boolean;
  legacy_without_recorded_at: number;
}
interface IncomeRow { source: string; source_id: string; club_id: string; player_name: string | null; kind: string | null; direction: 'receipt' | 'reversal'; amount: number; paid_on: string; method: string | null }
interface Page { total_count: number; rows: IncomeRow[] }

type Preset = 'month' | 'custom';
type Dir = '' | 'receipt' | 'reversal';
const PAGE = 50;
const MAX_DAYS = 400;
const SOURCE_ORDER: [string, string][] = [['subscription', 'Абонементы'], ['camp', 'Сборы'], ['match', 'Взносы за матчи'], ['tournament', 'Взносы за турниры'], ['service', 'Услуги']];
const CAMP_KIND: Record<string, string> = { booking: 'бронь', payment: 'платёж', refund: 'возврат' };
const SERVICE_KIND: Record<string, string> = { equipment: 'Экипировка', individual: 'Индивидуальное', extra: 'Доп. занятие' };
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

export const rowKind = (r: IncomeRow): string => {
  if (r.source === 'subscription') return 'Абонемент';
  if (r.source === 'camp') return `Сбор${r.kind && CAMP_KIND[r.kind] ? ` · ${CAMP_KIND[r.kind]}` : ''}`;
  if (r.source === 'match') return 'Взнос за матч';
  if (r.source === 'tournament') return 'Взнос за турнир';
  if (r.source === 'service') return (r.kind && SERVICE_KIND[r.kind]) || 'Услуга';
  return 'Платёж';
};

const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);

export default function OwnerIncome() {
  const [preset, setPreset] = useNavState<Preset>('oi.preset', 'month');
  const [from, setFrom] = useNavState('oi.from', today().slice(0, 8) + '01');
  const [to, setTo] = useNavState('oi.to', lastDay(today().slice(0, 8) + '01'));
  const [dir, setDir] = useNavState<Dir>('oi.dir', '');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [more, setMore] = useState(false);
  const token = useRef(0); // ответ на прежний период или фильтр не затирает свежий

  const periodOk = Boolean(from) && Boolean(to) && to >= from && days(from, to) <= MAX_DAYS;

  useEffect(() => {
    // любое изменение периода или фильтра сначала отменяет прежние запросы и убирает показанные суммы: на экране не бывает данных чужого периода
    const my = ++token.current;
    setErr(null); setDenied(false); setSummary(null); setPage(null); setMore(false);
    if (!periodOk) return;
    void (async () => {
      try {
        const [s, l] = await Promise.all([
          supabase.rpc('owner_income_summary', { p_from: from, p_to: to }),
          supabase.rpc('owner_income_list', { p_from: from, p_to: to, p_direction: dir || null, p_limit: PAGE, p_offset: 0 }),
        ]);
        if (my !== token.current) return;
        const bad = s.error ?? l.error;
        if (bad) { if (isForbidden(bad)) setDenied(true); else setErr(coachError(bad.message)); return; }
        setSummary(s.data as Summary);
        setPage(l.data as Page);
      } catch {
        if (my === token.current) setErr(coachError('network'));
      }
    })();
  }, [from, to, dir, periodOk]);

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
  const flagsTotal = flags ? flags.match + flags.tournament + flags.individual + flags.extra : 0;

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>Поступления</h1>
      <Segmented label="Период" value={preset} onChange={choose} items={[{ value: 'month', label: 'Месяц' }, { value: 'custom', label: 'Период' }]} />
      {preset === 'month' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">Месяц
            <select value={from.slice(0, 8) + '01'} onChange={e => pickMonth(e.target.value)}>
              {[...new Set([...monthsBack(), from.slice(0, 8) + '01'])].sort().reverse().map(m => <option key={m} value={m}>{monthName(m)}</option>)}
            </select>
          </label>
        </div>
      )}
      {preset === 'custom' && (
        <div className="ks-pair">
          <label className="field">С<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label className="field">По<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <Segmented label="Что показывать" value={dir} onChange={setDir} wrap items={[{ value: '', label: 'Все' }, { value: 'receipt', label: 'Поступления' }, { value: 'reversal', label: 'Отмены и возвраты' }]} />
      </div>

      {to < from && <p role="alert" className="ks-muted">Конец периода раньше начала.</p>}
      {to >= from && !periodOk && <p role="alert" className="ks-muted">Период не длиннее {MAX_DAYS} дней.</p>}
      {denied && <p role="alert" className="ks-muted">Нет доступа к этому разделу.</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {periodOk && !denied && !err && !summary && <Loading />}

      {summary && page && !denied && (
        <>
          <h2 className="ks-list-head"><span>{from === to ? fmtDate(from) : `${fmtDate(from)} — ${fmtDate(to)}`}</span><span>{gel(round2(receipts + reversals))}</span></h2>
          <div className="ks-tiles">
            <div className="ks-tile"><b>Поступления</b>{gel(receipts)}</div>
            <div className="ks-tile"><b>Отмены и возвраты</b>{gel(reversals)}</div>
          </div>
          {clubs > 1 && <p className="ks-muted" style={{ margin: '0 0 8px' }}>Клубов: {clubs}, суммы показаны вместе.</p>}

          <h2 className="ks-list-head"><span>По источникам</span></h2>
          {SOURCE_ORDER.map(([key, label]) => (
            <ListRow key={key} title={label}
              sub={[sum(key, 'reversals_sum') === 0 ? `Поступления ${gel(sum(key, 'receipts_sum'))}` : `Поступления ${gel(sum(key, 'receipts_sum'))} · возвраты ${gel(sum(key, 'reversals_sum'))}`]}
              end={<Pill tone={sum(key, 'total_sum') < 0 ? 'danger' : 'success'}>{gel(sum(key, 'total_sum'))}</Pill>} />
          ))}

          <h2 className="ks-list-head"><span>Что учтено</span></h2>
          <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>Считаются только записи о деньгах: платёж, отмена, возврат.</p>
          {summary.currency_not_stored && <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>Валюта в данных не хранится: суммы показаны в лари, как в остальном приложении.</p>}
          {summary.branch_unknown && <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>Филиал в платежах не хранится: разбивки по филиалам нет.</p>}
          {flagsTotal > 0 && flags && (
            <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>
              Отметок «оплачено» без записи о деньгах за всё время (не по периоду): {flagsTotal} (матчи {flags.match}, турниры {flags.tournament}, индивидуальные {flags.individual}, дополнительные {flags.extra}). В суммы они не входят.
            </p>
          )}
          {summary.legacy_without_recorded_at > 0 && (
            <p className="ks-muted" role="note" style={{ margin: '0 0 4px' }}>Старых записей без времени внесения: {summary.legacy_without_recorded_at}.</p>
          )}

          <h2 className="ks-list-head"><span>Операции</span><span>{page.total_count}</span></h2>
          {page.rows.length === 0 && <EmptyState icon="box" title="За период поступлений нет" />}
          {page.rows.map(r => (
            <ListRow key={`${r.source}:${r.source_id}`} title={r.player_name ?? 'Без имени'}
              sub={[[r.direction === 'reversal' ? 'Отмена' : null, rowKind(r), fmtDate(r.paid_on), r.method].filter(Boolean).join(' · ')]}
              end={<Pill tone={r.direction === 'reversal' ? 'danger' : 'success'}>{gel(r.amount)}</Pill>} />
          ))}
          {page.rows.length < page.total_count && (
            <button type="button" className="ks-btn" disabled={more} onClick={() => void loadMore()}>{more ? 'Загружаю…' : 'Показать ещё'}</button>
          )}
        </>
      )}
    </main>
  );
}
