// #723: the browser may read the waiver fact and authorized details via this scoped RPC only.
import { supabase } from './supabase';
import type { Waived } from '../ui/WaiveSheet';

type Kind = 'extra' | 'own_visit';
type ReadError = { message: string; code?: string; status?: number };

// PostgreSQL insufficient privilege and PostgREST authentication/JWT failures.
// Don't turn timeouts, malformed responses, or a missing RPC into access denials.
export const isServiceReadAuthDenied = (error?: { code?: string } | null, status?: number) =>
  status === 401 || status === 403 || error?.code === '42501'
  || error?.code === 'PGRST301' || error?.code === 'PGRST302' || error?.code === 'PGRST303';
export type WaivePayment = { paid: boolean; paid_amount: number | null; method: string | null };
type ActivePayment = WaivePayment & { player_id: string };
type Known =
  | { mode: 'legacy' }
  | { mode: 'active'; readable: Set<string>; manageable: Set<string>; rows: Map<string, Waived>; payments: Map<string, Map<string, ActivePayment>> };
export type WaiveState = Known | { mode: 'error'; error: ReadError };

const key = (sessionId: string, playerId: string) => `${sessionId}:${playerId}`;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const textOrNull = (value: unknown) => typeof value === 'string' ? value : null;
const readFailure = (): WaiveState => ({ mode: 'error', error: { message: '' } });

export async function readServiceWaives(kind: Kind, ids: string[], details: boolean, includePayments = true): Promise<WaiveState> {
  const sessionIds = [...new Set(ids)];
  if (!sessionIds.length) return { mode: 'active', readable: new Set(), manageable: new Set(), rows: new Map(), payments: new Map() };
  const requested = new Set(sessionIds);
  try {
    const { data, error, status } = await supabase.rpc('service_waive_state', {
      p_kind: kind, p_session_ids: sessionIds, p_include_details: details, p_include_payments: includePayments,
    });
    if (isServiceReadAuthDenied(error, status)) {
      return { mode: 'error', error: { message: '', code: error?.code, status } };
    }
    if (error) {
      // Only the exact missing RPC on pre-0351 servers permits falling back to old payment data.
      if (error.code === 'PGRST202' && /could not find the function (?:public\.)?service_waive_state\s*\(/i.test(error.message)) return { mode: 'legacy' };
      return { mode: 'error', error };
    }
    if (!object(data) || !Array.isArray(data.readable) || !Array.isArray(data.manageable) || !Array.isArray(data.rows) || !Array.isArray(data.payments)) return readFailure();
    if (!data.readable.every(id => typeof id === 'string' && requested.has(id))) return readFailure();
    const readable = new Set<string>(data.readable);
    if (!data.manageable.every(id => typeof id === 'string' && readable.has(id))) return readFailure();
    const manageable = new Set<string>(data.manageable);
    const payments = new Map<string, Map<string, ActivePayment>>();
    if (!includePayments && data.payments.length) return readFailure();
    for (const row of data.payments) {
      if (!object(row) || typeof row.session_id !== 'string' || !readable.has(row.session_id)
          || typeof row.player_id !== 'string' || typeof row.paid !== 'boolean'
          || (row.paid_amount !== null && (typeof row.paid_amount !== 'number' || !Number.isFinite(row.paid_amount)))
          || (row.method !== null && typeof row.method !== 'string')) return readFailure();
      const group = payments.get(row.session_id) ?? new Map<string, ActivePayment>();
      if (group.has(row.player_id)) return readFailure();
      group.set(row.player_id, { player_id: row.player_id, paid: row.paid, paid_amount: row.paid_amount, method: row.method });
      payments.set(row.session_id, group);
    }
    const rows = new Map<string, Waived>();
    for (const row of data.rows) {
      if (!object(row) || typeof row.session_id !== 'string' || typeof row.player_id !== 'string' || !readable.has(row.session_id)) return readFailure();
      const rowKey = key(row.session_id, row.player_id);
      if (rows.has(rowKey)) return readFailure();
      // Payment and waiver must agree within one server snapshot; unknown is never money.
      const payment = payments.get(row.session_id)?.get(row.player_id);
      if (includePayments && (!payment?.paid || payment.paid_amount !== 0 || payment.method !== null)) return readFailure();
      // No sensitive data should be returned for fact-only reads; never retain any if sent anyway.
      const reason = row.waived_reason;
      rows.set(rowKey, details && (reason === 'club_free' || reason === 'individual') ? {
        waived_reason: reason, waived_comment: textOrNull(row.waived_comment), waived_at: textOrNull(row.waived_at),
        waiver: object(row.waiver) ? { display_name: textOrNull(row.waiver.display_name) } : null,
      } : {});
    }
    return { mode: 'active', readable, manageable, rows, payments };
  } catch {
    return readFailure();
  }
}

export const paymentKnown = (state: WaiveState | null, sessionId: string) =>
  state?.mode === 'legacy' || (state?.mode === 'active' && state.readable.has(sessionId));

export const waiverManageable = (state: WaiveState | null, sessionId: string) =>
  state?.mode === 'active' && state.manageable.has(sessionId);

export const waiverOf = (state: WaiveState | null, sessionId: string, playerId: string): Waived | undefined =>
  state?.mode === 'active' ? state.rows.get(key(sessionId, playerId)) : undefined;

// A direct table SELECT may be newer/older than the RPC. It is only the source for names,
// attendance and legacy financial fields. In current mode the RPC owns all financial state.
export function completePaymentSnapshot(state: WaiveState, sessionId: string, players: string[]): WaiveState {
  if (state.mode !== 'active' || !state.readable.has(sessionId)) return state;
  const payments = state.payments.get(sessionId);
  if ((payments?.size ?? 0) !== players.length || players.some(id => !payments?.has(id))) return readFailure();
  return state;
}

export const paymentOf = (state: WaiveState | null, sessionId: string, base: WaivePayment & { player_id: string }): WaivePayment | undefined =>
  state?.mode === 'legacy' ? base : state?.mode === 'active' ? state.payments.get(sessionId)?.get(base.player_id) : undefined;

export const paymentsFor = (state: WaiveState | null, sessionId: string): ActivePayment[] | undefined =>
  state?.mode === 'active' && state.readable.has(sessionId) ? [...(state.payments.get(sessionId)?.values() ?? [])] : undefined;
