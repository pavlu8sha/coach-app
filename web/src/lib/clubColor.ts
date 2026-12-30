import { supabase } from './supabase';
import { tgApp } from './telegram';
import { clubColorError } from '../ui/clubTheme';
import { setClubColor } from '../ui/telegram-theme';

// Цвет клуба (миграция 0385, docs/CLUB_THEME_ACCEPTANCE.md Ц12, Ц16–Ц18). Хранит его club_settings, все роли читают через club_brand_color().
// На устройстве запоминается вместе с владельцем: при повторном открытии приложение сразу в цвете клуба, а чужой цвет не показывается.
export const BRAND_COLOR_KEY = 'brand.color';
const STORE = 'ks-club-color';
interface Saved { uid: string; tg: number | null; color: string }

/** Проверенный код в нижнем регистре или null (стандартная тема). */
export const cleanColor = (v: unknown): string | null => (typeof v === 'string' && clubColorError(v) === null ? v.toLowerCase() : null);

function readSaved(): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Partial<Saved> | null;
    const color = cleanColor(v?.color);
    return v && typeof v.uid === 'string' && color ? { uid: v.uid, tg: typeof v.tg === 'number' ? v.tg : null, color } : null;
  } catch {
    return null;
  }
}
function writeSaved(v: Saved | null): void {
  try {
    if (v) localStorage.setItem(STORE, JSON.stringify(v));
    else localStorage.removeItem(STORE);
  } catch {
    /* хранилище недоступно: цвет придет с сервера */
  }
}
const telegramId = (): number | null => {
  const id = (tgApp()?.initDataUnsafe?.user as { id?: unknown } | undefined)?.id;
  return typeof id === 'number' ? id : null;
};

let uid: string | null = null;
let generation = 0; // ответ, начатый до выхода, смены пользователя или сохранения, не применяется

function show(color: string | null): void {
  if (uid) writeSaved(color ? { uid, tg: telegramId(), color } : null);
  setClubColor(color);
}

async function load(): Promise<void> {
  const g = generation;
  try {
    const { data, error } = await supabase.rpc('club_brand_color');
    if (g !== generation || error) return; // сбой или 0385 не применена: остается запомненный цвет или стандартная тема
    show(cleanColor(data));
  } catch {
    /* то же самое: цвет не мешает работе */
  }
}

/** Самое начало запуска в Telegram: владелец аккаунта известен до входа. */
export function restoreTelegramColor(): void {
  const saved = readSaved();
  const tg = telegramId();
  if (saved && tg !== null && saved.tg === tg) setClubColor(saved.color);
}

/** Пользователь известен: запомненный цвет, если он его, затем свежий с сервера. Повторный вызов для того же пользователя ничего не делает. */
export function clubColorUser(id: string): void {
  if (id === uid) return;
  generation += 1;
  uid = id;
  const saved = readSaved();
  const own = saved?.uid === id ? saved.color : null;
  if (!own) writeSaved(null);
  setClubColor(own);
  void load();
}

/** Вызывается до показа приложения, чтобы первый кадр был уже в цвете клуба. */
export async function restoreClubColor(): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const id = data.session?.user?.id;
    if (id) clubColorUser(id);
  } catch {
    /* вход проверяет сама загрузка приложения */
  }
}

/** Вход, выход и смена пользователя (App.tsx). */
export function clubColorAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  if (ev === 'SIGNED_OUT') {
    generation += 1;
    uid = null;
    writeSaved(null);
    setClubColor(null);
    return;
  }
  const id = session?.user?.id;
  if (id) clubColorUser(id);
}

// Отложенный ответ не должен менять тему другой сессии.
export function colorSession() {
  const start = generation;
  return () => generation === start;
}

/** После сохранения в «Настройках клуба»: перекрасить сразу. */
export function clubColorSaved(color: string | null): void {
  generation += 1;
  show(color);
}

/** Для тестов. */
export function resetClubColor(): void {
  generation += 1;
  uid = null;
  setClubColor(null);
}
