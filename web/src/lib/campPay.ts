import { tr } from '../i18n';
import { newFeeKey } from './feePay';
import { supabase } from './supabase';

type CampPayInput = { pid: string; amt: number; k: 'payment' | 'booking'; d: string; mth: string | null; cmt: string | null };
const ttl = 30 * 60 * 1000;
const pending = new Map<string, { req: string; at: number }>();
export const campPaymentDuplicateNote = () => tr('Этот платеж за сбор уже был записан ранее, второй не создан.');

export function campPaymentError(message: string, fallback: (m: string) => string): string {
  if (message === 'camp payment key unavailable') return tr('Платеж не отправлен: не удалось создать ключ операции. Обновите приложение и проверьте журнал.');
  if (message === 'camp payment confirmation missing') return tr('Подтверждение платежа не получено. Повторите с теми же данными или проверьте журнал.');
  if (message === 'request id reused') return tr('Платеж с этим ключом уже записан с другими данными. Проверьте журнал платежей.');
  return fallback(message);
}

export async function campPay(p: CampPayInput): Promise<{ error: { message: string } | null; duplicate: boolean }> {
  let session;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (!error) session = data.session;
  } catch { /* Не отправляем платёж без известной сессии. */ }
  if (!session?.user?.id || !session.access_token) return { error: { message: 'not authenticated' }, duplicate: false };
  const args = { ...p, mth: p.mth?.trim() || null, cmt: p.cmt?.trim() || null };
  const slot = JSON.stringify([session.user.id, args.pid, args.amt, args.k, args.d, args.mth, args.cmt]);
  const now = Date.now();
  for (const [s, item] of pending) if (now - item.at >= ttl) pending.delete(s);
  let ticket = pending.get(slot);
  if (!ticket) {
    try {
      if (!globalThis.crypto?.getRandomValues && !globalThis.crypto?.randomUUID) throw new Error('crypto unavailable');
      ticket = { req: newFeeKey(), at: now };
    } catch { return { error: { message: 'camp payment key unavailable' }, duplicate: false }; }
    pending.set(slot, ticket);
  }
  // Не подменяем автора ключа, если учётная запись успела измениться между получением сессии и отправкой.
  let reply: { id?: string; duplicate?: boolean } | null;
  try {
    const result = await supabase.rpc('camp_pay', { ...args, req: ticket.req }).setHeader('Authorization', `Bearer ${session.access_token}`);
    if (result.error) return { error: result.error, duplicate: false };
    reply = result.data;
  } catch { return { error: { message: 'camp payment confirmation missing' }, duplicate: false }; }
  if (typeof reply?.id !== 'string' || typeof reply.duplicate !== 'boolean')
    return { error: { message: 'camp payment confirmation missing' }, duplicate: false };
  if (pending.get(slot) === ticket) pending.delete(slot);
  return { error: null, duplicate: reply.duplicate };
}

export function resetCampPayKeys(): void { pending.clear(); }
