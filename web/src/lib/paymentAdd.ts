import { retryTicket, RetryPurposeMismatch, RetryLegacyMethodPending, legacyMethodPending, retryUnavailable, discountPending, plainPending, settledStorageWarning, type RetryTicket } from './paymentRetry';
import { tr } from '../i18n';
import { supabase } from './supabase';
import { assertCashCurrent, bindCash, type CashAuthorization } from './cashMutationScope';
import { userError, genericKnown } from './userError';

// Идемпотентная запись платежа абонемента (#724, миграция 0214): одно действие = один ключ.
// Ключ хранится, пока нет успешного ответа: повтор с теми же данными после ошибки или потери связи уходит с тем же ключом,
// и база возвращает уже записанный платеж вместо второго. Другие данные получают новый ключ. После успеха ключ сбрасывается.
export interface PaymentInput { player_id: string; amount: number; paid_on: string; method: string; for_month?: string | null }
export interface PaymentResult { error: { message: string } | null; duplicate: boolean; settle?: () => boolean; warning?: string }

const ticketFor = (p: PaymentInput, discount = false, existingOnly = false, auth?: CashAuthorization) =>
  retryTicket('payment_add', [p.player_id, Math.round(p.amount * 100) / 100, p.paid_on, p.method, p.for_month ?? null], discount ? 'discount' : 'plain', existingOnly, auth);

export async function paymentKey(p: PaymentInput) { return (await ticketFor(p))!.key; }

/** При оплате со скидкой касса вызывает settle только после успешного завершения обеих частей. */
export async function addPayment(p: PaymentInput, opts: { keep?: boolean; discount?: boolean; branch?: string | null; auth?: CashAuthorization } = {}): Promise<PaymentResult> {
  let ticket: RetryTicket;
  try { ticket = (await ticketFor(p, opts.discount, false, opts.auth))!; }
  catch (e) {
    const message = e instanceof RetryLegacyMethodPending ? legacyMethodPending()
      : e instanceof RetryPurposeMismatch
      ? (e.pending === 'discount' ? discountPending : plainPending())
      : retryUnavailable;
    return { error: { message }, duplicate: false };
  }
  const amount = Math.round(p.amount * 100) / 100;
  const args = { req: ticket.key, pid: p.player_id, amt: amount, d: p.paid_on, mth: p.method, fm: p.for_month ?? null };
  const r = await bindCash(opts.auth, opts.branch ? supabase.rpc('payment_add_at_branch', { ...args, branch: opts.branch })
    : supabase.rpc('payment_add', args));
  assertCashCurrent(opts.auth);
  if (r.error) return { error: r.error, duplicate: false };
  if (opts.discount && r.data?.duplicate) return verifyDiscountPayment(p, ticket, opts.auth);
  const warning = !opts.keep && !ticket.settle() ? settledStorageWarning : undefined;
  return { error: null, duplicate: Boolean(r.data?.duplicate), ...(opts.keep ? { settle: ticket.settle } : {}), warning };
}

export async function hasDiscountPayment(p: PaymentInput, auth?: CashAuthorization): Promise<boolean> {
  try { return Boolean(await ticketFor(p, true, true, auth)); }
  catch { return false; }
}
const noDiscountPayment = () => tr('Не найден подтвержденный платеж для незавершенной скидки. Сверьтесь с журналом.');
// Не отправляем payment_add при сумме выше нового остатка. Скидку можно завершить
// только по уже проведенной записи текущего автора, видимой через обычные RLS.
export async function recoverDiscountPayment(p: PaymentInput, auth?: CashAuthorization): Promise<PaymentResult> {
  let ticket;
  try { ticket = await ticketFor(p, true, true, auth); }
  catch (e) { return { error: { message: e instanceof RetryLegacyMethodPending ? legacyMethodPending() : retryUnavailable }, duplicate: false }; }
  if (!ticket) return { error: { message: noDiscountPayment() }, duplicate: false };
  return verifyDiscountPayment(p, ticket, auth);
}
async function verifyDiscountPayment(p: PaymentInput, ticket: RetryTicket, auth?: CashAuthorization): Promise<PaymentResult> {
  assertCashCurrent(auth);
  if (auth && auth.actor !== ticket.actor) throw new Error('cash ticket actor changed');
  if (!p.for_month) return { error: { message: noDiscountPayment() }, duplicate: false };
  const r = await bindCash(auth, supabase.from('payments').select('id').eq('request_id', ticket.key).eq('recorded_by', ticket.actor)
    .eq('player_id', p.player_id).eq('amount', Math.round(p.amount * 100) / 100).eq('paid_on', p.paid_on)
    .eq('method', p.method).eq('for_month', p.for_month)).maybeSingle();
  assertCashCurrent(auth);
  if (r.error) return { error: r.error, duplicate: false };
  if (!r.data?.id) return { error: { message: noDiscountPayment() }, duplicate: false };
  const reversed = await bindCash(auth, supabase.from('payments').select('id').eq('cancels', r.data.id).limit(1));
  assertCashCurrent(auth);
  if (reversed.error) return { error: reversed.error, duplicate: false };
  if (!Array.isArray(reversed.data) || reversed.data.length > 0) return { error: { message: noDiscountPayment() }, duplicate: false };
  return { error: null, duplicate: true, settle: ticket.settle };
}

export const DUPLICATE_PAYMENT_NOTE = 'Этот платеж уже был записан ранее, второй не создан.';

/** Текст ошибки записи платежа: общие случаи и ключ, использованный с другими данными. */
export const paymentError = (e: unknown): string =>
  userError(e, m => [retryUnavailable, discountPending, plainPending(), noDiscountPayment(), legacyMethodPending()].includes(m) ? m : /request id reused/.test(m) ? tr('Платеж с такими данными уже записан с другими параметрами. Проверьте список платежей игрока.') : genericKnown(m));
