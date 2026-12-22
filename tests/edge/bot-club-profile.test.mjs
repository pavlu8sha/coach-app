import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClubCache } from '../../supabase/functions/tg-bot/club-profile.js';

const ROW = { club_id: 'a', title: 'Клуб А', short_title: 'А', channel_url: 'https://t.me/a' };

function setup(responses) {
  let t = 1000;
  const calls = [];
  const fetchRows = async () => {
    calls.push(t);
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return r;
  };
  const cache = createClubCache(fetchRows, { ttlMs: 300_000, now: () => t });
  return { cache, calls, tick: (ms) => { t += ms; } };
}

test('В1: паспорт читается и хранится 5 минут', async () => {
  const s = setup([[ROW], [{ ...ROW, title: 'Клуб А2' }]]);
  assert.equal((await s.cache.get()).title, 'Клуб А');
  s.tick(299_000);
  assert.equal((await s.cache.get()).title, 'Клуб А');
  assert.equal(s.calls.length, 1);
  s.tick(2_000);
  assert.equal((await s.cache.get()).title, 'Клуб А2');
  assert.equal(s.calls.length, 2);
});

test('В1: ошибка базы — последний удачный ответ; повтор не раньше чем через минуту', async () => {
  const s = setup([[ROW], new Error('boom'), new Error('boom'), [{ ...ROW, title: 'Новое' }]]);
  await s.cache.get();
  s.tick(301_000);
  assert.equal((await s.cache.get()).title, 'Клуб А');
  s.tick(10_000);
  assert.equal((await s.cache.get()).title, 'Клуб А');
  assert.equal(s.calls.length, 2, 'после ошибки база не дёргается на каждое сообщение');
  s.tick(60_000);
  assert.equal((await s.cache.get()).title, 'Клуб А');
  s.tick(60_000);
  assert.equal((await s.cache.get()).title, 'Новое');
});

test('В1/В5: ошибка без удачного ответа — null (нейтральные тексты), а не исключение', async () => {
  const s = setup([new Error('boom')]);
  assert.equal(await s.cache.get(), null);
});

test('В5: пустой ответ (паспорта нет) — null и кэшируется как удачный', async () => {
  const s = setup([[], [ROW]]);
  assert.equal(await s.cache.get(), null);
  s.tick(1_000);
  assert.equal(await s.cache.get(), null);
  assert.equal(s.calls.length, 1);
});

test('неверная форма ответа считается ошибкой', async () => {
  const s = setup([[ROW], { message: 'not found' }]);
  await s.cache.get();
  s.tick(301_000);
  assert.equal((await s.cache.get()).title, 'Клуб А');
});

test('одновременные запросы делят одно чтение', async () => {
  const s = setup([[ROW]]);
  const [a, b] = await Promise.all([s.cache.get(), s.cache.get()]);
  assert.equal(a.title, 'Клуб А');
  assert.equal(b.title, 'Клуб А');
  assert.equal(s.calls.length, 1);
});
