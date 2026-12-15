import { retryTicket, retryUnavailable, type RetryTicket } from './paymentRetry';
import { supabase } from './supabase';
import { userError, genericKnown } from './userError';

// Идемпотентная запись платежа абонемента (#724, миграция 0214): одно действие = один ключ.
// Ключ хранится, пока нет успешного ответа: повтор с теми же данными после ошибки или потери связи уходит с тем же ключом,
// и база возвращает уже записанный платеж вместо второго. Другие данные получают новый ключ. После успеха ключ сбрасывается.
export interface PaymentInput { player_id: string; amount: number; paid_on: string; method: string; for_month?: string | null }
export interface PaymentResult { error: { message: string } | null; duplicate: boolean; settle?: () => void }

const ticketFor = (p: PaymentInput) =>
  retryTicket('payment_add', [p.player_id, Math.round(p.amount * 100) / 100, p.paid_on, p.method, p.for_month ?? null]);

export async function paymentKey(p: PaymentInput) { return (await ticketFor(p)).key; }

/** При оплате со скидкой касса вызывает settle только после успешного завершения обеих частей. */
export async function addPayment(p: PaymentInput, opts: { keep?: boolean } = {}): Promise<PaymentResult> {
  let ticket: RetryTicket;
  try { ticket = await ticketFor(p); }
  catch { return { error: { message: retryUnavailable }, duplicate: false }; }
  const amount = Math.round(p.amount * 100) / 100;
  const r = await supabase.rpc('payment_add', { req: ticket.key, pid: p.player_id, amt: amount, d: p.paid_on, mth: p.method, fm: p.for_month ?? null });
  if (r.error) return { error: r.error, duplicate: false };
  if (!opts.keep) ticket.settle();
  return { error: null, duplicate: Boolean(r.data?.duplicate), ...(opts.keep ? { settle: ticket.settle } : {}) };
}

export const DUPLICATE_PAYMENT_NOTE = 'Этот платеж уже был записан ранее, второй не создан.';

/** Текст ошибки записи платежа: общие случаи и ключ, использованный с другими данными. */
export const paymentError = (e: unknown): string =>
  userError(e, m => m === retryUnavailable ? retryUnavailable : /request id reused/.test(m) ? 'Платеж с такими данными уже записан с другими параметрами. Проверьте список платежей игрока.' : genericKnown(m));
