import { test } from 'node:test';
import assert from 'node:assert/strict';

test('private slash shortcuts use the production webhook routing with synthetic HTTP responses', async () => {
  const originalFetch = globalThis.fetch;
  let handle;
  let enabled = true;
  let draft;
  let readOK = true;
  const calls = [];
  globalThis.Deno = {
    env: { get: (key) => ({
      LEADS_ENABLED: enabled ? '1' : '0', SUPABASE_URL: 'https://supabase.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
      TELEGRAM_WEBHOOK_SECRET: 'fixture', TELEGRAM_BOT_TOKEN: 'fixture', TELEGRAM_API_BASE: 'https://telegram.invalid',
    })[key] },
    serve: (callback) => { handle = callback; },
  };
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    assert.ok(['supabase.invalid', 'telegram.invalid'].includes(u.hostname));
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: u.pathname, method: init?.method ?? 'GET', body });
    if (u.pathname.endsWith('/booking_options_by_telegram')) return Response.json({ ok: true, sessions: [] });
    if (u.pathname.endsWith('/lead_drafts') && !init?.method) return readOK ? Response.json(draft ? [draft] : []) : new Response('', { status: 503 });
    return Response.json({ ok: true });
  };
  const send = (text, chat = { id: 7, type: 'private' }, secret = 'fixture') => {
    calls.length = 0;
    return handle(new Request('https://webhook.invalid', { method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': secret },
      body: JSON.stringify({ message: { text, from: { id: 7 }, chat } }),
    }));
  };
  try {
    await import('../../supabase/functions/tg-bot/index.ts?enabled');
    draft = { step: 'phone' };
    await send('/booking');
    assert.deepEqual(calls.map(c => c.url), ['/rest/v1/rpc/booking_options_by_telegram', '/botfixture/sendMessage']);
    assert.deepEqual(calls[0].body, { p_telegram_id: 7 });
    await send('/trial');
    assert.deepEqual(calls.map(c => [c.url, c.method]), [['/rest/v1/lead_drafts', 'GET'], ['/botfixture/sendMessage', 'POST']]);
    assert.match(calls.at(-1).body.text, /уже начата/);
    draft = null;
    await send('/trial');
    assert.deepEqual(calls.map(c => [c.url, c.method]), [['/rest/v1/lead_drafts', 'GET'], ['/rest/v1/lead_drafts', 'POST'], ['/botfixture/sendMessage', 'POST']]);
    assert.equal(calls[1].body.step, 'consent');
    assert.equal(calls[2].body.reply_markup.inline_keyboard[0][0].callback_data, 'lead_yes');
    readOK = false;
    await send('/trial');
    assert.ok(!calls.some(c => c.url.endsWith('/lead_drafts') && c.method !== 'GET'));
    assert.match(calls.at(-1).body.text, /Не получилось открыть заявку/);
    await send('/booking', { id: 7, type: 'group' });
    assert.ok(!calls.some(c => c.url.includes('/rpc/') || c.url.includes('/botfixture/')));
    assert.equal((await send('/trial', undefined, 'incorrect')).status, 403);
    assert.deepEqual(calls, []);
    enabled = false;
    await import('../../supabase/functions/tg-bot/index.ts?disabled');
    await send('/trial');
    assert.deepEqual(calls.map(c => c.url), ['/botfixture/sendMessage']);
    assert.ok(!calls[0].body.reply_markup.inline_keyboard.flat().some(c => c.callback_data === 'lead_yes'));
  } finally {
    delete globalThis.Deno;
    globalThis.fetch = originalFetch;
  }
});
