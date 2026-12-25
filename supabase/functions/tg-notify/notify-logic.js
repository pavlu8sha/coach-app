// Отправка уведомлений ботом: сборка вызова Bot API и разбор ответа Telegram. Чистые функции, без сети и секретов.

// Сообщения о записи на занятия (booking_family_notice, waitlist_notify): «Открыть приложение» ведет сразу
// в «Расписание» → «Запись на занятия» (docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md, О1). Остальные виды открывают главный экран.
const BOOKING_KIND = /^(booking_|waitlist_)/;
export const BOOKING_KINDS_EXTRA = ['first_wave_friday'];
export const OPEN_PARAM = 'open';

/** @param {unknown} kind  вид уведомления (notifications.kind)  @returns {boolean} */
export function isBookingKind(kind) {
  return typeof kind === 'string' && (BOOKING_KIND.test(kind) || BOOKING_KINDS_EXTRA.includes(kind));
}

// Напоминание о привязке ребенка (0441, docs/LINK_REMINDER_ACCEPTANCE.md, Н8): своя подпись кнопки и переход к поиску ребенка.
export const LINK_KIND = 'link_reminder';

/**
 * Адрес кнопки «Открыть приложение» для уведомления. Для записи на занятия добавляется ?open=booking;
 * Telegram сохраняет строку запроса и дописывает свои данные после #. Неверный адрес не трогаем.
 * @param {unknown} kind  @param {string} appUrl
 */
export function appUrlFor(kind, appUrl) {
  const target = isBookingKind(kind) ? 'booking' : kind === LINK_KIND ? 'link' : null;
  if (!target) return appUrl;
  try {
    const u = new URL(appUrl);
    u.searchParams.set(OPEN_PARAM, target);
    return u.toString();
  } catch {
    return appUrl;
  }
}

/**
 * Адрес приложения для кнопок общего бота клубов: с отметкой app=clubs на заставке нет эмблемы KicksApp
 * (docs/SHARED_BOT_SPLASH_ACCEPTANCE.md). Неверный адрес не трогаем.
 * @param {string} appUrl
 */
export function clubsAppUrl(appUrl) {
  try {
    const u = new URL(appUrl);
    u.searchParams.set('app', 'clubs');
    return u.toString();
  } catch {
    return appUrl;
  }
}

/**
 * @param {{telegram_id: number|string, text: string, buttons?: {text: string, data: string}[][] | null, kind?: string | null}} n
 * @param {string} appUrl  адрес Mini App (https)
 * buttons — кнопки ответа (например, «Будет» / «Не будет» у матча, миграция 0137; «Записаться» у «Открыта запись», 0293):
 * строки кнопок над «Открыть приложение». kind — вид уведомления: от него зависит, какой раздел откроет «Открыть приложение».
 */
export function buildCall(n, appUrl) {
  const rows = Array.isArray(n.buttons)
    ? n.buttons
        .filter(r => Array.isArray(r) && r.length > 0)
        .map(r => r.filter(b => b && typeof b.text === 'string' && typeof b.data === 'string' && b.data.length <= 64).map(b => ({ text: b.text, callback_data: b.data })))
        .filter(r => r.length > 0)
    : [];
  return {
    method: 'sendMessage',
    body: {
      chat_id: n.telegram_id,
      text: n.text,
      reply_markup: { inline_keyboard: [...rows, [{ text: n.kind === LINK_KIND ? 'Привязать ребенка' : 'Открыть приложение', web_app: { url: appUrlFor(n.kind, appUrl) } }]] },
    },
  };
}

/**
 * Что делать после ответа Bot API.
 * @param {number} status  HTTP-статус ответа
 * @param {string} bodyText  тело ответа (для описания ошибки)
 * @returns {{ok: boolean, giveUp: boolean, stop: boolean, error: string | null}}
 *   giveUp — больше не пытаться (бот заблокирован или пользователь не начинал диалог); stop — Telegram просит притормозить (429)
 */
export function classify(status, bodyText = '') {
  const text = String(bodyText).slice(0, 200);
  if (status >= 200 && status < 300) return { ok: true, giveUp: false, stop: false, error: null };
  if (status === 429) return { ok: false, giveUp: false, stop: true, error: `429 ${text}` };
  // 403: пользователь заблокировал бота или не запускал его; 400 «chat not found»: бот не знает такого чата
  if (status === 403 || (status === 400 && /chat not found|user is deactivated/i.test(text))) return { ok: false, giveUp: true, stop: false, error: `${status} ${text}` };
  return { ok: false, giveUp: false, stop: false, error: `${status} ${text}` };
}

// #1236 этап 2 (одна база; бот Kickstart и общий бот остальных клубов, docs/SECOND_CLUB_BOTS_ACCEPTANCE.md, Н1).
const botName = v => {
  const s = String(v ?? '').trim().replace(/^@/, '').toLowerCase();
  return /^[a-z][a-z0-9_]{3,31}$/.test(s) ? s : null;
};

/** Боты из секретов: Kickstart (TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME), общий (TELEGRAM_SHARED_BOT_TOKEN и _USERNAME вместе). */
export function notifyBotsFromEnv(get) {
  const out = [];
  const main = String(get('TELEGRAM_BOT_TOKEN') ?? '');
  if (main) out.push({ name: botName(get('TELEGRAM_BOT_USERNAME')), token: main });
  const shared = String(get('TELEGRAM_SHARED_BOT_TOKEN') ?? '');
  const sharedName = botName(get('TELEGRAM_SHARED_BOT_USERNAME'));
  if (shared && sharedName) out.push({ name: sharedName, token: shared, shared: true });
  return out;
}

/** Токен принадлежит общему боту клубов. */
export const isSharedToken = (token, bots) => bots.some(b => b.shared === true && b.token === token);

/** Выбирать ли бота по клубу получателя: только если у бота Kickstart задано имя (иначе всё как до этапа 2). */
export const perClubBots = bots => bots.some(b => b.name);

/**
 * Токен для получателя, чей клуб работает через бота recipientBot. Без имён ботов — токен Kickstart (как раньше).
 * Бот клуба не задан или его токена нет — null: сообщение не отправляется от чужого бота.
 */
export function tokenFor(recipientBot, bots) {
  if (!perClubBots(bots)) return bots[0]?.token ?? null;
  const want = botName(recipientBot);
  return (want && bots.find(b => b.name === want)?.token) || null;
}
