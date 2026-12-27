import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCall, classify, clubsAppUrl } from '../../supabase/functions/tg-notify/notify-logic.js';

test('сообщение уходит в нужный чат с кнопкой «Открыть приложение»', () => {
  const c = buildCall({ telegram_id: 123, text: 'Привет' }, 'https://app.example/');
  assert.equal(c.method, 'sendMessage');
  assert.equal(c.body.chat_id, 123);
  assert.equal(c.body.text, 'Привет');
  assert.deepEqual(c.body.reply_markup.inline_keyboard[0][0], { text: 'Открыть приложение', web_app: { url: 'https://app.example/' } });
});

test('успешный ответ', () => {
  assert.deepEqual(classify(200), { ok: true, giveUp: false, stop: false, error: null });
});

test('бот заблокирован или чат неизвестен: больше не пытаться', () => {
  assert.equal(classify(403, '{"description":"Forbidden: bot was blocked by the user"}').giveUp, true);
  assert.equal(classify(400, '{"description":"Bad Request: chat not found"}').giveUp, true);
  assert.equal(classify(400, '{"description":"Bad Request: user is deactivated"}').giveUp, true);
});

test('лимит Telegram: притормозить, но не закрывать сообщение', () => {
  const r = classify(429, '{"parameters":{"retry_after":5}}');
  assert.deepEqual([r.ok, r.giveUp, r.stop], [false, false, true]);
});

test('прочие ошибки: повторить позже', () => {
  assert.deepEqual([classify(500, 'oops').ok, classify(500, 'oops').giveUp, classify(500, 'oops').stop], [false, false, false]);
  assert.equal(classify(400, 'Bad Request: message text is empty').giveUp, false);
});

test('текст ошибки обрезается', () => {
  assert.ok(classify(500, 'x'.repeat(1000)).error.length < 260);
});

// docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md, О1–О3: «Открыть приложение» у сообщений о записи ведет в «Запись на занятия»
import { appUrlFor, isBookingKind } from '../../supabase/functions/tg-notify/notify-logic.js';

test('О1. сообщения о записи: «Открыть приложение» с ?open=booking', () => {
  for (const kind of ['booking_open', 'booking_extra_invite', 'booking_confirm', 'booking_auto', 'booking_changed', 'booking_cancelled', 'waitlist_offer', 'waitlist_moved', 'first_wave_friday']) {
    assert.equal(isBookingKind(kind), true, kind);
    const c = buildCall({ telegram_id: 1, text: 'x', kind }, 'https://app.example/');
    assert.equal(c.body.reply_markup.inline_keyboard.at(-1)[0].web_app.url, 'https://app.example/?open=booking', kind);
  }
});

test('О2. остальные виды и неизвестный вид: адрес приложения без изменений', () => {
  for (const kind of ['rsvp_invite', 'payment', 'debt_reminder', 'camp_broadcast_info', 'link_decided', 'bookings', '', null, undefined, 5]) {
    assert.equal(isBookingKind(kind), false, String(kind));
    assert.equal(buildCall({ telegram_id: 1, text: 'x', kind }, 'https://app.example/').body.reply_markup.inline_keyboard.at(-1)[0].web_app.url, 'https://app.example/');
  }
});

test('О3. адрес со своей строкой запроса сохраняется, неверный адрес не трогается', () => {
  assert.equal(appUrlFor('booking_open', 'https://app.example/path?x=1'), 'https://app.example/path?x=1&open=booking');
  assert.equal(appUrlFor('booking_open', 'https://app.example/?open=home'), 'https://app.example/?open=booking');
  assert.equal(appUrlFor('booking_open', 'не адрес'), 'не адрес');
});

test('О4. кнопка «Записаться» из базы стоит над «Открыть приложение»', () => {
  const S = '0b9d3f2e-7a51-4c3e-9f10-2d6b8e4a1c77';
  const c = buildCall({ telegram_id: 1, text: 'Открыта запись', kind: 'booking_open', buttons: [[{ text: 'Записаться', data: `bs:${S}` }]] }, 'https://app.example/');
  assert.deepEqual(c.body.reply_markup.inline_keyboard, [
    [{ text: 'Записаться', callback_data: `bs:${S}` }],
    [{ text: 'Открыть приложение', web_app: { url: 'https://app.example/?open=booking' } }],
  ]);
});

// docs/LINK_REMINDER_ACCEPTANCE.md, Н8: напоминание о привязке ребенка
test('link_reminder: кнопка «Привязать ребенка» с ?open=link, данных о ребенке в адресе нет', () => {
  const c = buildCall({ telegram_id: 1, text: 'x', kind: 'link_reminder' }, 'https://app.example/');
  assert.deepEqual(c.body.reply_markup.inline_keyboard, [[{ text: 'Привязать ребенка', web_app: { url: 'https://app.example/?open=link' } }]]);
  assert.equal(isBookingKind('link_reminder'), false);
});

test('З4: отметка общего бота сохраняется вместе с разделом', () => {
  const app = clubsAppUrl('https://app.example/');
  assert.equal(app, 'https://app.example/?app=clubs');
  const url = kind => new URL(buildCall({ telegram_id: 1, text: 'x', kind }, app).body.reply_markup.inline_keyboard.at(-1)[0].web_app.url);
  for (const [kind, open] of [['booking_open', 'booking'], ['link_reminder', 'link'], ['other', null]]) {
    assert.equal(url(kind).searchParams.get('app'), 'clubs');
    assert.equal(url(kind).searchParams.get('open'), open);
  }
  assert.equal(clubsAppUrl('не адрес'), 'не адрес');
});
