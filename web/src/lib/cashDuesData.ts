import { supabase } from './supabase';
import { cashRequest, requireCashAuthorization, type CashAuthorization } from './cashMutationScope';
import { groupHasSubscription } from './coach';
import type { StatusLogPoint } from './playerStatus';
import { isMissingColumn, type PayMode } from './payMode';
import type { DuesData, Pl } from './cashDuesCalculation';

type Result = { data: unknown; error: { message: string } | null; count?: number | null };
const finite = (x: unknown) => (typeof x === 'number' || typeof x === 'string' && x.trim() !== '') && Number.isFinite(Number(x));
const str = (x: unknown): x is string => typeof x === 'string' && !!x;
const day = (x: unknown): x is string => {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const d = new Date(x + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === x;
};
const timestamp = (x: unknown) => {
  if (typeof x !== 'string' || !day(x.slice(0, 10)) || !/^[0-9-]{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(x)) return false;
  return Number.isFinite(Date.parse(x));
};
export function validCashPayMode(value: unknown, legacy = false): value is PayMode {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  if (legacy) {
    return p.pay_mode === 'subscription' && p.pay_mode_from === null ||
      p.pay_mode === 'per_visit' && day(p.pay_mode_from);
  }
  return p.pay_mode === 'per_visit' && day(p.pay_mode_from) && p.pay_mode_until === null ||
    p.pay_mode === 'subscription' && ((p.pay_mode_from === null && p.pay_mode_until === null) ||
      (day(p.pay_mode_from) && day(p.pay_mode_until) && p.pay_mode_until > p.pay_mode_from));
}
const namedPayColumnError = (message: string | undefined, names: string[]) =>
  names.some(name => new RegExp('\\b' + name + '\\b').test(message ?? ''));
const missingPayColumn = (error: { code?: string; message?: string } | null, names: string[]) =>
  isMissingColumn(error) && error !== null && namedPayColumnError(error.message, names);
const row = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const unique = (rows: Record<string, any>[], key: (r: Record<string, any>) => string) => new Set(rows.map(key)).size === rows.length;

/** A capped response, malformed value or error is not a successful empty ledger.
 * We deliberately fail closed rather than reconstructing partial debt; a paginated
 * server snapshot is a separate follow-up. Count exact is checked for every top-level ledger.
 */
export function completeDuesRows(result: Result, validate: (r: Record<string, any>) => boolean, key?: (r: Record<string, any>) => string) {
  if (result.error || !Array.isArray(result.data) || !Number.isSafeInteger(result.count) || result.count !== result.data.length ||
      !result.data.every(x => row(x) && validate(x)) || key && !unique(result.data, key)) return null;
  return result.data;
}
const id = (r: Record<string, any>) => r.id;
const session = (r: Record<string, any>) => r.session_id;
const money = (r: Record<string, any>) => finite(r.amount);
const groupId = (x: unknown) => x === null || str(x);
const sessions = (x: unknown) => x === null || row(x) && str(x.starts_at);
const fee = (r: Record<string, any>) => money(r) && typeof r.paid === 'boolean';

export async function readDuesData(p: Pl, auth: CashAuthorization): Promise<DuesData> {
  requireCashAuthorization(auth);
  const counted = <B extends { setHeader(n:string,v:string):B; abortSignal(s:AbortSignal):B } & PromiseLike<Result>>(make: () => B) => cashRequest(auth, make);
  const optional = async (make: () => PromiseLike<Result>, validate: (r: Record<string, any>) => boolean, key?: (r: Record<string, any>) => string) => {
    try {
      requireCashAuthorization(auth);
      const result = await make();
      requireCashAuthorization(auth);
      return completeDuesRows(result, validate, key);
    } catch {
      requireCashAuthorization(auth);
      return null;
    }
  };
  const required = (x: any[] | null) => { if (x === null) throw new Error('Missing cash data'); return x; };
  const [prices, pays, subs, orders, ind, extra, campParticipants] = await Promise.all([
    optional(() => counted(() => supabase.from('prices').select('group_id, amount, valid_from, valid_to', { count: 'exact' }).eq('kind', 'subscription')), r => groupId(r.group_id) && money(r) && day(r.valid_from) && (r.valid_to === null || day(r.valid_to))),
    optional(() => counted(() => supabase.from('payments').select('amount, paid_on, pay_month', { count: 'exact' }).eq('player_id', p.id).limit(1000)), r => money(r) && day(r.paid_on) && (r.pay_month == null || day(r.pay_month))),
    optional(() => counted(() => supabase.from('subscriptions').select('month, group_id, discount, written_off', { count: 'exact' }).eq('player_id', p.id)), r => day(r.month) && groupId(r.group_id) && typeof r.discount === 'boolean' && typeof r.written_off === 'boolean', r => r.month),
    optional(() => counted(() => supabase.from('equipment_orders').select('id, ordered_on, total, paid, equipment_order_lines(kit)', { count: 'exact' }).eq('player_id', p.id).neq('status', 'cancelled')), r => str(r.id) && finite(r.total) && finite(r.paid) && (r.ordered_on == null || day(r.ordered_on)) && Array.isArray(r.equipment_order_lines) && r.equipment_order_lines.every((x:unknown) => row(x) && str(x.kit)), id),
    optional(() => counted(() => supabase.from('individual_bookings').select('session_id, amount, paid, individual_sessions(starts_at, goalkeepers)', { count: 'exact' }).eq('player_id', p.id).eq('paid', false)), r => str(r.session_id) && money(r) && r.paid === false && row(r.individual_sessions) && str(r.individual_sessions.starts_at) && typeof r.individual_sessions.goalkeepers === 'boolean', session),
    optional(() => counted(() => supabase.from('extra_bookings').select('session_id, paid, extra_sessions(starts_on, amount)', { count: 'exact' }).eq('player_id', p.id).eq('paid', false)), r => str(r.session_id) && r.paid === false && row(r.extra_sessions) && day(r.extra_sessions.starts_on) && money(r.extra_sessions), session),
    optional(() => counted(() => supabase.from('camp_participants').select('id, amount, status, camps(name)', { count: 'exact' }).eq('player_id', p.id).eq('status', 'registered')), r => str(r.id) && money(r) && r.status === 'registered', id),
  ]);
  // The embedded ledger could be truncated independently by PostgREST. Read only
  // the player's selected participant ids, counting actual rows, including refunds.
  const participants = required(campParticipants);
  const camps = [];
  for (let i = 0; i < participants.length; i += 100) {
    const chunk = participants.slice(i, i + 100);
    const ids = chunk.map(r => r.id);
    const records = required(await optional(() => counted(() => supabase.from('camp_payments')
      .select('participant_id, amount', { count: 'exact' }).in('participant_id', ids)),
      r => ids.includes(r.participant_id) && money(r)));
    for (const c of chunk) camps.push({ ...c, camp_payments: records.filter(r => r.participant_id === c.id) });
  }

  let group = p.groups;
  let flagFailed = false;
  if (p.group_id && group?.has_subscription === undefined) {
    try {
      const gr = await cashRequest(auth, () => supabase.from('groups').select('has_subscription').eq('id', p.group_id)).maybeSingle();
      requireCashAuthorization(auth);
      if (gr.error || !gr.data) flagFailed = true;
      else {
        const flag = (gr.data as { has_subscription?: boolean | null }).has_subscription;
        if (flag !== null && typeof flag !== 'boolean') flagFailed = true;
        else group = { name: group?.name ?? '', has_subscription: flag };
      }
    } catch { requireCashAuthorization(auth); flagFailed = true; }
  }
  const noSub = flagFailed ? false : !groupHasSubscription(group);
  const log = await optional(() => counted(() => supabase.from('player_status_log').select('status, on_date, created_at', { count: 'exact' }).eq('player_id', p.id).limit(200)),
    r => ['active','paused','inactive'].includes(r.status) && day(r.on_date) && timestamp(r.created_at));
  const logRows = (log ?? []) as StatusLogPoint[];
  let uncalc = log === null || flagFailed || prices === null || pays === null || subs === null;
  let endsOn: string | null = null;
  if (p.status === 'inactive') {
    try {
      const en = await cashRequest(auth, () => supabase.from('players').select('ends_on').eq('id', p.id)).maybeSingle();
      requireCashAuthorization(auth);
      if (en.error || !en.data) uncalc = true;
      else {
        const end = (en.data as { ends_on?: unknown }).ends_on;
        if (day(end)) endsOn = end;
        else if (end !== null || !logRows.some(r => r.status === 'inactive')) uncalc = true;
      }
    } catch { requireCashAuthorization(auth); uncalc = true; }
  }
  let payMode: PayMode | null = null;
  try {
    const modern = await cashRequest(auth, () => supabase.from('players').select('pay_mode, pay_mode_from, pay_mode_until').eq('id', p.id)).maybeSingle();
    requireCashAuthorization(auth);
    if (!modern.error && validCashPayMode(modern.data)) payMode = modern.data;
    else if (missingPayColumn(modern.error, ['pay_mode_until', 'pay_mode', 'pay_mode_from'])) {
      const legacy = await cashRequest(auth, () => supabase.from('players').select('pay_mode, pay_mode_from').eq('id', p.id)).maybeSingle();
      requireCashAuthorization(auth);
      if (!legacy.error && validCashPayMode(legacy.data, true)) payMode = legacy.data;
      else if (!missingPayColumn(legacy.error, ['pay_mode', 'pay_mode_from'])) uncalc = true;
    } else uncalc = true;
  } catch { requireCashAuthorization(auth); uncalc = true; }

  const [mFees, mPays, tFees, tPays, vis, own, cev, cevPays] = await Promise.all([
    optional(() => counted(() => supabase.from('match_fees').select('match_id, amount, paid, matches(played_on, team, opponent, kind, lifecycle_status)', { count: 'exact' }).eq('player_id', p.id)), r => str(r.match_id) && fee(r) && row(r.matches) && ['legacy','draft','published','cancelled'].includes(r.matches.lifecycle_status), r => r.match_id),
    optional(() => counted(() => supabase.from('match_payments').select('match_id, amount', { count: 'exact' }).eq('player_id', p.id)), r => str(r.match_id) && money(r)),
    optional(() => counted(() => supabase.from('tournament_fees').select('tournament_id, amount, paid, tournaments(name, kind, team, status)', { count: 'exact' }).eq('player_id', p.id)), r => str(r.tournament_id) && fee(r) && row(r.tournaments) && str(r.tournaments.status), r => r.tournament_id),
    optional(() => counted(() => supabase.from('tournament_payments').select('tournament_id, amount', { count: 'exact' }).eq('player_id', p.id)), r => str(r.tournament_id) && money(r)),
    optional(() => counted(() => supabase.from('session_guests').select('session_id, amount, sessions(starts_at, groups(name))', { count: 'exact' }).eq('player_id', p.id).eq('paid', false)), r => str(r.session_id) && money(r) && sessions(r.sessions), session),
    optional(() => counted(() => supabase.from('own_visits').select('session_id, amount, sessions(starts_at, groups(name))', { count: 'exact' }).eq('player_id', p.id).eq('paid', false)), r => str(r.session_id) && money(r) && sessions(r.sessions), session),
    optional(() => counted(() => supabase.from('club_event_participants').select('event_id, status, individual_price, club_events(name, starts_on, place, base_price, status)', { count: 'exact' }).eq('player_id', p.id).eq('status', 'active')), r => str(r.event_id) && r.status === 'active' && (r.individual_price === null || finite(r.individual_price)) && row(r.club_events) && finite(r.club_events.base_price) && str(r.club_events.status), r => r.event_id),
    optional(() => counted(() => supabase.from('service_payments').select('ref_id, amount', { count: 'exact' }).eq('player_id', p.id).eq('kind', 'event').in('op', ['payment', 'refund'])), r => str(r.ref_id) && money(r)),
  ]);
  requireCashAuthorization(auth);
  return { prices: prices ?? [], pays: pays ?? [], subs: subs ?? [], orders: required(orders), ind: required(ind), extra: required(extra), camps,
    logRows, endsOn, uncalc, noSub, payMode, mFees, mPays, tFees, tPays, vis, own, cev, cevPays };
}
