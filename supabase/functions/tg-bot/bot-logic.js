// Сообщения бота клуба: /start → приветствие с кнопкой «Далее» → что важно знать, «Наш канал» и «Открыть приложение».
// Название клуба и канал берутся из паспорта клуба (#1236, 1в); без паспорта тексты нейтральные.
// Чистая функция: принимает update Telegram, возвращает список вызовов Bot API. Сеть и секреты — в index.ts.

import { bookMenuButton } from './booking-logic.js';

const httpsUrl = v => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v.trim()) ? v.trim() : null);
const text = v => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Паспорт клуба из строки rpc/club_profile_by_bot (0361): название, короткое название, канал. null — паспорта нет. */
export function clubFromRow(row) {
  if (!row || typeof row.club_id !== 'string' || !text(row.title)) return null;
  return { title: text(row.title), shortTitle: text(row.short_title), channelUrl: httpsUrl(row.channel_url) };
}

/** Приветствие /start. Без паспорта клуб не называется (#1236: новой установке ничего от другого клуба). */
export function welcomeText(club) {
  return [
    club ? `Добро пожаловать в ${club.title} ⚽` : 'Добро пожаловать ⚽',
    '',
    'Мы сделали это приложение, чтобы у родителей, детей и тренеров клуба всё самое важное было в одном месте.',
    '',
    'Здесь вы найдёте:',
    '',
    '▸ Расписание тренировок всех групп и ближайшие матчи',
    '▸ Результаты матчей и рейтинговые баллы ребёнка',
    '▸ Посещаемость тренировок',
    '▸ Оплату занятий по месяцам',
    '▸ Для тренеров: отметки посещаемости, состав и счёт матчей, баллы группы',
    '',
    'Мы только в начале пути и развиваем приложение вместе с вами. Каждый отзыв делает его лучше.',
  ].join('\n');
}

/** «Перед началом». Строки про канал только если у клуба есть канал. */
export function beforeStartText(club) {
  const channel = Boolean(club?.channelUrl);
  return [
    'Перед началом, пожалуйста, обратите внимание:',
    '',
    '▸ При первом входе выберите статус: родитель, тренер, ребёнок или гость. Его можно сменить позже',
    '',
    '▸ Родителю нужно найти ребёнка по фамилии и имени, как они записаны в клубе. Администратор подтвердит, что это ваш ребёнок, и откроются баллы, расписание и оплата',
    '',
    '▸ Тренера группы назначает администратор: напишите ему после первого входа',
    '',
    channel
      ? '▸ Вопросы и предложения пишите администратору клуба или в наш канал: мы читаем каждое сообщение'
      : '▸ Вопросы и предложения пишите администратору клуба: мы читаем каждое сообщение',
    '',
    channel ? 'Приложение обновляется регулярно, следите за новостями на канале.' : 'Приложение обновляется регулярно.',
    '',
    'Нажмите кнопку ниже, чтобы открыть приложение.',
  ].join('\n');
}

export const HINT = 'Всё находится в приложении. Нажмите кнопку ниже, чтобы открыть его.';

const INVITE_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/**
 * Приглашение клуба в общий бот (#1236 этап 2, Н3): «/start club_<код>» или кнопка «Далее» с кодом (next:<код>).
 * @returns {string | null}  параметр запуска «club_<код>» или null
 */
export function startPayload(update) {
  const text = update?.message?.text;
  if (typeof text === 'string') {
    const m = /^\/start(?:@\w+)?\s+club_(\S+)\s*$/.exec(text);
    return m && INVITE_RE.test(m[1]) ? `club_${m[1]}` : null;
  }
  const data = update?.callback_query?.data;
  const m = typeof data === 'string' ? /^next:(.+)$/.exec(data) : null;
  return m && INVITE_RE.test(m[1]) ? `club_${m[1]}` : null;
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
 * @param {object} update  update от Telegram  @param {string} appUrl  адрес Mini App (https)
 * @param {ReturnType<typeof clubFromRow>} [club]  паспорт клуба (null — нейтральные тексты)
 * @param {{shared?: boolean, lookupFailed?: boolean, invite?: {bot: string, code: string} | null}} [opts]  приглашение в общий бот: «Открыть приложение» ведёт
 *   по ссылке t.me/<бот>?startapp=club_<код> (подписанный параметр запуска — по нему вход выбирает клуб), «Далее» несёт код
 */
export function route(update, appUrl, club = null, opts = {}) {
  const inv = opts.invite && INVITE_RE.test(opts.invite.code) ? opts.invite : null;
  const openApp = inv
    ? { text: 'Открыть приложение', url: `https://t.me/${inv.bot}?startapp=club_${inv.code}` }
    : { text: 'Открыть приложение', web_app: { url: appUrl } };
  // Unknown visitors of the shared bot can explore the demo without a club.
  if (opts.shared && !club) {
    const message = update?.message;
    const callback = update?.callback_query;
    const chat = message?.chat ?? callback?.message?.chat;
    const plainStart = /^\/(?:start|booking)(?:@\w+)?\s*$/i.test(message?.text ?? '');
    const payload = startPayload(update);
    if (opts.lookupFailed && chat?.type === 'private' && (plainStart || payload || callback?.data === 'next')) {
      return [
        ...(callback ? [{ method: 'answerCallbackQuery', body: { callback_query_id: callback.id } }] : []),
        { method: 'sendMessage', body: { chat_id: chat.id,
          text: 'Не удалось проверить клуб. Повторите вход через несколько секунд.',
          reply_markup: { inline_keyboard: [[{ text: 'Повторить вход', callback_data: payload ? 'next:' + payload.slice('club_'.length) : 'next' }]] } } },
      ];
    }
    if (chat?.type === 'private' && (plainStart || callback?.data === 'next')) {
      return [
        ...(callback ? [{ method: 'answerCallbackQuery', body: { callback_query_id: callback.id } }] : []),
        { method: 'sendMessage', body: { chat_id: chat.id,
          text: 'Добро пожаловать в MyFCApp! ⚽\n\nПосмотрите демоверсию или подготовьте заявку на подключение клуба. Для входа в свой клуб откройте приглашение от его администратора.',
          reply_markup: { inline_keyboard: [[openApp]] } } },
      ];
    }
  }
  const msg = update?.message;
  if (msg && msg.chat?.type === 'private' && typeof msg.text === 'string') {
    if (/^\/start(@\w+)?(\s|$)/.test(msg.text)) {
      return [{ method: 'sendMessage', body: { chat_id: msg.chat.id, text: welcomeText(club), reply_markup: { inline_keyboard: [[{ text: 'Далее ➡️', callback_data: inv ? `next:${inv.code}` : 'next' }]] } } }];
    }
    return [{ method: 'sendMessage', body: { chat_id: msg.chat.id, text: HINT, reply_markup: { inline_keyboard: [[openApp], [bookMenuButton()]] } } }];
  }
  const cb = update?.callback_query;
  if (cb && (cb.data === 'next' || /^next:/.test(cb.data ?? '')) && cb.message?.chat?.type === 'private') {
    return [
      { method: 'answerCallbackQuery', body: { callback_query_id: cb.id } },
      { method: 'sendMessage', body: { chat_id: cb.message.chat.id, text: beforeStartText(club), reply_markup: { inline_keyboard: [...(club?.channelUrl ? [[{ text: 'Наш канал', url: club.channelUrl }]] : []), [openApp], [bookMenuButton()]] } } },
    ];
  }
  if (cb) return [{ method: 'answerCallbackQuery', body: { callback_query_id: cb.id } }];
  return [];
}
