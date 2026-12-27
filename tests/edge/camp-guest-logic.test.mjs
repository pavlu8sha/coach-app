// Гостевая заявка на сбор в боте (0480, #1223): разбор ссылки и кнопок, тексты. Условия: docs/acceptance/camp-guest-web-0480.md (Г7, Г8, Г10).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGuestStart, parseGuestButton, guestOpenCalls, guestAnswerCalls } from '../../supabase/functions/tg-bot/camp-guest-logic.js';

const CODE = '0480c0de-0000-4000-8000-000000000001';
const APP = 'https://mini.test/';
const msg = text => ({ message: { chat: { id: 42, type: 'private' }, from: { id: 42 }, text } });
const cb = data => ({ callback_query: { id: 'q1', from: { id: 42 }, data, message: { message_id: 7, chat: { id: 42, type: 'private' } } } });
const DRAFT = { ok: true, state: 'draft', camp: 'Летний сбор', child: 'Тест Ребенок', tariff: 'Футболист', starts_on: '2099-01-03', ends_on: '2099-01-10' };

test('ссылка: только личный чат и только верный код', () => {
  assert.equal(parseGuestStart(msg(`/start cg_${CODE}`)), CODE);
  assert.equal(parseGuestStart(msg(`/start@kicksapp cg_${CODE}`)), CODE);
  for (const t of ['/start', '/start club_kick', '/start cg_', '/start cg_123', `/start cg_${CODE}0`, `cg_${CODE}`]) assert.equal(parseGuestStart(msg(t)), null, t);
  assert.equal(parseGuestStart({ message: { chat: { id: -1, type: 'group' }, text: `/start cg_${CODE}` } }), null);
  assert.equal(parseGuestStart({}), null);
});

test('кнопки: отправить и не отправлять, данные помещаются в 64 байта', () => {
  assert.deepEqual(parseGuestButton(cb(`cg:y:${CODE}`)), { code: CODE, send: true });
  assert.deepEqual(parseGuestButton(cb(`cg:n:${CODE}`)), { code: CODE, send: false });
  for (const d of ['next', `cg:x:${CODE}`, 'cg:y:1', undefined]) assert.equal(parseGuestButton(cb(d)), null);
  const group = cb(`cg:y:${CODE}`); group.callback_query.message.chat.type = 'group';
  assert.equal(parseGuestButton(group), null);
  const [c] = guestOpenCalls(42, CODE, DRAFT, APP);
  for (const row of c.body.reply_markup.inline_keyboard) for (const b of row) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
});

test('черновик: сбор, ребенок, тариф, даты и две кнопки; место не обещаем', () => {
  const [c, ...rest] = guestOpenCalls(42, CODE, DRAFT, APP);
  assert.equal(rest.length, 0);
  assert.equal(c.method, 'sendMessage');
  assert.equal(c.body.chat_id, 42);
  for (const s of ['Летний сбор', 'Тест Ребенок', 'Футболист', '03.01.2099', '10.01.2099', 'не бронирует место']) assert.ok(c.body.text.includes(s), s);
  assert.deepEqual(c.body.reply_markup.inline_keyboard, [[{ text: 'Отправить заявку', callback_data: `cg:y:${CODE}` }], [{ text: 'Не отправлять', callback_data: `cg:n:${CODE}` }]]);
});

test('статусы заявки, комментарий администратора и кнопка приложения', () => {
  const text = (state, note) => guestOpenCalls(42, CODE, { ok: true, state, camp: 'Летний сбор', child: 'Тест Ребенок', note }, APP)[0].body;
  assert.match(text('new').text, /на рассмотрении/);
  assert.match(text('approved', 'Ждем').text, /принята[\s\S]*Комментарий: Ждем/);
  assert.match(text('rejected').text, /отклонена/);
  assert.match(text('cancelled').text, /отменена/);
  assert.deepEqual(text('new').reply_markup.inline_keyboard, [[{ text: 'Открыть приложение', web_app: { url: APP } }]]);
});

test('отказы: у каждого кода свой текст, незнакомый код и сбой просят повторить', () => {
  const t = code => guestOpenCalls(42, CODE, { ok: false, code }, APP)[0].body.text;
  const all = ['expired', 'closed', 'full', 'taken', 'already', 'too_many', 'other_club', 'error'].map(t);
  assert.equal(new Set(all).size, all.length);
  assert.equal(t('что-то новое'), t('error'));
  assert.equal(guestOpenCalls(42, CODE, null, APP)[0].body.text, t('error'));
});

test('нажатие: сообщение с кнопками заменяется итогом', () => {
  const calls = guestAnswerCalls(cb('x').callback_query, { ok: true, state: 'new', camp: 'Летний сбор', child: 'Тест Ребенок' }, APP);
  assert.deepEqual(calls.map(c => c.method), ['answerCallbackQuery', 'editMessageText']);
  assert.equal(calls[1].body.message_id, 7);
  assert.match(calls[1].body.text, /Заявка отправлена/);
  const no = guestAnswerCalls(cb('x').callback_query, { ok: true, state: 'discarded' }, APP);
  assert.match(no[1].body.text, /не отправлена/);
  assert.equal(no[1].body.reply_markup, undefined);
});

test('нажатие: при сбое кнопки остаются, чтобы можно было повторить', () => {
  for (const r of [null, { ok: false, code: 'error' }, { ok: false, code: 'too_many' }]) {
    const calls = guestAnswerCalls(cb('x').callback_query, r, APP);
    assert.deepEqual(calls.map(c => c.method), ['answerCallbackQuery']);
    assert.equal(calls[0].body.show_alert, true);
    assert.ok(calls[0].body.text.length <= 200);
  }
});
