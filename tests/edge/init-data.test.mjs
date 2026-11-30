import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateInitData, signInitData } from '../../supabase/functions/tg-auth/init-data.js';

const TOKEN = '123456:TEST_TOKEN_NOT_REAL';
const now = 1_800_000_000;
const fields = (o = {}) => ({ auth_date: String(now - 60), query_id: 'AAH', user: JSON.stringify({ id: 42, first_name: 'Ivan' }), ...o });

test('верная подпись проходит', async () => {
  const r = await validateInitData(await signInitData(fields(), TOKEN), TOKEN, { now });
  assert.equal(r.ok, true); assert.equal(r.user.id, 42);
});
test('чужой токен бота', async () => {
  assert.equal((await validateInitData(await signInitData(fields(), TOKEN), 'x:y', { now })).reason, 'bad_hash');
});
test('подмена поля после подписи', async () => {
  const s = (await signInitData(fields(), TOKEN)).replace('Ivan', 'Evil');
  assert.equal((await validateInitData(s, TOKEN, { now })).reason, 'bad_hash');
});
test('подмена id пользователя', async () => {
  const s = await signInitData(fields(), TOKEN);
  const p = new URLSearchParams(s); p.set('user', JSON.stringify({ id: 1, first_name: 'Ivan' }));
  assert.equal((await validateInitData(p.toString(), TOKEN, { now })).reason, 'bad_hash');
});
test('просроченная подпись', async () => {
  assert.equal((await validateInitData(await signInitData(fields({ auth_date: String(now - 7200) }), TOKEN), TOKEN, { now })).reason, 'expired');
});
test('подпись из будущего', async () => {
  assert.equal((await validateInitData(await signInitData(fields({ auth_date: String(now + 3600) }), TOKEN), TOKEN, { now })).reason, 'from_future');
});
test('нет hash, пустая строка, нет токена', async () => {
  assert.equal((await validateInitData('auth_date=1', TOKEN, { now })).reason, 'no_hash');
  assert.equal((await validateInitData('', TOKEN, { now })).reason, 'empty');
  assert.equal((await validateInitData('a=b&hash=00', '', { now })).reason, 'empty');
});
test('нет пользователя в подписанных данных', async () => {
  const f = fields(); delete f.user;
  assert.equal((await validateInitData(await signInitData(f, TOKEN), TOKEN, { now })).reason, 'no_user');
});
test('согласованность с ранее проверенной реализацией (Node crypto)', async () => {
  const { createHmac } = await import('node:crypto');
  const f = fields(), dcs = Object.entries(f).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  const hash = createHmac('sha256', secret).update(dcs).digest('hex');
  const r = await validateInitData(new URLSearchParams({ ...f, hash }).toString(), TOKEN, { now });
  assert.equal(r.ok, true);
});

// 2026-11-30: в прод развернули init-data.js с литеральным «\n» вместо перевода строки (join('\\n')): вход нового человека
// давал 401 bad_hash, пока тесты на master были зелёными. Эти два теста не зависят от signInitData и ловят такую ошибку в исходнике.
test('фиксированный образец: подпись посчитана независимо (Node crypto, перевод строки между полями)', async () => {
  const f = { auth_date: String(now - 60), query_id: 'AAH', user: JSON.stringify({ id: 42, first_name: 'Ivan' }) };
  const hash = '67c19b04658ee8939d2015bfd0e60948790f8d91999a1e484a52635178be7c6a';
  const r = await validateInitData(new URLSearchParams({ ...f, hash }).toString(), TOKEN, { now });
  assert.equal(r.ok, true);
  // та же строка, но подписанная с литеральным «\n», должна отклоняться
  const bad = 'a5b1c95ee5d325db57dc4e740f78cd8b73c5253a0dee656068cb55c94eb7db9b';
  assert.equal((await validateInitData(new URLSearchParams({ ...f, hash: bad }).toString(), TOKEN, { now })).reason, 'bad_hash');
});
test('исходник init-data.js склеивает поля переводом строки, а не буквальным «\\n»', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../supabase/functions/tg-auth/init-data.js', import.meta.url), 'utf8');
  const joins = [...src.matchAll(/\.sort\(\)\.join\('([^']*)'\)/g)].map(m => m[1]);
  assert.equal(joins.length, 2); // validateInitData и signInitData
  for (const j of joins) assert.equal(j, '\\n'); // в тексте исходника ровно два знака «\n» (escape перевода строки)
});
