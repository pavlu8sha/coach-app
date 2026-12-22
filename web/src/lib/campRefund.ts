import { retryTicket, retryUnavailable, settledStorageWarning, type RetryTicket } from './paymentRetry';
import { tr } from '../i18n';
import { supabase } from './supabase';

// Идемпотентный возврат за сбор (#721, миграция 0231): одно подтвержденное действие = один ключ.
// Ключ хранится, пока нет успешного ответа: повтор тех же данных после ошибки или потери связи уходит с тем же ключом,
// и база возвращает уже записанный возврат вместо второго. Другие данные получают новый ключ. После успеха ключ сбрасывается.
// mth: способ возврата («Наличные» или «Перевод», миграция 0331): входит в отпечаток ключа, смена способа = другая операция.
export interface RefundInput { pid: string; amt: number; d: string | null; cmt: string | null; mth: string }
export interface RefundResult { error: { message: string } | null; duplicate: boolean; warning?: string }

export const refundAmountError = () => tr('Введите сумму возврата больше нуля, не более двух знаков после запятой.');
export const validRefundAmount = (amount: number) =>
  Number.isFinite(amount) && amount > 0 && Math.round(amount * 100) / 100 === amount;

const ticketFor = (r: RefundInput) => {
  if (!validRefundAmount(r.amt)) throw new Error(refundAmountError());
  return retryTicket('camp_refund', [r.pid, r.amt, r.d, r.cmt, r.mth]);
};

export async function refundKey(r: RefundInput) { return (await ticketFor(r))!.key; }

export async function refundCamp(r: RefundInput): Promise<RefundResult> {
  if (!validRefundAmount(r.amt)) return { error: { message: refundAmountError() }, duplicate: false };
  let ticket: RetryTicket;
  try { ticket = (await ticketFor(r))!; }
  catch { return { error: { message: retryUnavailable }, duplicate: false }; }
  const res = await supabase.rpc('camp_refund', { pid: r.pid, amt: r.amt, d: r.d, cmt: r.cmt, req: ticket.key, mth: r.mth });
  if (res.error) return { error: res.error, duplicate: false };
  const warning = ticket.settle() ? undefined : settledStorageWarning;
  return { error: null, duplicate: Boolean(res.data?.duplicate), warning };
}

export const DUPLICATE_REFUND_NOTE = tr('Этот возврат уже был записан ранее, второй не создан.');
export const REUSED_REFUND_NOTE = tr('Возврат с такими данными уже записан с другими параметрами. Проверьте список платежей участника.');
