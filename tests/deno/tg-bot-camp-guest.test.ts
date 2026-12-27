// tg-bot: подтверждение гостевой заявки на сбор (0480, #1223). Условия Г7, Г8, Г10: docs/acceptance/camp-guest-web-0480.md.
import assert from "node:assert/strict";
import { APP_URL, AUTH_ID, createSupabaseFake, createTelegramFake, envFor, postJson, startFunction, TOKEN, WEBHOOK_SECRET } from "./harness.ts";

const CODE = "0480c0de-0000-4000-8000-000000000001";
const DRAFT = { ok: true, state: "draft", camp: "Летний сбор", child: "Тест Ребенок", tariff: "Футболист", starts_on: "2099-01-03", ends_on: "2099-01-10" };
const SENT = { ok: true, state: "new", camp: "Летний сбор", child: "Тест Ребенок" };
const from = { id: 42, first_name: "Анна", last_name: "Тест" };
const start = { message: { chat: { id: 42, type: "private" }, from, text: `/start cg_${CODE}` } };
const press = (b: string) => ({ callback_query: { id: "q", from, data: `cg:${b}:${CODE}`, message: { message_id: 7, chat: { id: 42, type: "private" } } } });
const SHARED = "654321:SHARED_TEST_TOKEN";

Deno.test("tg-bot: гостевая заявка на сбор", async (t) => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-bot", {
    ...envFor(supa.url, telegram.url),
    LEADS_ENABLED: "1",
    TELEGRAM_SHARED_WEBHOOK_SECRET: "s2",
    TELEGRAM_SHARED_BOT_TOKEN: SHARED,
    TELEGRAM_SHARED_BOT_USERNAME: "shared_bot",
  });
  const send = (body: unknown, secret = WEBHOOK_SECRET) => {
    telegram.reset();
    return postJson(fn.url, body, { "x-telegram-bot-api-secret-token": secret });
  };
  const rpc = (name: string) => supa.state.requests.filter((r) => r.path === `/rest/v1/rpc/camp_guest_${name}_by_telegram`).map((r) => r.body);
  const auth = () => supa.state.requests.filter((r) => r.path.startsWith("/auth/")).map((r) => [r.path, r.body]);
  const texts = () => telegram.state.calls.map((c) => c.body?.text);
  try {
    await t.step("ссылка из формы: черновик с кнопками вместо приветствия", async () => {
      supa.reset();
      supa.state.campGuest = [DRAFT];
      await send(start);
      assert.deepEqual(rpc("open"), [{ p_bot: "kicksapp", p_telegram_id: 42, p_code: CODE }]);
      assert.equal(telegram.state.calls.length, 1);
      assert.match(String(texts()[0]), /Тест Ребенок/);
      assert.equal(auth().length, 0);
    });
    await t.step("кнопка «Отправить заявку»: аккаунт из нажатия, сообщение заменено итогом", async () => {
      supa.reset();
      supa.state.campGuest = [SENT];
      await send(press("y"));
      assert.deepEqual(rpc("confirm"), [{ p_bot: "kicksapp", p_telegram_id: 42, p_code: CODE }]);
      assert.deepEqual(telegram.state.calls.map((c) => c.method), ["answerCallbackQuery", "editMessageText"]);
      assert.match(String(texts()[1]), /Заявка отправлена/);
      assert.equal(auth().length, 0);
    });
    await t.step("новый человек: аккаунт входа как в tg-auth, затем повтор с его ID", async () => {
      supa.reset();
      supa.state.campGuest = [{ ok: false, code: "need_user" }, SENT];
      await send(press("y"));
      assert.deepEqual(auth(), [["/auth/v1/admin/users", { email: "tg42@telegram.invalid", email_confirm: true, user_metadata: { telegram_id: 42, name: "Анна Тест" } }]]);
      assert.deepEqual(rpc("confirm")[1], { p_bot: "kicksapp", p_telegram_id: 42, p_code: CODE, p_auth: AUTH_ID, p_name: "Анна Тест" });
      assert.match(String(texts()[1]), /Заявка отправлена/);
    });
    await t.step("аккаунт входа уже есть: берется его ID", async () => {
      supa.reset();
      supa.state.authCreateError = "User already registered";
      supa.state.campGuest = [{ ok: false, code: "need_user" }, SENT];
      await send(press("y"));
      assert.deepEqual(auth()[1], ["/auth/v1/admin/generate_link", { type: "magiclink", email: "tg42@telegram.invalid" }]);
      assert.equal(rpc("confirm")[1]?.p_auth, AUTH_ID);
    });
    await t.step("аккаунт не создан: заявка не отправлена, кнопки остаются", async () => {
      supa.reset();
      supa.state.authCreateError = "boom";
      supa.state.linkError = "boom";
      supa.state.campGuest = [{ ok: false, code: "need_user" }];
      await send(press("y"));
      assert.equal(rpc("confirm").length, 1);
      assert.deepEqual(telegram.state.calls.map((c) => c.method), ["answerCallbackQuery"]);
    });
    await t.step("«Не отправлять»", async () => {
      supa.reset();
      supa.state.campGuest = [true];
      await send(press("n"));
      assert.deepEqual(rpc("discard"), [{ p_bot: "kicksapp", p_code: CODE }]);
      assert.match(String(texts()[1]), /не отправлена/);
      supa.reset();
      supa.state.campGuest = [false, SENT];
      await send(press("n"));
      assert.match(String(texts()[1]), /на рассмотрении/, "заявка уже отправлена: показываем ее статус");
    });
    await t.step("сбой базы: понятный ответ, а не приветствие", async () => {
      supa.reset();
      await send(start);
      assert.match(String(texts()[0]), /Не получилось/);
      await send(press("y"));
      assert.deepEqual(telegram.state.calls.map((c) => c.method), ["answerCallbackQuery"]);
      await send(press("n"));
      assert.deepEqual(telegram.state.calls.map((c) => c.method), ["answerCallbackQuery"]);
    });
    await t.step("общий бот: свое имя, свой токен, своя кнопка приложения", async () => {
      supa.reset();
      supa.state.campGuest = [SENT];
      await send(start, "s2");
      assert.equal(rpc("open")[0]?.p_bot, "shared_bot");
      assert.deepEqual(telegram.state.tokens, [SHARED]);
      assert.ok(JSON.stringify(telegram.state.calls[0].body?.reply_markup).includes(`${APP_URL}?app=clubs`));
      assert.notEqual(TOKEN, SHARED);
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});
