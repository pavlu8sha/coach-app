import test from 'node:test';
import assert from 'node:assert/strict';
import { firstClub, passed, review } from '../scripts/contracts/check.mjs';

const rpc = {
  id: 'public.save(uuid)', kind: 'function', definer: true, path: '""',
  volatile: true, roles: ['authenticated'], body: 'select 1',
};
const policy = { contracts: {}, exceptions: [] };
const none = { tap: () => new Set(), concurrent: () => false };
const rules = (row, old = []) => review(old, [row], policy, none).map(s => s.split(' / ')[1]);

test('unchanged legacy is grandfathered, ACL-only changes are reviewed', () => {
  const legacy = { ...rpc, path: 'public' };
  assert.deepEqual(rules(legacy, [legacy]), []);
  assert.deepEqual(rules({ ...legacy, roles: ['PUBLIC'], anon: true }, [legacy]),
    ['search-path', 'public-execute', 'grants', 'concurrency', 'direct', 'cross-club', 'legacy']);
});

test('effective anonymous access, missing path and grant options are independent', () => {
  assert.deepEqual(rules({ ...rpc, roles: [], path: null, anon: true, grantable: true }),
    ['search-path', 'public-execute', 'grant-option']);
  assert.deepEqual(rules({ ...rpc, roles: [], path: 'pg_catalog, pg_temp' }), []);
});

test('club lookup tolerates comments, whitespace, schema and alias', () => {
  assert.ok(firstClub('SELECT c.id FROM public . "clubs" as c /* scoped? */ ORDER BY c.id ASC\nLIMIT 1'));
  assert.ok(firstClub('select id from clubs order by id limit 1;'));
  for (const s of ['select * from players order by id limit 1', 'select * from clubs where id=x order by id limit 1',
    '-- from clubs order by id limit 1', "raise notice 'from clubs order by id limit 1'",
    'select $text$from clubs order by id limit 1$text$', 'from clubs order by id limit 10']) {
    assert.equal(firstClub(s), false, s);
  }
});

test('evidence is per signature and a changed write needs legacy and concurrency', () => {
  const config = { ...policy, contracts: { [rpc.id]: { roles: rpc.roles } } };
  const tap = () => new Set(['direct', 'cross-club', 'legacy'].map(k => '[' + rpc.id + '] ' + k));
  const old = [{ ...rpc, body: 'select 0' }];
  assert.deepEqual(review(old, [rpc], config, { tap, concurrent: () => true }), []);
  assert.equal(review(old, [rpc], config, { tap, concurrent: () => false }).length, 1);
  assert.ok(rules({ ...rpc, id: 'public.save(text)', volatile: false }).includes('cross-club'));
});

test('missing table tests, disabled RLS and removed objects fail', () => {
  const table = { kind: 'table', id: 'public.players', rls: false };
  assert.deepEqual(rules(table), ['rls-disabled', 'rls', 'constraint']);
  assert.match(review([table], [], policy, none)[0], /removed/);
});

test('exceptions are issue-linked, scoped to one rule and expire with object changes', () => {
  const row = { ...rpc, roles: [], path: 'public' };
  const sha256 = review([], [row], policy, none)[0].split(' / ')[2];
  const entry = { id: row.id, rule: 'search-path', sha256, issue: '#919', reason: 'fixture' };
  const check = (obj, e) => review([], [obj], { ...policy, exceptions: [e] }, none);
  assert.deepEqual(check(row, entry), []);
  assert.ok(check(row, { ...entry, issue: '' }).length);
  assert.ok(check({ ...row, body: 'select 2' }, entry).length);
  assert.ok(check(rpc, entry).some(x => x.startsWith('Invalid')));
});

test('pgTAP requires a complete passing plan and excludes TODO or SKIP', () => {
  assert.deepEqual([...passed('1..2\nok 1 - direct\nok 2 - other # SKIP')], ['direct']);
  for (const text of ['1..2\nok 1 - direct', 'not ok 1 - broken', '1..0', 'ok 1 - missing plan', '1..2\nok 1 - direct\nok 1 - duplicate', '1..2\nok 2 - direct\nok 1 - reversed', '1..1\nok 1 - direct\nBail out! connection lost', '1..1\nok 1 - direct\nok 2', '1..1\nok 1 - direct\n1..0 # SKIP']) {
    assert.throws(() => passed(text));
  }
});

test('disabling or dropping a historical key trigger requires a preservation test', () => {
  const table = { kind: 'table', id: 'public.training_log', rls: true };
  const original = { ...table, triggers: { immutable: ['O', 'definition'] } };
  for (const row of [table, { ...table, triggers: { immutable: ['D', 'definition'] } }]) {
    assert.deepEqual(rules(row, [original]), ['rls', 'constraint', 'preserve-immutable']);
  }
});
