import assert from "node:assert/strict";
import {
  APP_URL,
  createSupabaseFake,
  createTelegramFake,
  envFor,
  NOTIFY_SECRET,
  postJson,
  startFunction,
  TOKEN,
} from "./harness.ts";

const CLAIM_TOKEN = "99999999-9999-9999-9999-999999999999";
const rows = [
  {
    id: "11111111-1111-1111-1111-111111111111",
    telegram_id: 42,
    text: "Первый",
    claim_token: CLAIM_TOKEN,
  },
  {
    id: "22222222-2222-2222-2222-222222222222",
    telegram_id: 43,
    text: "Второй",
    claim_token: CLAIM_TOKEN,
  },
];

Deno.test("tg-notify: HTTP → claim/renew/finish + Telegram", async (t) => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", envFor(supa.url, telegram.url));
  const send = (secret = NOTIFY_SECRET) =>
    postJson(fn.url, {}, { "x-notify-secret": secret });

  try {
    await t.step("rejects non-POST and wrong secret", async () => {
      const get = await fetch(fn.url, { method: "GET" });
      assert.equal(get.status, 403);
      const missing = await postJson(fn.url, {});
      assert.equal(missing.res.status, 403);
      const wrong = await send("wrong");
      assert.equal(wrong.res.status, 403);
      assert.equal(telegram.state.calls.length, 0);
      assert.equal(supa.state.requests.length, 0);
    });

    await t.step("empty queue is a successful no-op", async () => {
      supa.reset();
      telegram.reset();
      const r = await send();
      assert.equal(r.res.status, 200);
      assert.deepEqual(r.data, { claimed: 0, sent: 0, failed: 0, released: 0 });
      assert.equal(telegram.state.calls.length, 0);
    });

    await t.step(
      "200 renews and sends all claimed notifications and finishes them with the token",
      async () => {
        supa.reset();
        telegram.reset();
        supa.state.notifications = rows;
        const r = await send();
        assert.equal(r.res.status, 200);
        assert.deepEqual(r.data, { claimed: 2, sent: 2, failed: 0, released: 0 });
        assert.deepEqual(telegram.state.calls.map((c) => c.method), [
          "sendMessage",
          "sendMessage",
        ]);
        assert.equal(telegram.state.calls[0].body?.chat_id, 42);
        assert.equal(telegram.state.calls[1].body?.chat_id, 43);
        assert.deepEqual(telegram.state.calls[0].body?.reply_markup, {
          inline_keyboard: [[{
            text: "Открыть приложение",
            web_app: { url: APP_URL },
          }]],
        });
        assert.deepEqual(supa.state.renewed, [
          { id: rows[0].id, token: CLAIM_TOKEN },
          { id: rows[1].id, token: CLAIM_TOKEN },
        ]);
        assert.deepEqual(supa.state.finish, [
          { id: rows[0].id, ok: true, err: null, give_up: false, token: CLAIM_TOKEN },
          { id: rows[1].id, ok: true, err: null, give_up: false, token: CLAIM_TOKEN },
        ]);
        assert.deepEqual(supa.state.released, []);
      },
    );

    await t.step("403 marks the notification as give-up", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = [rows[0]];
      telegram.state.status = 403;
      telegram.state.text = "Forbidden: bot was blocked by the user";
      const r = await send();
      assert.deepEqual(r.data, { claimed: 1, sent: 0, failed: 1, released: 0 });
      assert.deepEqual(supa.state.finish, [
        {
          id: rows[0].id,
          ok: false,
          err: "403 Forbidden: bot was blocked by the user",
          give_up: true,
          token: CLAIM_TOKEN,
        },
      ]);
    });

    await t.step(
      "429 records the error, stops and releases the rest of the batch",
      async () => {
        supa.reset();
        telegram.reset();
        supa.state.notifications = rows;
        telegram.state.status = 429;
        telegram.state.text = "Too Many Requests";
        const r = await send();
        assert.deepEqual(r.data, { claimed: 2, sent: 0, failed: 1, released: 1 });
        assert.equal(telegram.state.calls.length, 1);
        assert.deepEqual(supa.state.finish, [
          {
            id: rows[0].id,
            ok: false,
            err: "429 Too Many Requests",
            give_up: false,
            token: CLAIM_TOKEN,
          },
        ]);
        // REL-02 (0184): необработанная строка возвращена без потери попытки
        // токен своей выдачи передаётся: чужая, более новая выдача не снимается
        assert.deepEqual(supa.state.released, [{ ids: [rows[1].id], token: CLAIM_TOKEN }]);
      },
    );

    await t.step("429 on the last row releases nothing", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = [rows[0]];
      telegram.state.status = 429;
      telegram.state.text = "Too Many Requests";
      const r = await send();
      assert.deepEqual(r.data, { claimed: 1, sent: 0, failed: 1, released: 0 });
      assert.deepEqual(supa.state.released, []);
    });

    await t.step("no claim token: row is skipped, not sent, not finished or released", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows.map(({ claim_token: _t, ...r }) => r);
      const r = await send();
      assert.deepEqual(r.data, { claimed: 2, sent: 0, failed: 0, released: 0 });
      assert.equal(telegram.state.calls.length, 0);
      assert.deepEqual(supa.state.renewed, []);
      assert.deepEqual(supa.state.finish, []);
      assert.deepEqual(supa.state.released, []);
    });

    await t.step("release failure is logged, response stays 200", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows;
      supa.state.releaseError = "boom";
      telegram.state.status = 429;
      telegram.state.text = "Too Many Requests";
      const r = await send();
      assert.equal(r.res.status, 200);
      assert.deepEqual(r.data, { claimed: 2, sent: 0, failed: 1, released: 0 });
      assert.equal(telegram.state.calls.length, 1);
    });

    await t.step("500 records the error and continues", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows;
      telegram.state.status = 500;
      telegram.state.text = "oops";
      const r = await send();
      assert.deepEqual(r.data, { claimed: 2, sent: 0, failed: 2, released: 0 });
      assert.deepEqual(supa.state.released, []);
      assert.equal(telegram.state.calls.length, 2);
      assert.deepEqual(
        supa.state.finish.map((f) => [f.id, f.ok, f.err, f.give_up, f.token]),
        [
          [rows[0].id, false, "500 oops", false, CLAIM_TOKEN],
          [rows[1].id, false, "500 oops", false, CLAIM_TOKEN],
        ],
      );
    });

    await t.step("lost lease: row is not sent and finish is not called for it", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows;
      supa.state.renewResults = [false, true];
      const r = await send();
      assert.deepEqual(r.data, { claimed: 2, sent: 1, failed: 0, released: 0 });
      assert.deepEqual(telegram.state.calls.map((c) => c.body?.chat_id), [43]);
      assert.deepEqual(supa.state.renewed, [
        { id: rows[0].id, token: CLAIM_TOKEN },
        { id: rows[1].id, token: CLAIM_TOKEN },
      ]);
      assert.deepEqual(supa.state.finish, [
        { id: rows[1].id, ok: true, err: null, give_up: false, token: CLAIM_TOKEN },
      ]);
      assert.deepEqual(supa.state.released, []);
    });

    await t.step("renew failure: current and rest are released without sending", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows;
      supa.state.renewError = "lease is locked";
      const r = await send();
      assert.equal(r.res.status, 200);
      assert.deepEqual(r.data, { claimed: 2, sent: 0, failed: 0, released: 2 });
      assert.equal(telegram.state.calls.length, 0);
      assert.deepEqual(supa.state.finish, []);
      assert.deepEqual(supa.state.released, [{ ids: rows.map((r) => r.id), token: CLAIM_TOKEN }]);
    });

    await t.step("claim failure returns 500", async () => {
      supa.reset();
      telegram.reset();
      supa.state.claimError = "queue is locked";
      const r = await send();
      assert.equal(r.res.status, 500);
      assert.deepEqual(r.data, { error: "internal" });
      assert.equal(telegram.state.calls.length, 0);
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-notify: per-request timeout fails the row without releasing the rest", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", {
    ...envFor(supa.url, telegram.url),
    TELEGRAM_TIMEOUT_MS: "50",
  });

  try {
    supa.state.notifications = [rows[0]];
    telegram.state.delayMs = 200;
    const r = await postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
    assert.equal(r.res.status, 200);
    assert.deepEqual(r.data, { claimed: 1, sent: 0, failed: 1, released: 0 });
    assert.equal(telegram.state.calls.length, 1);
    assert.equal(supa.state.finish.length, 1);
    assert.equal(supa.state.finish[0].id, rows[0].id);
    assert.equal(supa.state.finish[0].ok, false);
    assert.equal(supa.state.finish[0].give_up, false);
    assert.equal(supa.state.finish[0].token, CLAIM_TOKEN);
    assert.deepEqual(supa.state.released, []);
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-notify: batch budget releases unprocessed rows without starting a request", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", {
    ...envFor(supa.url, telegram.url),
    TELEGRAM_TIMEOUT_MS: "800",
    NOTIFY_BATCH_BUDGET_MS: "1",
  });

  try {
    supa.state.notifications = rows;
    const r = await postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
    assert.equal(r.res.status, 200);
    assert.deepEqual(r.data, { claimed: 2, sent: 0, failed: 0, released: 2 });
    assert.equal(telegram.state.calls.length, 0);
    assert.deepEqual(supa.state.finish, []);
    assert.deepEqual(supa.state.released, [{ ids: rows.map((r) => r.id), token: CLAIM_TOKEN }]);
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-notify: slow renew is aborted and the row is released without Telegram", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", {
    ...envFor(supa.url, telegram.url),
    NOTIFY_RENEW_TIMEOUT_MS: "50",
    TELEGRAM_TIMEOUT_MS: "800",
    NOTIFY_BATCH_BUDGET_MS: "5000",
  });

  try {
    supa.state.notifications = [rows[0]];
    supa.state.renewDelayMs = 200;
    const r = await postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
    assert.equal(r.res.status, 200);
    assert.deepEqual(r.data, { claimed: 1, sent: 0, failed: 0, released: 1 });
    assert.equal(telegram.state.calls.length, 0);
    assert.deepEqual(supa.state.finish, []);
    assert.deepEqual(supa.state.released, [{ ids: [rows[0].id], token: CLAIM_TOKEN }]);
    await new Promise((resolve) => setTimeout(resolve, 250));
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-notify: renew delay that eats the batch budget does not start Telegram", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", {
    ...envFor(supa.url, telegram.url),
    NOTIFY_RENEW_TIMEOUT_MS: "1000",
    TELEGRAM_TIMEOUT_MS: "200",
    NOTIFY_BATCH_BUDGET_MS: "300",
  });

  try {
    supa.state.notifications = [rows[0]];
    supa.state.renewDelayMs = 150;
    const r = await postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
    assert.equal(r.res.status, 200);
    assert.deepEqual(r.data, { claimed: 1, sent: 0, failed: 0, released: 1 });
    assert.equal(supa.state.renewed.length, 1);
    assert.equal(telegram.state.calls.length, 0);
    assert.deepEqual(supa.state.finish, []);
    assert.deepEqual(supa.state.released, [{ ids: [rows[0].id], token: CLAIM_TOKEN }]);
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

// docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md, О1/О5: «Открыть приложение» у сообщения о записи ведет в «Запись на занятия»;
// сбой чтения вида не мешает отправке (кнопка открывает главный экран)
Deno.test("tg-notify: booking notice opens the booking screen, kind read failure falls back", async (t) => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", envFor(supa.url, telegram.url));
  const S = "0b9d3f2e-7a51-4c3e-9f10-2d6b8e4a1c77";
  const booking = { ...rows[0], buttons: [[{ text: "Записаться", data: `bs:${S}` }]] };
  const send = () => postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });

  try {
    await t.step("booking_open: «Записаться» and app button with ?open=booking", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = [booking, rows[1]];
      supa.state.notificationKinds = { [rows[0].id]: "booking_open", [rows[1].id]: "rsvp_invite" };
      const r = await send();
      assert.deepEqual(r.data, { claimed: 2, sent: 2, failed: 0, released: 0 });
      const kb = (i: number) => (telegram.state.calls[i].body as { reply_markup: { inline_keyboard: unknown } }).reply_markup.inline_keyboard;
      assert.deepEqual(kb(0), [
        [{ text: "Записаться", callback_data: `bs:${S}` }],
        [{ text: "Открыть приложение", web_app: { url: `${APP_URL}?open=booking` } }],
      ]);
      assert.deepEqual(kb(1), [[{ text: "Открыть приложение", web_app: { url: APP_URL } }]]);
    });

    await t.step("kind read error: still sent, app button opens the home screen", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = [booking];
      supa.state.notificationKinds = { [rows[0].id]: "booking_open" };
      supa.state.kindsError = "boom";
      const r = await send();
      assert.deepEqual(r.data, { claimed: 1, sent: 1, failed: 0, released: 0 });
      const body = telegram.state.calls[0].body as { reply_markup: { inline_keyboard: unknown } };
      assert.deepEqual(body.reply_markup.inline_keyboard, [
        [{ text: "Записаться", callback_data: `bs:${S}` }],
        [{ text: "Открыть приложение", web_app: { url: APP_URL } }],
      ]);
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-notify 1236 этап 2: сообщение уходит от бота клуба получателя", async (t) => {
  const SHARED = "654321:SHARED_TOKEN_NOT_REAL";
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", {
    ...envFor(supa.url, telegram.url),
    TELEGRAM_SHARED_BOT_TOKEN: SHARED,
    TELEGRAM_SHARED_BOT_USERNAME: "shared_bot",
  });
  const send = () => postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
  try {
    await t.step("Н1: получатель Kickstart — бот Kickstart, получатель клуба Б — общий бот", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows;
      supa.state.notifyBots = { "42": "kicksapp", "43": "shared_bot" };
      const r = await send();
      assert.equal(r.res.status, 200);
      assert.deepEqual(r.data, { claimed: 2, sent: 2, failed: 0, released: 0 });
      assert.deepEqual(telegram.state.tokens, [TOKEN, SHARED]);
      // З4 (docs/SHARED_BOT_SPLASH_ACCEPTANCE.md): отметка общего бота в адресе приложения только у его получателя
      const urls = telegram.state.calls.map((c) => (c.body?.reply_markup as { inline_keyboard: { web_app: { url: string } }[][] }).inline_keyboard.at(-1)![0].web_app.url);
      assert.deepEqual(urls, [APP_URL, `${APP_URL}?app=clubs`]);
      const q = supa.state.requests.find((x) => x.path === "/rest/v1/rpc/notify_bots");
      assert.deepEqual(q?.body, { p_tg: [42, 43] });
    });
    await t.step("Н1: у клуба получателя нет бота — не отправляется, строка закрыта с причиной", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows;
      supa.state.notifyBots = { "42": "kicksapp", "43": null };
      const r = await send();
      assert.deepEqual(r.data, { claimed: 2, sent: 1, failed: 1, released: 0 });
      assert.deepEqual(telegram.state.tokens, [TOKEN]);
      const fin = supa.state.finish.find((f) => f.id === rows[1].id);
      assert.equal(fin?.ok, false);
      assert.equal(fin?.err, "no_bot_for_club");
      assert.equal(fin?.give_up, true);
    });
    await t.step("Н1: сбой чтения ботов — ничего не отправляется, строки возвращаются в очередь", async () => {
      supa.reset();
      telegram.reset();
      supa.state.notifications = rows;
      supa.state.notifyBotsError = "boom";
      const r = await send();
      assert.equal(r.res.status, 200);
      assert.equal(telegram.state.calls.length, 0);
      assert.equal(supa.state.finish.length, 0);
      assert.deepEqual(supa.state.released, [{ ids: rows.map((x) => x.id), token: CLAIM_TOKEN }]);
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-notify 1236: без имени бота всё уходит от бота Kickstart (как до этапа 2)", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const env = envFor(supa.url, telegram.url);
  delete env.TELEGRAM_BOT_USERNAME;
  const fn = await startFunction("tg-notify", env);
  try {
    supa.state.notifications = rows;
    const r = await postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
    assert.deepEqual(r.data, { claimed: 2, sent: 2, failed: 0, released: 0 });
    assert.deepEqual(telegram.state.tokens, [TOKEN, TOKEN]);
    assert.equal(supa.state.requests.filter((x) => x.path === "/rest/v1/rpc/notify_bots").length, 0);
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-notify: diary renew v2 uses captured chat, denied diary still processes ordinary row even if kind lookup fails", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-notify", envFor(supa.url, telegram.url));
  try {
    supa.state.notifications = rows;
    supa.state.notificationKinds = { [rows[0].id]: "camp_diary", [rows[1].id]: "booking_family_notice" };
    supa.state.kindsError = "synthetic kind lookup unavailable";
    supa.state.renewResults = [false, true];
    const r = await postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
    assert.equal(r.res.status, 200);
    assert.deepEqual(r.data, { claimed: 2, sent: 1, failed: 0, released: 0 });
    assert.deepEqual(supa.state.renewChats, rows.map(n => ({ id: n.id, chat: n.telegram_id })));
    assert.deepEqual(telegram.state.calls.map(c => c.body?.chat_id), [rows[1].telegram_id]);
    assert.deepEqual(supa.state.finish.map(f => f.id), [rows[1].id]);
    assert.deepEqual(supa.state.released, []);
  } finally { await fn.close(); await supa.close(); await telegram.close(); }
});

Deno.test("tg-notify: unreleased trial sweep cannot be enabled by environment, ordinary queue remains unchanged", async (t) => {
  // Each process starts with the flag absent unless this test explicitly sets it.
  for (const [label, value] of [
    ["unset", undefined],
    ["empty", ""],
    ["false", "false"],
    ["numeric", "1"],
    ["uppercase", "TRUE"],
    ["whitespace", " true"],
    ["explicit true cannot enable unreleased sweep", "true"],
  ] as const) {
    await t.step(label, async () => {
      const supa = createSupabaseFake();
      const telegram = createTelegramFake();
      const fn = await startFunction("tg-notify", {
        ...envFor(supa.url, telegram.url),
        ...(value === undefined ? {} : { TRIAL_REMINDER_SWEEP_ENABLED: value }),
      });
      try {
        supa.state.notifications = [rows[0]];
        const denied = await postJson(fn.url, {}, { "x-notify-secret": "wrong" });
        assert.equal(denied.res.status, 403);
        assert.equal(supa.state.requests.length, 0);
        assert.equal(telegram.state.calls.length, 0);

        const r = await postJson(fn.url, {}, { "x-notify-secret": NOTIFY_SECRET });
        assert.equal(r.res.status, 200);
        assert.deepEqual(r.data, { claimed: 1, sent: 1, failed: 0, released: 0 });
        const paths = supa.state.requests.map(q => q.path);
        const sweeps = paths.filter(p => p === "/rest/v1/rpc/trial_reminders");
        assert.equal(sweeps.length, 0);
        assert.deepEqual(supa.state.renewChats, [{ id: rows[0].id, chat: 42 }]);
        assert.deepEqual(supa.state.renewed, [{ id: rows[0].id, token: CLAIM_TOKEN }]);
        assert.deepEqual(supa.state.finish, [{ id: rows[0].id, ok: true, err: null, give_up: false, token: CLAIM_TOKEN }]);
        assert.equal(telegram.state.calls.length, 1);
        assert.equal(telegram.state.calls[0].body?.chat_id, 42);
        assert.deepEqual(supa.state.released, []);
      } finally {
        await fn.close();
        await telegram.close();
        await supa.close();
      }
    });
  }
});
