import { tgApp } from './telegram';

// Параметр запуска Mini App: ссылка t.me/<бот клуба>?startapp=camp_<имя> (Issue #470, условие 62).
// Имя проверяется так же, как при сохранении в настройках сбора: 3-60 латинских букв и цифр, дефисы только между ними.
const CAMP = /^camp_([a-z0-9]+(?:-[a-z0-9]+)*)$/i;

export function campSlugFromStart(v: string | null | undefined): string | null {
  const m = typeof v === 'string' ? CAMP.exec(v) : null;
  const s = m ? m[1].toLowerCase() : null;
  return s && s.length >= 3 && s.length <= 60 ? s : null;
}

// Параметр лежит в Telegram.WebApp.initDataUnsafe.start_param, а в браузере Telegram Web еще и в адресе (tgWebAppStartParam)
function readRaw(): string | null {
  const fromApp = tgApp()?.initDataUnsafe?.start_param;
  if (fromApp) return fromApp;
  try {
    const q = new URLSearchParams(window.location.search).get('tgWebAppStartParam');
    if (q) return q;
    return new URLSearchParams(window.location.hash.replace(/^#/, '')).get('tgWebAppStartParam');
  } catch {
    return null;
  }
}

// Кнопка «Открыть приложение» под сообщением о записи открывает адрес с ?open=booking (docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md, О1).
// Тот же экран открывает и ссылка t.me/<бот клуба>?startapp=booking. Другие значения игнорируются.
// equipment — ссылка родителю на «Профиль → Экипировка» (docs/EQUIPMENT_LINK_ACCEPTANCE.md).
// link — кнопка «Привязать ребенка» под напоминанием (docs/LINK_REMINDER_ACCEPTANCE.md, Н8).
// Адрес не меняем: историей браузера управляет только src/nav (страж nav/guard.test.ts); как и ссылка на сбор,
// значение применяется один раз за запуск.
export type OpenTarget = 'booking' | 'equipment' | 'link';
export function openTargetFrom(v: string | null | undefined): OpenTarget | null {
  return v === 'booking' || v === 'equipment' || v === 'link' ? v : null;
}
function readOpen(): OpenTarget | null {
  try {
    const q = openTargetFrom(new URLSearchParams(window.location.search).get('open'));
    if (q) return q;
  } catch {
    // адрес без строки запроса
  }
  return openTargetFrom(readRaw());
}
// Один раз за запуск: после применения (или отказа) значение сбрасывается и экран повторно не открывается
let state: { slug: string | null; open: OpenTarget | null } | null = null;
const load = () => (state ??= { slug: campSlugFromStart(readRaw()), open: readOpen() });

export const peekCampSlug = (): string | null => load().slug;
export function takeCampSlug(): string | null {
  const s = load();
  const v = s.slug;
  s.slug = null;
  return v;
}
export const peekOpenTarget = (): OpenTarget | null => load().open;
export function takeOpenTarget(): OpenTarget | null {
  const s = load();
  const v = s.open;
  s.open = null;
  return v;
}
/** Открыта ссылка на создание клуба (new_<код>, 0446). Саму ссылку проверяет сервер по подписи Telegram. */
export const openedByNewClubLink = (): boolean => readRaw()?.startsWith('new_') === true;
/** Только для тестов. */
export const resetStartParam = () => { state = null; };
