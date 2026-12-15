import { supabase, SUPABASE_URL } from './supabase';
import { tr } from '../i18n';

const prefix = 'ks:retry:v1:';
const ttl = 30 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const retryUnavailable = tr('Операция не отправлена. Проверьте доступ к хранилищу браузера и сверьте предыдущие попытки с журналом.');

export interface RetryTicket { key: string; settle: () => void }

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
// Просроченные записи после закрытия вкладки удаляются при следующем обращении.
function prune(storage: Storage, now: number) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const name = storage.key(i);
    if (!name?.startsWith(prefix)) continue;
    const value = storage.getItem(name);
    if (value && Number(value.split(':')[0]) <= now - ttl) storage.removeItem(name);
  }
}

// Если во время истечения срока приложение было закрыто, очищаем записи при запуске.
try { prune(localStorage, Date.now()); } catch { /* Недоступность проверяется повторно перед отправкой. */ }

function reserve(slot: string): RetryTicket {
  const now = Date.now();
  const storage = localStorage;
  prune(storage, now);
  let value = storage.getItem(slot);
  if (value === null) {
    value = now + ':' + newKey();
    storage.setItem(slot, value);
    if (storage.getItem(slot) !== value) throw new Error('retry key unavailable');
  }
  const [stamp, key, extra] = value.split(':');
  if (!Number.isSafeInteger(Number(stamp)) || !uuid.test(key) || extra !== undefined) throw new Error('invalid retry key');
  // Запоздалый ответ не должен удалить ключ следующей операции.
  const expire = () => {
    try {
      if (storage.getItem(slot) === value) storage.removeItem(slot);
    } catch { /* Уже подтвержденную операцию нельзя выдавать за неуспешную. */ }
  };
  const timer = window.setTimeout(expire, Math.min(ttl, Number(stamp) + ttl - now));
  return { key, settle: () => { window.clearTimeout(timer); expire(); } };
}

export async function retryTicket(kind: 'payment_add' | 'camp_refund', fields: unknown[]): Promise<RetryTicket> {
  const { data, error } = await supabase.auth.getSession();
  const actor = data.session?.user.id;
  if (error || !actor) throw new Error('no session');
  const bytes = new TextEncoder().encode(JSON.stringify([SUPABASE_URL, actor, kind, ...fields]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const slot = prefix + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  return navigator.locks ? navigator.locks.request(slot, () => reserve(slot)) : reserve(slot);
}
