import { clubColorError } from '../ui/clubTheme';

// Личный выбор темы: «как в системе / Telegram», светлая или темная. Хранится только на устройстве.
export type ThemePref = 'auto' | 'light' | 'dark';
const KEY = 'ks-theme';

// Выбор, который не удалось сохранить в хранилище (#1290): действует до закрытия приложения,
// иначе подсвечен один режим, а применяется другой — из хранилища или «Авто».
let sessionPref: ThemePref | null = null;

export function getThemePref(): ThemePref {
  if (sessionPref) return sessionPref;
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto'; // хранилище недоступно (приватный режим и т.п.)
  }
}

export function saveThemePref(p: ThemePref): void {
  try {
    if (p === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
    sessionPref = null; // сохранено: дальше читаем из хранилища, как обычно
  } catch {
    sessionPref = p; // без хранилища выбор действует до закрытия приложения
  }
}

/** Для тестов: забыть несохраненный выбор текущего сеанса. */
export function resetThemeSession(): void {
  sessionPref = null;
}

// MyFCApp platform-owner cabinet preference, scoped to authenticated account and device.
const key = (accountId: string) => 'ks-myfcapp-owner-cabinet-color:v1:' + encodeURIComponent(accountId);
export function readCabinetColor(accountId: string): string | null {
  if (!accountId) return null;
  try {
    const value = localStorage.getItem(key(accountId));
    return value && !clubColorError(value) ? value.toLowerCase() : null;
  } catch { return null; }
}
export function saveCabinetColor(accountId: string, color: string | null): boolean {
  if (!accountId || color !== null && clubColorError(color)) return false;
  try {
    if (color === null) localStorage.removeItem(key(accountId));
    else localStorage.setItem(key(accountId), color.toLowerCase());
    return readCabinetColor(accountId) === (color?.toLowerCase() ?? null);
  } catch { return false; }
}
