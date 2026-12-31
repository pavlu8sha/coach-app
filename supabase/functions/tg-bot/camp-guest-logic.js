// Подтверждение гостевой заявки на сбор (0480, #1223): форма на странице сбора дает ссылку t.me/<бот>?start=cg_<код>.
// Чистые функции: разбор ссылки и кнопок, тексты. Что можно и чья это заявка, решает база (camp_guest_*_by_telegram).

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const START = new RegExp(`^/start(?:@\\w+)?\\s+cg_(${UUID})\\s*$`);
const BUTTON = new RegExp(`^cg:([yn]):(${UUID})$`);

/** @param {any} update  @returns {string | null} код из ссылки формы */
export function parseGuestStart(update) {
  const m = update?.message;
  return m?.chat?.type === 'private' && typeof m.text === 'string' ? (START.exec(m.text)?.[1] ?? null) : null;
}

/** @param {any} update  @returns {{code: string, send: boolean} | null} */
export function parseGuestButton(update) {
  const q = update?.callback_query;
  const m = q?.message?.chat?.type === 'private' && typeof q.data === 'string' ? BUTTON.exec(q.data) : null;
  return m ? { code: m[2], send: m[1] === 'y' } : null;
}

const FAIL = {
  expired: 'Ссылка больше не действует. Заполните форму на странице сбора еще раз.',
  closed: 'Прием заявок на этот сбор закрыт.',
  full: 'На этом сборе сейчас нет мест.',
  taken: 'Эту заявку уже отправили из другого аккаунта Telegram.',
  already: 'Заявка на этого ребенка уже есть. Если ее отправляли не вы, напишите администратору клуба.',
  too_many: 'Слишком много заявок. Попробуйте позже.',
  other_club: 'Ваш аккаунт относится к другому клубу. Напишите администратору клуба, который проводит сбор.',
};
const ERROR = 'Не получилось. Попробуйте еще раз через минуту.';
const RETRY = new Set(['too_many', 'error']);

const day = d => (typeof d === 'string' ? d.slice(0, 10).split('-').reverse().join('.') : '');
const failText = r => FAIL[r?.code] ?? ERROR;

/** Текст и кнопки для отправленной заявки. */
function sent(r, appUrl, head) {
  const lines = [`Сбор «${r.camp}», ${r.child}.`, '', head];
  if (r.note) lines.push(`Комментарий: ${r.note}`);
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: [[{ text: 'Открыть приложение', web_app: { url: appUrl } }]] } };
}
const STATE = {
  new: 'Заявка на рассмотрении у администратора. Место еще не забронировано.',
  approved: 'Заявка принята. Запись и документы сбора в приложении.',
  rejected: 'Заявка отклонена.',
  cancelled: 'Заявка была принята, но запись на сбор отменена.',
};

/** Ответ на ссылку. @param {any} r ответ camp_guest_open_by_telegram (null: сбой) */
export function guestOpenCalls(chatId, code, r, appUrl) {
  if (!r?.ok) return [{ method: 'sendMessage', body: { chat_id: chatId, text: failText(r) } }];
  if (r.state !== 'draft') return [{ method: 'sendMessage', body: { chat_id: chatId, ...sent(r, appUrl, STATE[r.state] ?? STATE.new) } }];
  const text = [
    'Заявка на сбор',
    '',
    `Сбор: ${r.camp}, ${day(r.starts_on)} – ${day(r.ends_on)}`,
    `Ребенок: ${r.child}`,
    `Тариф: ${r.tariff}`,
    '',
    'Проверьте и отправьте заявку администратору клуба. Заявка не бронирует место: решение принимает администратор. Ответ будет виден здесь по этой же ссылке и в приложении.',
  ].join('\n');
  return [{ method: 'sendMessage', body: { chat_id: chatId, text, reply_markup: { inline_keyboard: [
    [{ text: 'Отправить заявку', callback_data: `cg:y:${code}` }], [{ text: 'Не отправлять', callback_data: `cg:n:${code}` }]] } } }];
}

/** Ответ на кнопку. Временный отказ оставляет кнопки, остальное заменяет сообщение итогом. @param {any} q callback_query */
export function guestAnswerCalls(q, r, appUrl) {
  if (!r?.ok && (!FAIL[r?.code] || RETRY.has(r.code))) {
    return [{ method: 'answerCallbackQuery', body: { callback_query_id: q.id, text: failText(r), show_alert: true } }];
  }
  const body = !r.ok ? { text: failText(r) }
    : r.state === 'discarded' ? { text: 'Заявка не отправлена, данные формы удалены.' }
    : sent(r, appUrl, r.state === 'new' ? `Заявка отправлена. ${STATE.new}` : STATE[r.state] ?? STATE.new);
  return [
    { method: 'answerCallbackQuery', body: { callback_query_id: q.id } },
    { method: 'editMessageText', body: { chat_id: q.message.chat.id, message_id: q.message.message_id, ...body } },
  ];
}
