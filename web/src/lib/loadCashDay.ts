import { tr } from '../i18n';
import { buildCashDay, type CashDay, type CashDayData } from './cashDay';
import { supabase } from './supabase';

type Page = { data: unknown; error: unknown; count?: number | null };
type Complete<T> = { rows: T[]; complete: boolean };
const PAGE = 500;
const CHUNK = 100; // bounded PostgREST URL for .in(UUIDs)
const rowId = (r: unknown): string | null => {
  const id = (r as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id.length > 0 ? id : null;
};
const moneyRow = (r: unknown): boolean => {
  const a = (r as { amount?: unknown } | null)?.amount;
  return (typeof a === 'number' || typeof a === 'string') && String(a).trim() !== '' && Number.isFinite(Number(a));
};
const chunks = <T,>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

/** Stable ordered pages with exact counts, even if the server caps the requested page size.
 * An inconsistent/truncated/failed read never becomes a complete monetary result.
 * The underlying ledger remains the authority; this is not a multi-query DB snapshot.
 */
export async function readCashDayPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<Page>,
  key: (r: T) => string | null,
  valid: (r: T) => boolean = () => true,
  current: () => boolean = () => true,
): Promise<Complete<T>> {
  const rows: T[] = [];
  let expected: number | null = null;
  let last: string | null = null;
  const partial = () => ({ rows, complete: false });
  try {
    for (;;) {
      if (!current()) throw new Error('Cash day request superseded');
      const r = await fetchPage(rows.length, rows.length + PAGE - 1);
      if (!current()) throw new Error('Cash day request superseded');
      if (r.error || !Array.isArray(r.data) || typeof r.count !== 'number' || !Number.isSafeInteger(r.count) || r.count < 0) return partial();
      if (expected !== null && r.count !== expected) return partial();
      expected = r.count;
      const page = r.data as T[];
      if (page.length > PAGE || rows.length + page.length > expected) return partial();
      // Commit a page only after validating all of it. Unique, ascending keys also reject repeated pages.
      let next: string | null = last;
      for (const row of page) {
        const k = key(row);
        if (k === null || (next !== null && k <= next) || !valid(row)) return partial();
        next = k;
      }
      rows.push(...page);
      last = next;
      if (rows.length === expected) return { rows, complete: true };
      if (page.length === 0) return partial();
    }
  } catch (e) {
    if (!current()) throw e;
    return partial();
  }
}

export async function loadCashDay(day: string, current: () => boolean = () => true): Promise<CashDay> {
  const failed: string[] = [];
  const fail = (label: string) => { if (!failed.includes(label)) failed.push(label); };
  const check = () => { if (!current()) throw new Error('Cash day request superseded'); };
  type Pay = CashDayData['payments'][number];
  type Camp = CashDayData['camps'][number];
  type Service = CashDayData['services'][number];
  type Player = CashDayData['players'][number];
  type Sub = CashDayData['subscriptions'][number];
  type Order = CashDayData['orders'][number] & { id: string };
  type Cancel = CashDayData['cancellations'][number] & { id: string };

  const pay = await readCashDayPages<Pay>((from, to) => supabase.from('payments')
    .select('id, amount, method, player_id, pay_month, cancels, recorded_at, players(full_name)', { count: 'exact' })
    .eq('paid_on', day).order('id', { ascending: true }).range(from, to), rowId, moneyRow, current);
  if (!pay.complete) fail(tr('оплаты абонементов'));
  const camp = await readCashDayPages<Camp>((from, to) => supabase.from('camp_payments')
    .select('id, amount, method, kind, player_id, recorded_at, players(full_name), camps(name), camp_participants(guest_name)', { count: 'exact' })
    .eq('paid_on', day).order('id', { ascending: true }).range(from, to), rowId, moneyRow, current);
  if (!camp.complete) fail(tr('оплаты сборов'));

  // Linked cancellation may have been posted on another date. Chunk positive ids to avoid oversized URLs.
  const cancellations: CashDayData['cancellations'] = [];
  let cancellationComplete = true;
  for (const ids of chunks(pay.rows.filter(x => Number(x.amount) > 0).map(x => x.id))) {
    const set = new Set(ids);
    const page = await readCashDayPages<Cancel>((from, to) => supabase.from('payments')
      .select('id, cancels', { count: 'exact' }).in('cancels', ids)
      .order('id', { ascending: true }).range(from, to), rowId, r => typeof r.cancels === 'string' && set.has(r.cancels), current);
    cancellations.push(...page.rows);
    if (!page.complete) cancellationComplete = false;
  }
  if (!cancellationComplete) fail(tr('отметки об отменах оплат'));

  let services: Service[] = [];
  try {
    check();
    const r = await supabase.rpc('cash_day_service', { p_day: day });
    check();
    if (r.error || !Array.isArray(r.data) || r.data.some(x => !rowId(x) || !moneyRow(x) || typeof x.what !== 'string')) {
      fail(tr('оплаты экипировки и занятий'));
    } else {
      const seen = new Set<string>();
      for (const x of r.data as Service[]) {
        const k = JSON.stringify([x.what, x.id]);
        if (seen.has(k)) {
          fail(tr('оплаты экипировки и занятий'));
          services = [];
          break;
        }
        seen.add(k);
        services.push(x);
      }
    }
  } catch (e) {
    if (!current()) throw e;
    fail(tr('оплаты экипировки и занятий'));
  }

  const ids = [...new Set([...pay.rows, ...camp.rows, ...services].map(x => x.player_id).filter((v): v is string => !!v))];
  const data: CashDayData = { payments: pay.rows, camps: camp.rows, cancellations, services, players: [], subscriptions: [], orders: [], staff: [],
    paymentActionsReady: pay.complete && cancellationComplete, missingHistoricalPlayers: [] };
  // Optional labels: never infer a unique order or historical group from incomplete metadata.
  for (const group of chunks(ids)) {
    const p = await readCashDayPages<Player>((from, to) => supabase.from('players')
      .select('id, groups(name)', { count: 'exact' }).in('id', group).order('id', { ascending: true }).range(from, to), rowId, undefined, current);
    if (p.complete) data.players.push(...p.rows);
  }
  const subIds = [...new Set(pay.rows.filter(x => x.pay_month).map(x => x.player_id).filter((v): v is string => !!v))];
  for (const group of chunks(subIds)) {
    const s = await readCashDayPages<Sub>((from, to) => supabase.from('subscriptions')
      .select('player_id, month, groups(name)', { count: 'exact' }).in('player_id', group)
      .order('player_id', { ascending: true }).order('month', { ascending: true }).range(from, to),
      r => typeof r?.player_id === 'string' && typeof r.month === 'string' ? r.player_id + '|' + r.month : null, undefined, current);
    if (s.complete) data.subscriptions.push(...s.rows);
    else data.missingHistoricalPlayers.push(...group);
  }
  const eqIds = [...new Set(services.filter(x => x.what === 'Экипировка').map(x => x.player_id).filter((v): v is string => !!v))];
  for (const group of chunks(eqIds)) {
    const o = await readCashDayPages<Order>((from, to) => supabase.from('equipment_orders')
      .select('id, player_id, equipment_order_lines(kit)', { count: 'exact' }).in('player_id', group)
      .order('id', { ascending: true }).range(from, to), rowId,
      r => typeof r.player_id === 'string' && (r.equipment_order_lines === null || (Array.isArray(r.equipment_order_lines) && r.equipment_order_lines.every(x => typeof x?.kit === 'string'))), current);
    if (o.complete) data.orders.push(...o.rows);
  }
  try {
    check();
    const report = await supabase.rpc('cash_report', { p_from: day, p_to: day, p_location: null, p_staff: null, p_method: null });
    check();
    const staff = (report.data as { rows?: unknown } | null)?.rows;
    if (!report.error && Array.isArray(staff)) {
      data.staff = staff.filter(x => rowId(x) && (typeof x.staff === 'string' || x.staff === null)) as CashDayData['staff'];
    }
  } catch (e) {
    if (!current()) throw e;
    /* Optional author labels only. */
  }
  check();
  return buildCashDay(day, data, failed);
}
