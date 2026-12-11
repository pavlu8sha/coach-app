// Ключ операции для ручных записей Owner (#1023, миграция 0278): расход, расход из шаблона, начисление, выплата, прочее поступление.
// Правило как у платежей абонемента (paymentAdd.ts): один ключ на одно действие. Ключ живет в памяти, пока нет подтвержденного успеха:
// повтор тех же данных после ошибки сети или потери ответа уходит с тем же ключом, и сервер возвращает уже записанную операцию (duplicate)
// вместо второй. Другие данные получают новый ключ. После успеха ключ сбрасывается, следующая одинаковая операция будет самостоятельной.
// Хранится только в памяти (до 30 минут), браузерное хранилище не используется; при выходе и смене пользователя сбрасывается.
const TTL_MS = 30 * 60 * 1000;

interface Saved { sig: string; key: string; at: number }
const memory = new Map<string, Saved>();
let lastAuthUser: string | undefined;

const newKey = (): string => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** Ключ для этих данных в этой области (scope): прежний, если данные те же и он не просрочен; иначе новый. */
export function ownerRequestKey(scope: string, data: unknown): string {
  const sig = JSON.stringify(data);
  const s = memory.get(scope);
  if (s && s.sig === sig && Date.now() - s.at < TTL_MS) return s.key;
  const fresh = { sig, key: newKey(), at: Date.now() };
  memory.set(scope, fresh);
  return fresh.key;
}

/** Операция подтверждена сервером (в том числе duplicate): ключ забывается. */
export function clearOwnerRequestKey(scope: string): void { memory.delete(scope); }

/** Для тестов и смены пользователя. */
export function resetOwnerRequestKeys(): void { memory.clear(); lastAuthUser = undefined; }

/** Событие входа/выхода: при выходе и смене пользователя ключи забываются. */
export function ownerRequestKeysAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev === 'SIGNED_OUT' || (id && lastAuthUser && id !== lastAuthUser)) memory.clear();
  if (ev === 'SIGNED_OUT') lastAuthUser = undefined;
  else if (id) lastAuthUser = id;
}
