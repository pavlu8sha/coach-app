// #1236 этап 2 (docs/SECOND_CLUB_BOTS_ACCEPTANCE.md, Л1): вход через бота Kickstart или общий бот.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signInitData, validateInitData } from '../../supabase/functions/tg-auth/init-data.js';
import { botsFromEnv, validateWithBots } from '../../supabase/functions/tg-auth/bots.js';

const KS = '111111:kickstart-token';
const SHARED = '222222:shared-token';
const now = 1_800_000_000;
const sign = (token, extra = {}) => signInitData({ auth_date: String(now - 10), user: JSON.stringify({ id: 7, first_name: 'A' }), ...extra }, token);
const env = (o) => (k) => o[k];

test('Л1: боты из секретов: Kickstart, затем общий; общий без имени не используется', () => {
  assert.deepEqual(botsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS, TELEGRAM_BOT_USERNAME: '@kicksapp' })), [{ name: 'kicksapp', token: KS }]);
  assert.deepEqual(botsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS })), [{ name: null, token: KS }]);
  assert.deepEqual(botsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS, TELEGRAM_BOT_USERNAME: 'kicksapp', TELEGRAM_SHARED_BOT_TOKEN: SHARED, TELEGRAM_SHARED_BOT_USERNAME: 'shared_bot' })),
    [{ name: 'kicksapp', token: KS }, { name: 'shared_bot', token: SHARED, shared: true }]);
  assert.deepEqual(botsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS, TELEGRAM_SHARED_BOT_TOKEN: SHARED })), [{ name: null, token: KS }]);
  assert.deepEqual(botsFromEnv(env({})), []);
});

test('Л1: подпись Kickstart — бот Kickstart; подпись общего бота — общий бот', async () => {
  const bots = [{ name: 'kicksapp', token: KS }, { name: 'shared_bot', token: SHARED, shared: true }];
  const a = await validateWithBots(await sign(KS), bots, { now });
  assert.equal(a.ok, true); assert.equal(a.bot, 'kicksapp'); assert.equal(a.user.id, 7);
  const b = await validateWithBots(await sign(SHARED, { start_param: 'club_club-b' }), bots, { now });
  assert.equal(b.ok, true); assert.equal(b.bot, 'shared_bot'); assert.equal(b.shared, true); assert.equal(b.startParam, 'club_club-b');
});

test('Л1: чужая подпись — отказ bad_hash; без ботов — empty', async () => {
  const bots = [{ name: 'kicksapp', token: KS }];
  assert.deepEqual(await validateWithBots(await sign(SHARED), bots, { now }), { ok: false, reason: 'bad_hash' });
  assert.deepEqual(await validateWithBots(await sign(KS), [], { now }), { ok: false, reason: 'empty' });
});

test('Л1: просроченная подпись Kickstart не проверяется токеном общего бота как «другая»', async () => {
  const bots = [{ name: 'kicksapp', token: KS }, { name: 'shared_bot', token: SHARED, shared: true }];
  assert.deepEqual(await validateWithBots(await sign(KS), bots, { now: now + 7200 }), { ok: false, reason: 'expired' });
});

test('Л3: start_param входит в подпись — подменить его нельзя', async () => {
  const good = await sign(SHARED, { start_param: 'club_club-b' });
  const forged = good.replace('club_club-b', 'club_club-v');
  assert.deepEqual(await validateInitData(forged, SHARED, { now }), { ok: false, reason: 'bad_hash' });
  assert.equal((await validateInitData(good, SHARED, { now })).startParam, 'club_club-b');
  assert.equal((await validateInitData(await sign(SHARED), SHARED, { now })).startParam, null);
});
