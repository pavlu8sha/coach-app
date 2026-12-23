import { botLink } from './clubProfile';

// Ссылка родителю на «Профиль → Экипировка» (docs/EQUIPMENT_LINK_ACCEPTANCE.md).
export const equipmentLink = (bot: string | null | undefined): string | null => botLink(bot, 'equipment');

// Новый родитель сначала выбирает роль и ждет, пока администратор подтвердит ребенка: параметр запуска к этому времени потерян.
// Поэтому намерение помним на устройстве до подтверждения (Э3). Запись принадлежит одному пользователю.
const KEY = 'ks.openEquipment';
const TTL = 30 * 24 * 60 * 60 * 1000;
interface Wanted { uid: string; until: number }
let memory: Wanted | null = null; // хранилище недоступно: помним до закрытия приложения

function read(): Wanted | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Wanted | null;
    if (v && typeof v.uid === 'string' && typeof v.until === 'number') return v;
  } catch {
    /* хранилище недоступно или запись испорчена */
  }
  return memory;
}

export function rememberEquipment(uid: string): void {
  memory = { uid, until: Date.now() + TTL };
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    /* останется в памяти */
  }
}

export function equipmentWanted(uid: string): boolean {
  const v = read();
  return v !== null && v.uid === uid && v.until > Date.now();
}

export function forgetEquipment(): void {
  memory = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* хранилище недоступно */
  }
}
