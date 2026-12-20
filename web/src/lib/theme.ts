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
