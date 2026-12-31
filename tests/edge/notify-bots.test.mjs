// #1236 этап 2, Н1: уведомление уходит от бота клуба получателя.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notifyBotsFromEnv, perClubBots, tokenFor } from '../../supabase/functions/tg-notify/notify-logic.js';

const env = (o) => (k) => o[k];
const KS = 'ks-token', SH = 'shared-token';
const both = notifyBotsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS, TELEGRAM_BOT_USERNAME: 'KicksApp', TELEGRAM_SHARED_BOT_TOKEN: SH, TELEGRAM_SHARED_BOT_USERNAME: '@shared_bot' }));

test('Н1: получатель Kickstart — токен Kickstart, клуб общего бота — токен общего бота', () => {
  assert.equal(tokenFor('kicksapp', both), KS);
  assert.equal(tokenFor('Shared_Bot', both), SH);
});
test('Н1: у клуба нет бота или токена этого бота нет — не отправлять (null)', () => {
  assert.equal(tokenFor(null, both), null);
  assert.equal(tokenFor('other_bot', both), null);
  const onlyKs = notifyBotsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS, TELEGRAM_BOT_USERNAME: 'kicksapp' }));
  assert.equal(tokenFor('shared_bot', onlyKs), null);
});
test('без имени бота Kickstart всё как до этапа 2: токен Kickstart для всех', () => {
  const legacy = notifyBotsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS }));
  assert.equal(perClubBots(legacy), false);
  assert.equal(tokenFor(null, legacy), KS);
  assert.equal(tokenFor('shared_bot', legacy), KS);
  assert.equal(perClubBots(both), true);
});
test('общий бот без имени не используется', () => {
  assert.deepEqual(notifyBotsFromEnv(env({ TELEGRAM_BOT_TOKEN: KS, TELEGRAM_SHARED_BOT_TOKEN: SH })), [{ name: null, token: KS }]);
  assert.deepEqual(notifyBotsFromEnv(env({})), []);
});
