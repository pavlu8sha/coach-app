/**
 * Язык интерфейса и перевод строк.
 *
 * Ключ перевода — сам русский текст: tr('Расписание'). Русский остается
 * языком по умолчанию; английский берется из словаря en.ts. Если перевода
 * нет, показывается русский текст (страж i18n.test.ts ловит пропуски на
 * переведенных экранах).
 *
 * Язык: английский, только если Telegram сообщил язык пользователя и он не
 * русский. В веб-версии и в тестах — русский. Для проверки можно открыть
 * приложение с ?lang=en или ?lang=ru или выбрать язык переключателем в
 * профиле (у тренера — в «Группе», у администратора — в «Еще»): выбор
 * запоминается на устройстве.
 */
import { currencySign } from '../lib/currency';
import { tgApp } from '../lib/telegram';
import { EN } from './en';

export type Lang = 'ru' | 'en';
export type Vars = Record<string, string | number | null | undefined>;

const KEY = 'ks.lang';
let forced: Lang | null = null;

const isLang = (x: unknown): x is Lang => x === 'ru' || x === 'en';

function stored(): Lang | null {
  try {
    const q = new URLSearchParams(window.location.search).get('lang');
    if (isLang(q)) {
      window.localStorage.setItem(KEY, q);
      return q;
    }
    const s = window.localStorage.getItem(KEY);
    return isLang(s) ? s : null;
  } catch {
    return null;
  }
}

/** Язык интерфейса для этого запуска. */
export function lang(): Lang {
  if (forced) return forced;
  const s = stored();
  if (s) return s;
  const code = tgApp()?.initDataUnsafe?.user?.language_code;
  return code && !code.startsWith('ru') ? 'en' : 'ru';
}

/**
 * Выбор языка в приложении (переключатель «Русский / English»): запоминается на
 * устройстве и перезапускает экран, чтобы все тексты, включая посчитанные при
 * загрузке, сменились сразу.
 */
/**
 * Перезапуск экрана по адресу. Не `location.replace`: в Telegram у адреса есть часть после `#`
 * (`#tgWebAppData…`), и replace на тот же адрес только переходит по якорю, без перезагрузки (Я15).
 */
export function relaunch(
  url: string,
  history: Pick<History, 'replaceState'> = window.history,
  location: Pick<Location, 'reload'> & Partial<Pick<Location, 'replace'>> = window.location,
): void {
  history.replaceState(null, '', url);
  location.reload();
}
export function setLang(l: Lang, open: (url: string) => void = u => relaunch(u)): void {
  try {
    window.localStorage.setItem(KEY, l);
  } catch {
    /* без хранилища выбор не запомнится */
  }
  // Перезапуск по тому же адресу без ?lang=, иначе ссылка с ?lang= перебила бы выбор.
  const url = new URL(window.location.href);
  url.searchParams.delete('lang');
  open(url.toString());
}

/** Только для тестов: принудительно включить язык (null — снять). */
export function setLangForTests(l: Lang | null): void {
  forced = l;
}

const fill = (s: string, vars?: Vars) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

/**
 * Перевод строки. Ключ — русский текст, подстановки в фигурных скобках: tr('Осталось {n} мест', { n }).
 * Знак ₾ в самом тексте («Сумма, ₾») заменяется знаком валюты клуба (0423); подстановки не меняются.
 */
export function tr(ru: string, vars?: Vars): string {
  const text = lang() === 'en' ? EN[ru] ?? ru : ru;
  return fill(text.includes('₾') ? text.replaceAll('₾', () => currencySign()) : text, vars);
}

/**
 * Число со словом: trn(n, ['игрок', 'игрока', 'игроков'], ['player', 'players']).
 * Возвращает только слово, без числа.
 */
export function trn(n: number, ru: [string, string, string], en: [string, string]): string {
  if (lang() === 'en') return Math.abs(n) === 1 ? en[0] : en[1];
  const a = Math.abs(n) % 100;
  const b = a % 10;
  return b === 1 && a !== 11 ? ru[0] : b >= 2 && b <= 4 && (a < 10 || a >= 20) ? ru[1] : ru[2];
}

/** Локаль для дат и чисел: ru-RU или en-GB (день перед месяцем, как привычно в клубе). */
export const locale = (): string => (lang() === 'en' ? 'en-GB' : 'ru-RU');
