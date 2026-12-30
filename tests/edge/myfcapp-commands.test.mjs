import test from 'node:test';
import assert from 'node:assert/strict';
import { syncCommands } from '../../scripts/myfcapp-commands.mjs';

test('private suggestions inherit existing commands, preserve descriptions and are idempotent', async () => {
  const lists = { 'default:en': [{ command: 'help', description: 'Help' }],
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
  assert.equal(writes, 4);
  assert.equal(lists['all_private_chats:ru'][0].description, 'Начать');
  assert.deepEqual(lists['all_private_chats:en'].map(c => c.command), ['help', 'start', 'booking']);
  assert.match(lists['all_private_chats:ka'][0].description, /გახსნა/);
});

test('rejects another bot', async () => {
  await assert.rejects(syncCommands(() => ({ username: 'other' }), true), /Unexpected bot/);
});
