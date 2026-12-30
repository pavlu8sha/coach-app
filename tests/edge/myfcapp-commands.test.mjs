import test from 'node:test';
import assert from 'node:assert/strict';
import { syncCommands } from '../../scripts/myfcapp-commands.mjs';

test('private suggestions inherit existing commands, preserve descriptions and are idempotent', async () => {
  const lists = { 'all_private_chats:ka': [{ command: 'booking', description: 'Old' }], 'default:en': [{ command: 'help', description: 'Help' }],
    'all_private_chats:ru': [{ command: 'start', description: 'Начать' }] };
  let writes = 0;
  const call = (method, { scope, language_code, commands }) => {
    if (method === 'getMe') return { username: 'MyFCApp_bot' };
    const key = scope.type + ':' + language_code;
    if (method === 'getMyCommands') return lists[key] ?? [];
    assert.equal(method, 'setMyCommands');
    assert.equal(scope.type, 'all_private_chats');
    lists[key] = commands;
    writes++;
  };
  await syncCommands(call);
  assert.equal(writes, 0);
  await syncCommands(call, true);
  await syncCommands(call, true);
  assert.equal(writes, 3); // Existing Russian start already matches.
  assert.equal(lists['all_private_chats:ru'][0].description, 'Начать');
  assert.deepEqual(lists['all_private_chats:en'].map(c => c.command), ['start', 'help']);
  for (const [key, list] of Object.entries(lists)) {
    if (key.startsWith('all_private_chats:')) assert.ok(!list.some(c => c.command === 'booking'));
  }
  assert.match(lists['all_private_chats:ka'][0].description, /გახსნა/);
});

test('rejects another bot', async () => {
  await assert.rejects(syncCommands(() => ({ username: 'other' }), true), /Unexpected bot/);
});

test('reject changed fallback before any writes', async () => {
  let reads = 0, writes = 0;
  await assert.rejects(syncCommands((method, { scope, language_code }) => {
    if (method === 'getMe') return { username: 'myfcapp_bot' };
    if (method === 'setMyCommands') writes++;
    if (scope.type === 'default' && language_code === 'en' && ++reads > 1) return [{ command: 'new', description: 'New' }];
    return [];
  }, true), /Commands changed/);
  assert.equal(writes, 0);
});

test('localize neutral start, preserve explicit description and private scope priority', async () => {
  for (const type of ['default', 'all_private_chats']) {
    const plans = await syncCommands((method, { scope, language_code }) => {
      if (method === 'getMe') return { username: 'myfcapp_bot' };
      if (scope.type === type && !language_code) return [{ command: 'start', description: 'Вход' }];
      if (scope.type === 'default' && language_code === 'en') return [{ command: 'start', description: 'Custom' }];
      return [];
    });
    const desc = lang => plans.find(p => p.language_code === lang).commands[0].description;
    assert.equal(desc('en'), type === 'default' ? 'Custom' : 'Open MyFCApp');
    assert.match(desc('ka'), /გახსნა/);
  }
});
