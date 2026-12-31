import assert from "node:assert/strict";
import {
  beforeStartText,
  clubFromRow,
  welcomeText,
} from "../../supabase/functions/tg-bot/bot-logic.js";
import {
  APP_URL,
  createSupabaseFake,
  createTelegramFake,
  envFor,
  postJson,
  startFunction,
  TOKEN,
  WEBHOOK_SECRET,
} from "./harness.ts";

const KS = clubFromRow({
  club_id: "00000000-0000-0000-0000-000000000001",
  title: "FC KickStart Tbilisi",
  short_title: "FC KickStart",
  channel_url: "https://t.me/fc_kickstart_tbs",
});
const WELCOME = welcomeText(KS);
const BEFORE_START = beforeStartText(KS);

const update = (text: string) => ({
  update_id: 1,
  message: { chat: { id: 42, type: "private" }, text },
});

Deno.test("tg-bot: HTTP → Telegram", async (t) => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-bot", envFor(supa.url, telegram.url));
  const send = (body: unknown, secret = WEBHOOK_SECRET) =>
    postJson(fn.url, body, { "x-telegram-bot-api-secret-token": secret });

  try {
    await t.step("rejects non-POST and wrong secret", async () => {
      telegram.reset();
      const get = await fetch(fn.url, { method: "GET" });
      assert.equal(get.status, 403);
      const wrong = await send(update("/start"), "wrong");
      assert.equal(wrong.res.status, 403);
      assert.equal(telegram.state.calls.length, 0);
    });

    await t.step("/start sends the welcome and the next button", async () => {
      telegram.reset();
      const r = await send(update("/start"));
      assert.equal(r.res.status, 200);
      assert.equal(r.text, "ok");
      assert.equal(telegram.state.calls.length, 1);
      const call = telegram.state.calls[0];
      assert.equal(call.method, "sendMessage");
      assert.equal(call.body?.chat_id, 42);
      assert.equal(call.body?.text, WELCOME);
      assert.deepEqual(call.body?.reply_markup, {
        inline_keyboard: [[{ text: "Далее ➡️", callback_data: "next" }]],
      });
    });

    await t.step("/start@bot and other private text are routed", async () => {
      telegram.reset();
      await send(update("/start@kicksapp_bot"));
      assert.equal(telegram.state.calls[0].body?.text, WELCOME);

      telegram.reset();
      await send(update("привет"));
      assert.equal(
        telegram.state.calls[0].body?.text,
        "Всё находится в приложении. Нажмите кнопку ниже, чтобы открыть его.",
      );
    });

    await t.step(
      "callback next answers and sends the second screen",
      async () => {
        telegram.reset();
        const r = await send({
          callback_query: {
            id: "q1",
            data: "next",
            message: { chat: { id: 42, type: "private" } },
          },
        });
        assert.equal(r.res.status, 200);
        assert.deepEqual(telegram.state.calls.map((c) => c.method), [
          "answerCallbackQuery",
          "sendMessage",
        ]);
        assert.equal(telegram.state.calls[0].body?.callback_query_id, "q1");
        assert.equal(telegram.state.calls[1].body?.text, BEFORE_START);
        const rows = (telegram.state.calls[1].body?.reply_markup as {
          inline_keyboard: Array<
            Array<{ url?: string; web_app?: { url: string } }>
          >;
        }).inline_keyboard;
        assert.equal(rows[0][0].url, "https://t.me/fc_kickstart_tbs");
        assert.deepEqual(rows[1][0].web_app, { url: APP_URL });
      },
    );

    await t.step("1в: паспорт читается ключом службы и хранится между сообщениями", async () => {
      const reads = supa.state.requests.filter((q) => q.path === "/rest/v1/rpc/club_profile_by_bot");
      assert.equal(reads.length, 1, "один запрос паспорта на несколько сообщений");
      assert.equal(reads[0].method, "POST");
      assert.equal(reads[0].auth, "Bearer test-service-role-key");
      assert.deepEqual(reads[0].body, { p_bot: "kicksapp" }, "паспорт по имени своего бота");
    });

    await t.step("unknown callback only acknowledges", async () => {
      telegram.reset();
      await send({
        callback_query: {
          id: "q2",
          data: "other",
          message: { chat: { id: 42, type: "private" } },
        },
      });
      assert.deepEqual(telegram.state.calls, [{
        method: "answerCallbackQuery",
        body: { callback_query_id: "q2" },
      }]);
    });

    await t.step(
      "group chats and malformed JSON do not call Telegram",
      async () => {
        telegram.reset();
        const group = await send({
          message: { chat: { id: 1, type: "group" }, text: "/start" },
        });
        assert.equal(group.res.status, 200);
        const malformed = await fetch(fn.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
          },
          body: "{",
        });
        assert.equal(malformed.status, 200);
        assert.equal(telegram.state.calls.length, 0);
      },
    );

    for (const status of [403, 429, 500]) {
      await t.step(
        `Telegram ${status} does not break the webhook`,
        async () => {
          telegram.reset();
          telegram.state.status = status;
          telegram.state.text = JSON.stringify({
            ok: false,
            description: `error ${status}`,
          });
          const r = await send(update("/start"));
          assert.equal(r.res.status, 200);
          assert.equal(r.text, "ok");
          assert.equal(telegram.state.calls.length, 1);
        },
      );
    }
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-bot 1в: без паспорта и при ошибке базы тексты нейтральные, webhook работает", async (t) => {
  for (const mode of ["empty", "error", "no-bot-name"] as const) {
    await t.step(mode, async () => {
      const supa = createSupabaseFake();
      const telegram = createTelegramFake();
      if (mode === "empty") supa.state.clubProfile = [];
      else if (mode === "error") supa.state.clubProfileError = "boom";
      const env = envFor(supa.url, telegram.url);
      if (mode === "no-bot-name") delete env.TELEGRAM_BOT_USERNAME;
      const fn = await startFunction("tg-bot", env);
      try {
        const r = await postJson(fn.url, update("/start"), { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET });
        assert.equal(r.res.status, 200);
        assert.equal(telegram.state.calls[0].body?.text, welcomeText(null));
        telegram.reset();
        await postJson(fn.url, {
          callback_query: { id: "q1", data: "next", message: { chat: { id: 42, type: "private" } } },
        }, { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET });
        const second = telegram.state.calls[1].body;
        assert.equal(second?.text, beforeStartText(null));
        assert.ok(!JSON.stringify(second).includes("t.me/"), "без ссылки на канал");
        if (mode === "no-bot-name") {
          assert.equal(supa.state.requests.filter((q) => q.path.includes("club_profile")).length, 0, "без имени бота паспорт не читается");
        }
      } finally {
        await fn.close();
        await telegram.close();
        await supa.close();
      }
    });
  }
});

Deno.test("tg-bot: кнопки «Будет» / «Не будет» в уведомлении о матче", async (t) => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-bot", envFor(supa.url, telegram.url));
  const send = (body: unknown) =>
    postJson(fn.url, body, { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET });
  const INV = "11111111-2222-3333-4444-555555555555";
  const press = (data: string) => ({
    update_id: 5,
    callback_query: {
      id: "cb1",
      from: { id: 77 },
      data,
      message: {
        chat: { id: 77, type: "private" },
        message_id: 9,
        reply_markup: { inline_keyboard: [[{ text: "Пётр: Будет", callback_data: `r:${INV}:y` }, { text: "Пётр: Не будет", callback_data: `r:${INV}:n` }]] },
      },
    },
  });

  try {
    await t.step("записывает ответ через базу под Telegram-аккаунтом нажавшего", async () => {
      supa.reset();
      telegram.reset();
      const r = await send(press(`r:${INV}:y`));
      assert.equal(r.res.status, 200);
      const rpc = supa.state.requests.find((q) => q.path === "/rest/v1/rpc/rsvp_answer_by_telegram");
      assert.deepEqual(rpc?.body, { p_telegram_id: 77, p_invitation: INV, p_response: "yes" });
      assert.deepEqual(telegram.state.calls.map((c) => c.method), ["answerCallbackQuery", "editMessageReplyMarkup"]);
      assert.equal(telegram.state.calls[0].body?.text, "Записано: Иванов Пётр — Будет");
    });

    await t.step("отказ базы показывается нажавшему", async () => {
      supa.reset();
      telegram.reset();
      supa.state.rsvpResult = { ok: false, code: "closed" };
      await send(press(`r:${INV}:n`));
      assert.deepEqual(telegram.state.calls.map((c) => c.method), ["answerCallbackQuery"]);
      assert.equal(telegram.state.calls[0].body?.show_alert, true);
    });

    await t.step("ошибка базы не ломает webhook", async () => {
      supa.reset();
      telegram.reset();
      supa.state.rsvpError = "boom";
      const r = await send(press(`r:${INV}:y`));
      assert.equal(r.res.status, 200);
      assert.equal(telegram.state.calls[0].method, "answerCallbackQuery");
      assert.equal(telegram.state.calls[0].body?.show_alert, true);
    });

    await t.step("чужие кнопки по-прежнему только подтверждаются", async () => {
      supa.reset();
      telegram.reset();
      await send(press("unknown"));
      assert.equal(supa.state.requests.filter((q) => q.path.includes("rsvp_answer_by_telegram")).length, 0);
      assert.deepEqual(telegram.state.calls.map((c) => c.method), ["answerCallbackQuery"]);
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-bot 1236 этап 2: общий бот — свой webhook, ответы от него, клуб по приглашению", async (t) => {
  const SHARED = "654321:SHARED_TOKEN_NOT_REAL";
  const SHARED_SECRET = "shared-webhook-secret";
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-bot", {
    ...envFor(supa.url, telegram.url),
    TELEGRAM_SHARED_WEBHOOK_SECRET: SHARED_SECRET,
    TELEGRAM_SHARED_BOT_TOKEN: SHARED,
    TELEGRAM_SHARED_BOT_USERNAME: "shared_bot",
  });
  const shared = (body: unknown) => postJson(fn.url, body, { "x-telegram-bot-api-secret-token": SHARED_SECRET });
  const B_ROW = { club_id: "b", title: "Академия Б", short_title: null, channel_url: "https://t.me/academy_b" };
  try {
    await t.step("Н2: секрет общего бота — ответ от токена общего бота; Kickstart — от своего", async () => {
      supa.reset(); telegram.reset();
      await shared({ message: { chat: { id: 5, type: "private" }, from: { id: 5 }, text: "/start" } });
      assert.deepEqual(telegram.state.tokens, [SHARED]);
      const guest = telegram.state.calls[0].body;
      assert.match(String(guest?.text), /MyFCApp.*[\s\S]*демоверсию/);
      assert.doesNotMatch(String(guest?.text), /Kickstart|KicksApp|Академия Б/i);
      assert.deepEqual(guest?.reply_markup, { inline_keyboard: [[{ text: "Открыть приложение", web_app: { url: APP_URL + "?app=clubs" } }]] });
      telegram.reset();
      await postJson(fn.url, update("/start"), { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET });
      assert.deepEqual(telegram.state.tokens, [TOKEN]);
      assert.equal(telegram.state.calls[0].body?.text, WELCOME);
    });
    await t.step("Сбой поиска не открывает демо, повтор сохраняет приглашение", async () => {
      const chat = { id: 5, type: "private" };
      const from = { id: 5 };
      const start = (text: string) => shared({ message: { chat, from, text } });
      supa.reset(); telegram.reset();
      await start("/start@myfcapp_bot");
      assert.match(String(telegram.state.calls[0].body?.text), /демоверсию/);
      telegram.reset();
      await start("/booking");
      assert.match(String(telegram.state.calls[0].body?.text), /демоверсию/);
      assert.ok(supa.state.requests.every(q => !q.path.includes("booking")));
      for (const status of [200, 503]) {
        telegram.reset();
        supa.state.botClubStatus = status;
        supa.state.botClub = [{}];
        await start("/start");
        const response = telegram.state.calls[0].body;
        assert.match(String(response?.text), /Не удалось проверить клуб/);
        assert.doesNotMatch(String(response?.text), /демо/);
        assert.deepEqual(response?.reply_markup, { inline_keyboard: [[{ text: "Повторить вход", callback_data: "next" }]] });
      }
      telegram.reset();
      await start("/start@myfcapp_bot club_club-b");
      assert.deepEqual(telegram.state.calls[0].body?.reply_markup, { inline_keyboard: [[{ text: "Повторить вход", callback_data: "next:club-b" }]] });
      supa.state.botClubStatus = 200;
      supa.state.botClub = [B_ROW];
      telegram.reset();
      await shared({ callback_query: { id: "retry", data: "next:club-b", from, message: { chat } } });
      assert.match(JSON.stringify(telegram.state.calls[1].body?.reply_markup), /startapp=club_club-b/);
      telegram.reset();
      await start("/start");
      assert.match(String(telegram.state.calls[0].body?.text), /Академия Б/);
    });
    await t.step("Н3: /start club_<код> — паспорт клуба по коду, «Далее» и «Открыть приложение» несут код", async () => {
      supa.reset(); telegram.reset();
      supa.state.botClub = [B_ROW];
      await shared({ message: { chat: { id: 5, type: "private" }, from: { id: 5 }, text: "/start club_club-b" } });
      const q = supa.state.requests.find((x) => x.path === "/rest/v1/rpc/shared_bot_club_profile");
      assert.deepEqual(q?.body, { p_bot: "shared_bot", p_tg: 5, p_start: "club_club-b" });
      assert.ok(String(telegram.state.calls[0].body?.text).startsWith("Добро пожаловать в Академия Б ⚽"));
      assert.deepEqual((telegram.state.calls[0].body?.reply_markup as { inline_keyboard: unknown }).inline_keyboard, [[{ text: "Далее ➡️", callback_data: "next:club-b" }]]);
      telegram.reset();
      await shared({ callback_query: { id: "q", data: "next:club-b", from: { id: 5 }, message: { chat: { id: 5, type: "private" } } } });
      const rows = (telegram.state.calls[1].body?.reply_markup as { inline_keyboard: Array<Array<{ url?: string }>> }).inline_keyboard;
      assert.equal(rows[0][0].url, "https://t.me/academy_b");
      assert.equal(rows[1][0].url, "https://t.me/shared_bot?startapp=club_club-b");
    });
    await t.step("Н3: код не нашёлся — нейтральные тексты, обычная кнопка приложения", async () => {
      supa.reset(); telegram.reset();
      await shared({ message: { chat: { id: 5, type: "private" }, from: { id: 5 }, text: "/start club_nope" } });
      assert.deepEqual((telegram.state.calls[0].body?.reply_markup as { inline_keyboard: unknown }).inline_keyboard, [[{ text: "Далее ➡️", callback_data: "next" }]]);
    });
    await t.step("З4: «Открыть приложение» без приглашения — отметка общего бота; у Kickstart адрес прежний", async () => {
      const next = { callback_query: { id: "q", data: "next", from: { id: 5 }, message: { chat: { id: 5, type: "private" } } } };
      const appUrl = () => (telegram.state.calls.at(-1)?.body?.reply_markup as { inline_keyboard: Array<Array<{ web_app?: { url: string } }>> })
        .inline_keyboard.flat().find((b) => b.web_app)?.web_app?.url;
      supa.reset(); telegram.reset();
      await shared(next);
      assert.equal(appUrl(), `${APP_URL}?app=clubs`);
      telegram.reset();
      await postJson(fn.url, next, { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET });
      assert.equal(appUrl(), APP_URL);
    });
    await t.step("неверный секрет — 403, общий бот без всех трёх секретов не принимается", async () => {
      const r = await postJson(fn.url, update("/start"), { "x-telegram-bot-api-secret-token": "nope" });
      assert.equal(r.res.status, 403);
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-bot 1236: общий бот без токена — его секрет не принимается", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-bot", { ...envFor(supa.url, telegram.url), TELEGRAM_SHARED_WEBHOOK_SECRET: "s2", TELEGRAM_SHARED_BOT_USERNAME: "shared_bot" });
  try {
    const r = await postJson(fn.url, update("/start"), { "x-telegram-bot-api-secret-token": "s2" });
    assert.equal(r.res.status, 403);
    assert.equal(telegram.state.calls.length, 0);
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});
