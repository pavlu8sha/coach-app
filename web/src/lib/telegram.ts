import { applyTelegramTheme } from '../ui/telegram-theme';
// Обертка над Telegram.WebApp (скрипт подключен в index.html). Вне Telegram window.Telegram.WebApp.initData пустой.
interface TgWebApp {
  initData: string;
  initDataUnsafe?: { user?: { language_code?: string; first_name?: string; last_name?: string; username?: string }; start_param?: string };
  isVersionAtLeast?(version: string): boolean;
  isVerticalSwipesEnabled?: boolean;
  disableVerticalSwipes?(): void;
  enableVerticalSwipes?(): void;
  ready(): void;
  expand(): void;
  themeParams: Record<string, string | undefined>;
  close?(): void;
  // Bot API 6.2+: стандартное подтверждение при закрытии приложения; на старых клиентах методов нет
  enableClosingConfirmation?(): void;
  disableClosingConfirmation?(): void;
  isVersionAtLeast?(version: string): boolean;
  HapticFeedback?: { selectionChanged?(): void; notificationOccurred?(type: 'success' | 'error'): void };
  BackButton?: TgButton;
  MainButton?: TgMainButton;
  // Bot API 8.0+: ярлык на экран «Домой»; на старых клиентах методов нет
  // Открывает ссылку во внешнем браузере; работает и после ожидания ответа сервера, в отличие от window.open
  openLink?(url: string, options?: { try_instant_view?: boolean }): void;
  // Открывает ссылку t.me внутри Telegram (чат с пользователем по нику)
  openTelegramLink?(url: string): void;
  addToHomeScreen?(): void;
  checkHomeScreenStatus?(cb: (status: HomeScreenStatus) => void): void;
}
export type HomeScreenStatus = 'unsupported' | 'unknown' | 'added' | 'missed';
interface TgButton {
  show(): void;
  hide(): void;
  onClick(cb: () => void): void;
  offClick(cb: () => void): void;
}
interface TgMainButton extends TgButton {
  setText(t: string): void;
  /** Bot API 6.0+: цвета кнопки; на старых клиентах метода нет. */
  setParams?(p: { color?: string; text_color?: string }): void;
  enable(): void;
  disable(): void;
  showProgress(leaveActive?: boolean): void;
  hideProgress(): void;
}
declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

export const tgApp = (): TgWebApp | null => window.Telegram?.WebApp ?? null;

/** Подписанные данные запуска; null, если страница открыта не из Telegram. */
export const initData = (): string | null => {
  const d = tgApp()?.initData;
  return d ? d : null;
};

/** Сообщить Telegram, что страница готова, раскрыть на весь экран и перенять цвета темы. */
export function prepareTelegram(): void {
  const app = tgApp();
  if (!app) return applyTelegramTheme('hybrid'); // вне Telegram — только выбранная тема
  app.ready();
  app.expand();
  // Решение владельца 2026-10-23: гибрид — светлая/темная и фон из Telegram, основной цвет — синий клуба
  applyTelegramTheme('hybrid');
}

/** Открыто ли приложение внутри Telegram: только тогда доступны нативные кнопки. */
export const inTelegram = (): boolean => Boolean(initData());

/** Bot API 6.1+: нативный короткий отклик. Не является частью успеха действия. */
export function telegramHaptic(kind: 'selection' | 'success' | 'error'): void {
  try {
    const app = tgApp();
    if (!app?.initData || app.isVersionAtLeast?.('6.1') === false) return;
    if (kind === 'selection') app.HapticFeedback?.selectionChanged?.();
    else app.HapticFeedback?.notificationOccurred?.(kind);
  } catch { /* Старые клиенты не должны прерывать действие. */ }
}

/** Имя пользователя из Telegram (видно только ему самому); null вне Telegram. */
export const telegramName = (): string | null => {
  const u = tgApp()?.initDataUnsafe?.user;
  const n = [u?.first_name, u?.last_name].filter(Boolean).join(' ');
  return n || null;
};

/** Закрыть Mini App (вне Telegram — перезагрузить страницу). */
export const closeApp = (): void => {
  const app = tgApp();
  if (inTelegram() && app?.close) app.close();
  else location.reload();
};

/** Можно ли предложить ярлык на экран «Домой»: только в Telegram с поддержкой и если ярлыка еще нет. */
export function homeScreenOffer(): Promise<boolean> {
  const app = tgApp();
  if (!inTelegram() || !app?.addToHomeScreen || !app.checkHomeScreenStatus) return Promise.resolve(false);
  return new Promise(res => {
    const t = setTimeout(() => res(false), 1500); // клиент мог не ответить
    app.checkHomeScreenStatus!(st => { clearTimeout(t); res(st === 'unknown' || st === 'missed'); });
  });
}

/** Показать системное предложение добавить приложение на экран «Домой». */
export const addToHomeScreen = (): void => tgApp()?.addToHomeScreen?.();
