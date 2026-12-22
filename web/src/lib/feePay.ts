import { supabase } from './supabase';
import { tr } from '../i18n';

// Оплата взносов матча и события с ключом запроса (#877, миграция 0282): одно действие = один ключ.
// Ключ хранится, пока нет успешного ответа: повтор с теми же данными после ошибки или потери связи уходит с тем же ключом,
// и база возвращает прежний результат вместо второго платежа. Другие данные получают новый ключ. После успеха ключ сбрасывается.
// Ключ только в памяти экрана: после перезагрузки страницы теряется (#1024, отдельно).

export type FeeKind = 'match' | 'event';
export interface FeePayInput { kind: FeeKind; target: string; ids: string[]; amt: number | null; d: string; mth: string; cmt: string | null }
export interface FeePayResult { error: { message: string } | null; duplicate: boolean; paid: number }

/** Новый случайный ключ (UUID v4). Без randomUUID: случайные байты из getRandomValues, как в ownerRequestKey.ts. */
export const newFeeKey = (): string => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** Данные, по которым база сравнивает повтор: игроки без повторов и по порядку, способ и комментарий без пробелов по краям. */
export const feePaySig = (p: FeePayInput): string =>
  JSON.stringify([p.kind, p.target, [...new Set(p.ids)].sort(), p.amt, p.d, p.mth.trim() || null, p.cmt?.trim() || null]);

/** Ключ одного действия: тот же для тех же данных, новый для других; clear() после успешного ответа. */
export class RequestKey {
  private cur: { sig: string; key: string } | null = null;
  for(sig: string): string {
    if (!this.cur || this.cur.sig !== sig) this.cur = { sig, key: newFeeKey() };
    return this.cur.key;
  }
  clear(): void { this.cur = null; }
}

type FeeRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null; data: unknown }>;
const defaultFeeRpc: FeeRpc = (name, args) => supabase.rpc(name, args);

export async function payFee(p: FeePayInput, req: string, rpc: FeeRpc = defaultFeeRpc): Promise<FeePayResult> {
  const r = await rpc(p.kind === 'match' ? 'match_pay_req' : 'event_pay_req', {
    req, [p.kind === 'match' ? 'm' : 't']: p.target, ids: p.ids, amt: p.amt, d: p.d, mth: p.mth, cmt: p.cmt,
  });
  if (r.error) return { error: r.error, duplicate: false, paid: 0 };
  const data = (r.data ?? {}) as { duplicate?: boolean; paid?: number };
  return { error: null, duplicate: Boolean(data.duplicate), paid: Number(data.paid ?? 0) };
}

/** Заметка, когда база вернула прежний результат по тому же ключу (duplicate). */
export const duplicateFeePayNote = (): string => tr('Эта оплата уже была записана ранее, вторая не создана.');

/** Понятный текст для ошибок ключа и непримененной миграции; остальное — как раньше. */
export function feePayError(m: string, fallback: (m: string) => string): string {
  if (/request id reused/.test(m)) return tr('Оплата с этим действием уже записана с другими данными. Проверьте список оплат.');
  if (/(match_pay_req|event_pay_req)/.test(m) && /(does not exist|schema cache|not find)/i.test(m)) return tr('Миграция 0282 еще не применена.');
  return fallback(m);
}
