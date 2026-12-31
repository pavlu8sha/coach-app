import { supabase, SUPABASE_URL } from './supabase';
import { assertCashCurrent, type CashAuthorization } from './cashMutationScope';
import { tr } from '../i18n';
import { CASH, TRANSFER, PAYMENT_CORRECTION } from './paymentMethods';

const prefix = 'ks:retry:v1:';
const settledTtl = 30 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const retryUnavailable = tr('Операция не отправлена. Проверьте доступ к хранилищу браузера и сверьте предыдущие попытки с журналом.');

type Purpose = 'plain' | 'discount';
export class RetryPurposeMismatch extends Error {
  constructor(readonly pending: Purpose) { super('pending retry uses a different purpose'); }
}
export class RetryLegacyMethodPending extends Error {
  constructor() { super('pending retry uses a legacy payment method label'); }
}
export const legacyMethodPending = () => tr('Предыдущая попытка оплаты сохранена под другим названием способа. Новый платеж не отправлен. Сверьтесь с журналом; не повторяйте оплату до проверки.');
export interface RetryTicket { key: string; actor: string; settle: () => boolean }
export const discountPending = tr('Предыдущий платеж со скидкой не завершен. Вернитесь в «Прием оплат» и завершите скидку либо сверьтесь с журналом.');
export const settledStorageWarning = tr('Запись подтверждена, но браузер не сохранил завершение попытки. Перед повтором сверьтесь с журналом.');
const confirmed = new Map<string, string>();

const newKey = (): string => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  if (c?.getRandomValues) {
    const b = c.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  throw new Error('crypto unavailable');
};

// Не сохраняем параметры, идентификаторы пользователя и игрока или комментарии.
// Подтвержденный маркер можно удалить. Незавершенную операцию нельзя считать новой по возрасту.
const validStamp = (stamp: string) => /^\d+$/.test(stamp) && Number.isSafeInteger(Number(stamp));
const settledMarker = (value: string) => { const p = value.split(':'); return p.length === 3 && p[2] === 'settled' && validStamp(p[0]) && uuid.test(p[1]); };
function prune(storage: Storage, now: number) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const name = storage.key(i);
    if (!name?.startsWith(prefix)) continue;
    const value = storage.getItem(name);
    const parts = value?.split(':');
    if (parts?.length === 3 && parts[2] === 'settled' && validStamp(parts[0]) && uuid.test(parts[1]) && Number(parts[0]) <= now - settledTtl) storage.removeItem(name);
  }
}

// Подчищаем только подтвержденные маркеры. При переполнении не удаляем незавершенные ключи.
try { prune(localStorage, Date.now()); } catch { /* Недоступность проверяется повторно перед отправкой. */ }

function reserve(slot: string, actor: string, purpose: Purpose, existingOnly: boolean): RetryTicket | null {
  const now = Date.now();
  const storage = localStorage;
  prune(storage, now);
  let value = storage.getItem(slot);
  if (confirmed.has(slot) && confirmed.get(slot) !== value) confirmed.delete(slot);
  if (confirmed.has(slot) || (value !== null && settledMarker(value))) {
    if (existingOnly) return null;
    value = null;
  }
  if (value === null) {
    if (existingOnly) return null;
    value = now + ':' + newKey() + ':' + purpose;
    storage.setItem(slot, value);
    if (storage.getItem(slot) !== value) throw new Error('retry key unavailable');
    confirmed.delete(slot);
  }
  const [stamp, key, savedPurpose = 'plain', extra] = value.split(':');
  if (!validStamp(stamp) || !uuid.test(key) || (savedPurpose !== 'plain' && savedPurpose !== 'discount') || extra !== undefined) throw new Error('invalid retry key');
  if (existingOnly && savedPurpose !== purpose) return null;
  if (savedPurpose !== purpose) throw new RetryPurposeMismatch(savedPurpose);
  return { key, actor, settle: () => {
    try {
      if (storage.getItem(slot) !== value) return true;
      confirmed.set(slot, value);
      try { storage.removeItem(slot); } catch { /* Попробуем сохранить маркер подтверждения вместо удаления. */ }
      if (storage.getItem(slot) !== value) { confirmed.delete(slot); return true; }
      const marker = stamp + ':' + key + ':settled';
      storage.setItem(slot, marker);
      if (storage.getItem(slot) !== marker) return false;
      confirmed.delete(slot);
      window.setTimeout(() => { try { prune(storage, Date.now()); } catch { /* Повторим при следующем обращении. */ } }, settledTtl);
      return true;
    } catch { return false; }
  } };
}

export const plainPending = () => tr('Предыдущая попытка была обычным платежом. Повторите ее без скидки либо сверьтесь с журналом.');
type RetryKind = 'payment_add' | 'camp_refund' | 'lead_submit_trial';
const slotFor = async (actor: string, kind: RetryKind, fields: unknown[]) => {
  const bytes = new TextEncoder().encode(JSON.stringify([SUPABASE_URL, actor, kind, ...fields]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return prefix + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
};

// The old English form used its translated labels as values. Only look up the exact alternate
// fingerprint (both directions); never reuse its key with new parameters, clear it, or resend it.
const legacyMethods = new Map<string, string>([[CASH, 'Cash'], ['Cash', CASH], [TRANSFER, 'Transfer'], ['Transfer', TRANSFER], [PAYMENT_CORRECTION, 'Correction'], ['Correction', PAYMENT_CORRECTION]]);
const assertNoLegacyPending = (aliases: string[]) => {
  for (const alias of aliases) {
    const value = localStorage.getItem(alias);
    if (value !== null && !settledMarker(value)) throw new RetryLegacyMethodPending();
  }
};
export const retryTicket = async (kind: RetryKind, fields: unknown[], purpose: Purpose = 'plain', existingOnly = false, auth?: CashAuthorization) => {
  assertCashCurrent(auth);
  const sessionActor = async () => {
    const { data, error } = await supabase.auth.getSession();
    const id = data.session?.user.id;
    if (error || !id) throw new Error('no session');
    return id;
  };
  const actor = auth?.actor ?? await sessionActor();
  const slot = await slotFor(actor, kind, fields);
  const oldMethod = kind === 'payment_add' && typeof fields[3] === 'string' ? legacyMethods.get(fields[3]) : undefined;
  const aliases = oldMethod ? [await slotFor(actor, kind, fields.map((field, i) => i === 3 ? oldMethod : field))] : [];
  const reserveChecked = () => {
    assertCashCurrent(auth);
    assertNoLegacyPending(aliases);
    const ticket = reserve(slot, actor, purpose, existingOnly);
    if (!auth || !ticket) return ticket;
    return { ...ticket, settle: () => auth.current() && !auth.signal.aborted && ticket.settle() };
  };
  if (!navigator.locks) return reserveChecked();
  const lockSlots = [...new Set([slot, ...aliases])].sort();
  const locks = navigator.locks;
  const acquire = async (i: number): Promise<RetryTicket | null> => i === lockSlots.length
    ? reserveChecked()
    : locks.request(lockSlots[i], () => acquire(i + 1));
  return acquire(0);
};


// #1228/0484: event refunds have a separate pending-key namespace. Unlike ordinary
// payments, the request must survive indefinitely until explicit authoritative reconciliation.
// Scope includes project, authenticated operator, globally unique club event, player, receipt.
// Keep existing prefix/serialization so persisted attempts survive component and app reloads.
export const refundPayloadDigest = async (v: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(v)))), x => x.toString(16).padStart(2, '0')).join('');
type EventRefundScope = readonly [event: string, player: string, receipt: string];
export type EventRefundTicket = { key: string; sig: string; actor: string; slot: string };
async function scopeKey(scope: EventRefundScope) {
  const {data, error} = await supabase.auth.getSession();
  const actor = data.session?.user.id;
  if (error || !actor) throw Error('no session');
  return {actor, slot: 'ks:event-refund:v1:' + await refundPayloadDigest([SUPABASE_URL, actor, ...scope])};
}
function readEventRefund(actor: string, slot: string): EventRefundTicket | null {
  const raw = localStorage.getItem(slot);
  if (raw === null) return null;
  const [key, sig, extra] = raw.split(':');
  if (!uuid.test(key) || !/^[a-f0-9]{64}$/.test(sig) || extra !== undefined) throw Error('invalid unfinished refund');
  return {key, sig, actor, slot};
}
function eventRefundLocked<T>(slot: string, fn: () => T): Promise<T> {
  // A localStorage check-then-set is not atomic across tabs. Fail closed in older hosts.
  if (!navigator.locks) return Promise.reject(Error('cross-tab lock unavailable'));
  return navigator.locks.request(slot, fn);
}
export async function settleEventRefund(t: EventRefundTicket) {
  return eventRefundLocked(t.slot, () => {
    if (localStorage.getItem(t.slot) === t.key + ':' + t.sig) localStorage.removeItem(t.slot);
    return localStorage.getItem(t.slot) !== t.key + ':' + t.sig;
  });
}
export async function pendingEventRefund(scope: EventRefundScope): Promise<EventRefundTicket|null> {
  const {actor,slot} = await scopeKey(scope);
  return eventRefundLocked(slot, () => readEventRefund(actor,slot));
}
export async function checkEventRefund(scope: EventRefundScope): Promise<'ready' | 'retry'> {
  // Loading the journal cannot close a request. Only explicit recovery uses 0484.
  return await pendingEventRefund(scope) ? 'retry' : 'ready';
}
export async function eventRefundTicket(scope: EventRefundScope, fields: readonly unknown[], retry: boolean): Promise<EventRefundTicket | null> {
  const {actor,slot} = await scopeKey(scope);
  const sig = await refundPayloadDigest(fields);
  return eventRefundLocked(slot, () => {
    const old = readEventRefund(actor,slot);
    if (retry) return old?.sig === sig ? old : null;
    if (old) return null; // new and retry are separate, explicit operator actions
    const key = crypto.randomUUID();
    localStorage.setItem(slot,key + ':' + sig);
    const saved = readEventRefund(actor,slot);
    if (!saved || saved.key !== key || saved.sig !== sig) throw Error('storage unavailable');
    return saved;
  });
}
