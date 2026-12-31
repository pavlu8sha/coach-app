import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { route, welcomeText, beforeStartText, clubFromRow } from '../../supabase/functions/tg-bot/bot-logic.js';

import { withLeadButton } from '../../supabase/functions/tg-bot/lead-logic.js';

const APP = 'https://example.pages.dev/';
const priv = { id: 7, type: 'private' };

// Паспорт Kickstart, как его возвращает rpc/club_profile после 0359 и 0360
const KS_ROW = {
  club_id: '00000000-0000-0000-0000-000000000001', title: 'FC KickStart Tbilisi', short_title: 'FC KickStart',
  channel_url: 'https://t.me/fc_kickstart_tbs', admin_chat_url: 'https://t.me/fc_kickstart_tbs_admin',
  installment_chat_url: 'https://t.me/coach_siordia', branches: [],
};
const KS = clubFromRow(KS_ROW);
const B = clubFromRow({ club_id: 'b', title: 'Академия Б', short_title: null, channel_url: 'https://t.me/academy_b' });
const NOCHAN = clubFromRow({ club_id: 'c', title: 'Клуб без канала', channel_url: null });

// Тексты, которые бот Kickstart отправлял до паспорта (В6: слово в слово)
const KS_WELCOME_BEFORE = [
  'Добро пожаловать в FC KickStart Tbilisi ⚽', '',
  'Мы сделали это приложение, чтобы у родителей, детей и тренеров клуба всё самое важное было в одном месте.', '',
  'Здесь вы найдёте:', '',
  '▸ Расписание тренировок всех групп и ближайшие матчи',
  '▸ Результаты матчей и рейтинговые баллы ребёнка',
  '▸ Посещаемость тренировок',
  '▸ Оплату занятий по месяцам',
  '▸ Для тренеров: отметки посещаемости, состав и счёт матчей, баллы группы', '',
  'Мы только в начале пути и развиваем приложение вместе с вами. Каждый отзыв делает его лучше.',
].join('\n');
const KS_BEFORE_START_BEFORE = [
  'Перед началом, пожалуйста, обратите внимание:', '',
  '▸ При первом входе выберите статус: родитель, тренер, ребёнок или гость. Его можно сменить позже', '',
  '▸ Родителю нужно найти ребёнка по фамилии и имени, как они записаны в клубе. Администратор подтвердит, что это ваш ребёнок, и откроются баллы, расписание и оплата', '',
  '▸ Тренера группы назначает администратор: напишите ему после первого входа', '',
  '▸ Вопросы и предложения пишите администратору клуба или в наш канал: мы читаем каждое сообщение', '',
  'Приложение обновляется регулярно, следите за новостями на канале.', '',
  'Нажмите кнопку ниже, чтобы открыть приложение.',
].join('\n');

const next = (club) => route({ callback_query: { id: 'q1', data: 'next', message: { chat: priv } } }, APP, club);

test('В6: Kickstart — приветствие и «Перед началом» слово в слово, кнопка канала прежняя', () => {
  assert.equal(welcomeText(KS), KS_WELCOME_BEFORE);
  assert.equal(beforeStartText(KS), KS_BEFORE_START_BEFORE);
  const [c] = route({ message: { chat: priv, text: '/start' } }, APP, KS);
  assert.equal(c.body.text, KS_WELCOME_BEFORE);
  const calls = next(KS);
  assert.equal(calls[1].body.text, KS_BEFORE_START_BEFORE);
  assert.deepEqual(calls[1].body.reply_markup.inline_keyboard[0], [{ text: 'Наш канал', url: 'https://t.me/fc_kickstart_tbs' }]);
  assert.deepEqual(calls[1].body.reply_markup.inline_keyboard[1][0].web_app, { url: APP });
});

test('В2: приветствие называет клуб из паспорта; без паспорта — нейтральное', () => {
  assert.ok(welcomeText(B).startsWith('Добро пожаловать в Академия Б ⚽\n'));
  assert.ok(welcomeText(null).startsWith('Добро пожаловать ⚽\n'));
  assert.equal(route({ message: { chat: priv, text: '/start' } }, APP, null)[0].body.text, welcomeText(null));
  assert.equal(route({ message: { chat: priv, text: '/start' } }, APP)[0].body.text, welcomeText(null));
});

test('В3: кнопка «Наш канал» — ссылка паспорта; без канала кнопки и упоминаний канала нет', () => {
  assert.deepEqual(next(B)[1].body.reply_markup.inline_keyboard[0], [{ text: 'Наш канал', url: 'https://t.me/academy_b' }]);
  for (const club of [NOCHAN, null]) {
    const calls = next(club);
    const rows = calls[1].body.reply_markup.inline_keyboard;
    assert.ok(rows.every(r => r.every(b => !b.url)), 'нет кнопок-ссылок');
    assert.deepEqual(rows[0][0].web_app, { url: APP });
    const t = calls[1].body.text;
    assert.ok(!/канал/i.test(t), t);
    assert.ok(t.includes('▸ Вопросы и предложения пишите администратору клуба: мы читаем каждое сообщение'));
    assert.ok(t.includes('\nПриложение обновляется регулярно.\n'));
  }
});

test('В5: ссылка канала только https; мусор в паспорте — как пустой паспорт', () => {
  assert.equal(clubFromRow({ club_id: 'x', title: 'X', channel_url: 'javascript:alert(1)' }).channelUrl, null);
  assert.equal(clubFromRow({ club_id: 'x', title: 'X', channel_url: 'http://t.me/x' }).channelUrl, null);
  assert.equal(clubFromRow(null), null);
  assert.equal(clubFromRow({ club_id: 'x', title: '  ' }), null);
  assert.equal(clubFromRow({ title: 'X' }), null);
  assert.equal(clubFromRow({ club_id: 'x', title: ' Клуб ', short_title: ' ' }).shortTitle, null);
  assert.equal(clubFromRow({ club_id: 'x', title: ' Клуб ' }).title, 'Клуб');
});

test('В5: в исходниках tg-bot нет названия и ссылок Kickstart', () => {
  const dir = new URL('../../supabase/functions/tg-bot/', import.meta.url);
  for (const f of readdirSync(dir).filter(n => /\.(js|ts)$/.test(n))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/kick ?start|fc_kickstart|coach_siordia/i.test(src), f);
  }
});

test('/start с параметром и с именем бота', () => {
  assert.equal(route({ message: { chat: priv, text: '/start abc' } }, APP, KS)[0].body.text, KS_WELCOME_BEFORE);
  assert.equal(route({ message: { chat: priv, text: '/start@kicksapp_bot' } }, APP, KS)[0].body.text, KS_WELCOME_BEFORE);
  assert.deepEqual(route({ message: { chat: priv, text: '/start' } }, APP, KS)[0].body.reply_markup.inline_keyboard, [[{ text: 'Далее ➡️', callback_data: 'next' }]]);
});
test('«Далее»: ответ на нажатие', () => {
  const calls = next(KS);
  assert.equal(calls[0].method, 'answerCallbackQuery');
  assert.equal(calls[0].body.callback_query_id, 'q1');
  assert.equal(calls[1].body.text, beforeStartText(KS));
  const rows = calls[1].body.reply_markup.inline_keyboard;
  assert.equal(rows[0][0].url, 'https://t.me/fc_kickstart_tbs');
  assert.deepEqual(rows[1][0].web_app, { url: APP });
  const menu = withLeadButton(calls, beforeStartText(KS))[1].body.reply_markup.inline_keyboard.flat();
  assert.deepEqual(menu, [
    { text: 'Наш канал', url: 'https://t.me/fc_kickstart_tbs' },
    { text: 'Открыть приложение', web_app: { url: APP } },
    { text: 'Индивидуальные и вратарские', callback_data: 'bk' },
    { text: 'Заявка на пробную тренировку', callback_data: 'want' },
  ]);
});
test('другой текст: подсказка с кнопкой приложения', () => {
  const [c] = route({ message: { chat: priv, text: 'привет' } }, APP, KS);
  assert.deepEqual(c.body.reply_markup.inline_keyboard[0][0].web_app, { url: APP });
  assert.deepEqual(c.body.reply_markup.inline_keyboard[1][0], { text: 'Индивидуальные и вратарские', callback_data: 'bk' });
});
test('группы и прочие обновления игнорируются', () => {
  assert.deepEqual(route({ message: { chat: { id: 1, type: 'group' }, text: '/start' } }, APP, KS), []);
  assert.deepEqual(route({ edited_message: {} }, APP, KS), []);
  assert.deepEqual(route({}, APP, KS), []);
});
test('чужая callback-кнопка только снимает «часики»', () => {
  const calls = route({ callback_query: { id: 'q2', data: 'other', message: { chat: priv } } }, APP, KS);
  assert.deepEqual(calls, [{ method: 'answerCallbackQuery', body: { callback_query_id: 'q2' } }]);
});
test('тексты помещаются в лимит Telegram (4096), в том числе с длинным названием', () => {
  const long = clubFromRow({ club_id: 'l', title: 'Я'.repeat(80), channel_url: 'https://t.me/x' });
  for (const c of [KS, long, null]) assert.ok(welcomeText(c).length < 4096 && beforeStartText(c).length < 4096);
});
test('правки редактора: «статус», «Тренера группы», «на канале»; без слова «роль»', () => {
  const t = beforeStartText(KS);
  assert.ok(t.includes('выберите статус: родитель, тренер, ребёнок или гость. Его можно сменить позже'));
  assert.ok(t.includes('Тренера группы назначает администратор: напишите ему после первого входа'));
  assert.ok(t.includes('следите за новостями на канале.'));
  assert.ok(t.includes('или в наш канал'));
  for (const c of [KS, null]) assert.ok(!/ро(ль|ли|лью)\b/i.test(welcomeText(c) + beforeStartText(c)));
});

// #1236 этап 2, Н3: общий бот, приглашение клуба /start club_<код>
import { startPayload } from '../../supabase/functions/tg-bot/bot-logic.js';
test('Н3: код приглашения из /start и из кнопки «Далее»', () => {
  assert.equal(startPayload({ message: { chat: priv, text: '/start club_club-b' } }), 'club_club-b');
  assert.equal(startPayload({ message: { chat: priv, text: '/start@shared_bot club_club-b' } }), 'club_club-b');
  assert.equal(startPayload({ message: { chat: priv, text: '/start' } }), null);
  assert.equal(startPayload({ message: { chat: priv, text: '/start camp_zima' } }), null);
  assert.equal(startPayload({ message: { chat: priv, text: 'club_club-b' } }), null);
  assert.equal(startPayload({ callback_query: { data: 'next:club-b' } }), 'club_club-b');
  assert.equal(startPayload({ callback_query: { data: 'next' } }), null);
  assert.equal(startPayload({ callback_query: { data: 'next:Bad Code' } }), null);
});
test('Н3: с приглашением «Открыть приложение» ведет по ссылке с кодом (вход получает клуб из подписи), «Далее» несет код', () => {
  const inv = { bot: 'shared_bot', code: 'club-b' };
  const [s] = route({ message: { chat: priv, text: '/start club_club-b' } }, APP, B, { invite: inv });
  assert.deepEqual(s.body.reply_markup.inline_keyboard, [[{ text: 'Далее ➡️', callback_data: 'next:club-b' }]]);
  const calls = route({ callback_query: { id: 'q', data: 'next:club-b', message: { chat: priv } } }, APP, B, { invite: inv });
  const rows = calls[1].body.reply_markup.inline_keyboard;
  assert.deepEqual(rows[1], [{ text: 'Открыть приложение', url: 'https://t.me/shared_bot?startapp=club_club-b' }]);
  const [h] = route({ message: { chat: priv, text: 'привет' } }, APP, B, { invite: inv });
  assert.deepEqual(h.body.reply_markup.inline_keyboard[0], [{ text: 'Открыть приложение', url: 'https://t.me/shared_bot?startapp=club_club-b' }]);
});
test('Н3: без приглашения кнопки прежние (Kickstart не меняется)', () => {
  const calls = route({ callback_query: { id: 'q', data: 'next', message: { chat: priv } } }, APP, KS);
  assert.deepEqual(calls[1].body.reply_markup.inline_keyboard[1][0].web_app, { url: APP });
  assert.deepEqual(route({ message: { chat: priv, text: '/start' } }, APP, KS)[0].body.reply_markup.inline_keyboard, [[{ text: 'Далее ➡️', callback_data: 'next' }]]);
});

test('Shared bot visitors can open the demo directly without choosing a role', () => {
  const visitor = { message: { chat: priv, text: '/start' } };
  const url = APP + '?app=clubs';
  const [call] = route(visitor, url, null, { shared: true });
  assert.match(call.body.text, /демоверсию/);
  assert.equal(call.body.reply_markup.inline_keyboard[0][0].web_app.url, url);
  assert.equal(route(visitor, APP)[0].body.reply_markup.inline_keyboard[0][0].callback_data, 'next');
});
