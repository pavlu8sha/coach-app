// Тема UI-kit внутри Telegram (docs/MINIAPP_UI_PLAN.md, решение 1: гибрид) и личный выбор темы (lib/theme.ts).
// Рекомендуемый вариант «гибрид»: светлая/темная — как в Telegram, фон и поверхности — из темы Telegram,
// основной цвет (кнопки, выбранные вкладки) — синий клуба, чтобы приложение узнавалось.

import { useSyncExternalStore } from 'react';
import { getThemePref } from '../lib/theme';
import { CLUB_TOKENS, clubColorError, clubTheme, type ClubTokens } from './clubTheme';

interface TgThemeApp {
  initData?: string;
  colorScheme?: 'light' | 'dark';
  themeParams?: Record<string, string | undefined>;
  setHeaderColor?: (c: string) => void;
  setBackgroundColor?: (c: string) => void;
  onEvent?: (e: 'themeChanged', cb: () => void) => void;
}

const app = (): TgThemeApp | null => {
  const tg = (window as unknown as { Telegram?: { WebApp?: TgThemeApp } }).Telegram?.WebApp;
  // The Telegram script can expose WebApp on an ordinary browser page as well.
  return tg?.initData ? tg : null;
};

export type ThemeMode = 'club' | 'telegram' | 'hybrid';

// Цвет клуба (docs/CLUB_THEME_ACCEPTANCE.md); null — стандартная тема, переменные tokens.css не перекрываются.
let clubColor: string | null = null;
let currentMode: ThemeMode = 'hybrid';

/** Задать цвет клуба #rrggbb и перекрасить приложение. null или неверный код — стандартная тема. */
export function setClubColor(color: string | null): void {
  clubColor = color && !clubColorError(color) ? color : null;
  applyTelegramTheme(currentMode);
}

// Кому важно, что тема или цвет сменились: главная кнопка Telegram и предпросмотр цвета
let version = 0;
let scheme: 'light' | 'dark' = 'light';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
/** Номер последней перекраски; меняется при смене темы и цвета клуба. */
export const useThemeVersion = (): number => useSyncExternalStore(subscribe, () => version, () => version);
/** Цвет клуба на экране сейчас; null — стандартный. */
export const useClubColor = (): string | null => useSyncExternalStore(subscribe, () => clubColor, () => clubColor);
/** Действующая тема экрана: светлая или темная. */
export const themeScheme = (): 'light' | 'dark' => scheme;
function painted(): void {
  version += 1;
  listeners.forEach(fn => fn());
}

function paintClub(next: 'light' | 'dark'): ClubTokens | null {
  scheme = next;
  const t = clubColor ? clubTheme(clubColor, scheme) : null;
  const { style } = document.documentElement;
  for (const n of CLUB_TOKENS) {
    if (t) style.setProperty(`--ks-${n}`, t[n]);
    else style.removeProperty(`--ks-${n}`);
  }
  return t;
}

// Вне Telegram «авто» — тема устройства: стили меняет media-запрос, а оттенки клуба пересчитываются здесь
let deviceWatched = false;
function deviceScheme(): 'light' | 'dark' {
  const q = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (q && !deviceWatched) {
    deviceWatched = true;
    q.addEventListener?.('change', () => applyTelegramTheme(currentMode));
  }
  return q?.matches ? 'dark' : 'light';
}

/** Применить тему UI-kit. club — только цвета клуба (светлая/темная по Telegram); telegram — полностью цвета Telegram;
 *  hybrid — фон из Telegram, основной цвет клуба. Вне Telegram «авто» — тема устройства. Личный выбор темы (lib/theme.ts) главнее. */
export function applyTelegramTheme(mode: ThemeMode = 'hybrid'): void {
  currentMode = mode;
  const tg = app();
  const root = document.documentElement;
  if (!tg) {
    // вне Telegram: «авто» — тема устройства (media-запрос в tokens.css), иначе выбранная
    const pref = getThemePref();
    if (pref === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', pref);
    paintClub(pref === 'auto' ? deviceScheme() : pref);
    painted();
    return;
  }
  const run = () => {
    const pref = getThemePref();
    const tgScheme = tg.colorScheme === 'dark' ? 'dark' : 'light';
    // свой выбор, отличный от схемы Telegram: цвета фона Telegram не подмешиваем, иначе темный фон под светлой темой
    const forced = pref !== 'auto' && pref !== tgScheme;
    root.setAttribute('data-theme', pref === 'auto' ? tgScheme : pref);
    const club = paintClub(pref === 'auto' ? tgScheme : pref);
    const p = tg.themeParams ?? {}; // старые клиенты могут не передать цвета
    const set = (v: string, val?: string) => (val ? root.style.setProperty(v, val) : root.style.removeProperty(v));
    const bg = mode === 'club' || forced ? undefined : p.secondary_bg_color || p.bg_color;
    const surface = mode === 'club' || forced ? undefined : p.bg_color;
    set('--ks-bg', bg || club?.bg);
    set('--ks-surface', surface || club?.surface);
    if (mode === 'telegram' && !forced) {
      set('--ks-text', p.text_color);
      set('--ks-text-muted', p.hint_color);
      set('--ks-primary', p.button_color);
      set('--ks-on-primary', p.button_text_color);
    }
    // Шапка и фон самого Telegram — в цвет фона приложения, без полосы другого цвета сверху
    const real = getComputedStyle(root).getPropertyValue('--ks-bg').trim();
    if (real) {
      try {
        tg.setHeaderColor?.(real);
        tg.setBackgroundColor?.(real);
      } catch {
        /* старые клиенты Telegram не поддерживают произвольный цвет — оставляем их цвет */
      }
    }
    painted();
  };
  run();
  if (!applied) {
    applied = true;
    tg.onEvent?.('themeChanged', () => applyTelegramTheme(mode));
  }
}
let applied = false;
