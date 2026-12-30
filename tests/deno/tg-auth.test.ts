import assert from "node:assert/strict";
import { signInitData } from "../../supabase/functions/tg-auth/init-data.js";
import {
  AUTH_ID,
  createSupabaseFake,
  createTelegramFake,
  envFor,
  OTHER_AUTH_ID,
  postJson,
  startFunction,
  TOKEN,
} from "./harness.ts";

const now = Math.floor(Date.now() / 1000);
const payload = async (
  overrides: Record<string, string> = {},
  token = TOKEN,
) => ({
  initData: await signInitData(
    {
      auth_date: String(now - 30),
      query_id: "AAH",
      user: JSON.stringify({ id: 42, first_name: "Ivan", last_name: "Petrov" }),
      ...overrides,
    },
    token,
  ),
});

Deno.test("tg-auth 1236 этап 2: клуб при входе через два бота", async (t) => {
  const SHARED = "654321:SHARED_TOKEN_NOT_REAL";
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-auth", {
    ...envFor(supa.url, telegram.url),
    TELEGRAM_SHARED_BOT_TOKEN: SHARED,
    TELEGRAM_SHARED_BOT_USERNAME: "shared_bot",
  });
  const send = (body: unknown) => postJson(fn.url, body);
  // Б1 (0387): бот Kickstart — auth_login_club, общий бот — auth_shared_login_club
  const rpcBody = (fnName = "auth_login_club") => supa.state.requests.find((q) => q.path === `/rest/v1/rpc/${fnName}`)?.body;
  try {
    await t.step("Л2: новый человек в боте Kickstart получает клуб от базы", async () => {
      supa.reset();
      const r = await send(await payload());
      assert.equal(r.res.status, 200);
      assert.deepEqual(rpcBody(), { p_bot: "kicksapp", p_start: null, p_user_club: null });
      assert.equal(supa.state.users[0].club_id, "club-k");
    });
    await t.step("Л3: общий бот: параметр запуска из подписи уходит в базу", async () => {
      supa.reset();
      supa.state.loginClub = { club: "club-b" };
      const r = await send(await payload({ start_param: "club_club-b" }, SHARED));
      assert.equal(r.res.status, 200);
      assert.deepEqual(rpcBody("auth_shared_login_club"), { p_bot: "shared_bot", p_start: "club_club-b", p_user_club: null });
      assert.equal(supa.state.users[0].club_id, "club-b");
    });
    await t.step("Л3: без приглашения — 403 no_club_invite, аккаунт не создаётся", async () => {
      supa.reset();
      supa.state.loginClub = { error: "no_club_invite" };
      const r = await send(await payload({}, SHARED));
      assert.equal(r.res.status, 403);
      assert.deepEqual(r.data, { error: "no_club_invite" });
      assert.equal(supa.state.users.length, 0);
      assert.equal(supa.state.requests.filter((q) => q.path.startsWith("/auth/v1/")).length, 0);
    });
    // docs/FIRST_CLUB_LIMITS_ACCEPTANCE.md, Л1-Л7
    const newHits = () => supa.state.requests.filter((q) => q.path === "/rest/v1/rpc/rate_limit_hit" && !String(q.body?.k).startsWith("tg:")).map((q) => q.body);
    await t.step("Л1, Л2: общий бот — 120 новых в час на клуб, лимит соседнего клуба не мешает", async () => {
      supa.reset();
      supa.state.loginClub = { club: "club-b" };
      supa.state.rates["new_users:club-a"] = false;
      supa.state.rates["new_users:club-k"] = false;
      supa.state.rates.new_users = false;
      const r = await send(await payload({ start_param: "club_b" }, SHARED));
      assert.equal(r.res.status, 200);
      assert.deepEqual(newHits(), [{ k: "new_users:club-b", max_hits: 120, window_seconds: 3600 }]);
    });
    await t.step("Л1, Л5: лимит своего клуба исчерпан — 429, аккаунт не создаётся, известный человек входит", async () => {
      supa.reset();
      supa.state.loginClub = { club: "club-b" };
      supa.state.rates["new_users:club-b"] = false;
      const r = await send(await payload({ start_param: "club_b" }, SHARED));
      assert.equal(r.res.status, 429);
      assert.equal(r.res.headers.get("retry-after"), "3600");
      assert.equal(supa.state.requests.filter((q) => q.path.startsWith("/auth/v1/")).length, 0);
      supa.state.users = [{ id: AUTH_ID, telegram_id: 42, club_id: "club-b" }];
      assert.equal((await send(await payload({}, SHARED))).res.status, 200);
    });
    await t.step("Л3: бот Kickstart — свой ключ клуба, 30 в час", async () => {
      supa.reset();
      assert.equal((await send(await payload())).res.status, 200);
      assert.deepEqual(newHits(), [{ k: "new_users:club-k", max_hits: 30, window_seconds: 3600 }]);
    });
    await t.step("Л7: отказ без ссылки лимит не расходует", async () => {
      supa.reset();
      supa.state.loginClub = { error: "no_club_invite" };
      assert.equal((await send(await payload({}, SHARED))).res.status, 403);
      assert.deepEqual(newHits(), []);
    });
    const START = "new_" + "a".repeat(32);
    const CLUB = { title: "Клуб", short_title: null, currency: "RUB", time_zone: "Europe/Moscow" };
    const authCalls = () => supa.state.requests.filter((q) => q.path.startsWith("/auth/v1/")).length;
    await t.step("0446 К1: рабочая ссылка new_ без формы — 403 create_club, аккаунта нет", async () => {
      supa.reset();
      const r = await send(await payload({ start_param: START }, SHARED));
      assert.equal(r.res.status, 403);
      assert.deepEqual(r.data, { error: "create_club" });
      assert.deepEqual(rpcBody("club_invite_ok"), { p_start: START });
      assert.equal(authCalls(), 0);
    });
    await t.step("0446 К4: недействующая ссылка — 403, даже с формой", async () => {
      supa.reset();
      supa.state.inviteOk = false;
      const r = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: CLUB });
      assert.equal(r.res.status, 403);
      assert.deepEqual(r.data, { error: "club_link_inactive" });
      assert.equal(authCalls(), 0);
    });
    await t.step("0446 К2: форма создает клуб, telegram_id и бот из подписи, лишние поля не уходят", async () => {
      supa.reset();
      const r = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: { ...CLUB, bot: "kicksapp" }, p_telegram_id: 7 });
      assert.equal(r.res.status, 200);
      assert.ok((r.data as { token_hash: string }).token_hash);
      assert.equal((r.data as { created_club_id: string }).created_club_id, "club-new");
      assert.deepEqual(rpcBody("club_self_create"), { p_bot: "shared_bot", p_start: START, p_user: AUTH_ID, p_telegram_id: 42, p_name: "Ivan Petrov", p: CLUB });
      // К6: повтор после потерянного ответа — обычный вход, второй клуб не создается
      supa.state.loginClub = { club: "club-new" };
      const again = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: CLUB });
      assert.equal(again.res.status, 200);
      assert.equal(Object.hasOwn(again.data as object, "created_club_id"), false);
      assert.equal(supa.state.requests.filter((q) => q.path === "/rest/v1/rpc/club_self_create").length, 1);
    });
    await t.step("Л4: создание клуба считается отдельно от новых людей", async () => {
      supa.reset();
      supa.state.rates.new_users = false;
      const r = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: CLUB });
      assert.equal(r.res.status, 200);
      assert.deepEqual(newHits(), [{ k: "new_clubs", max_hits: 30, window_seconds: 3600 }]);
    });
    for (const [code, status, error] of [["P0002", 403, "club_link_inactive"], ["22023", 400, "bad_club"], ["55000", 500, "club_create"]] as const) {
      await t.step(`0446: отказ базы ${code} — ${status} ${error}`, async () => {
        supa.reset();
        supa.state.selfCreateError = { code, message: "x" };
        const r = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: CLUB });
        assert.equal(r.res.status, status);
        assert.equal((r.data as { error: string }).error, error);
      });
    }
    await t.step("0446 К7: в боте Kickstart ссылка new_ клуб не создает", async () => {
      supa.reset();
      const r = await send({ ...(await payload({ start_param: START })), create_club: CLUB });
      assert.equal(r.res.status, 200);
      assert.equal(rpcBody("club_self_create"), undefined);
      assert.equal(rpcBody("club_invite_ok"), undefined);
    });
    await t.step("0446 К10: миграции нет — прежний отказ no_club_invite", async () => {
      supa.reset();
      supa.state.inviteOk = null;
      const r = await send(await payload({ start_param: START }, SHARED));
      assert.equal(r.res.status, 403);
      assert.deepEqual(r.data, { error: "no_club_invite" });
    });
    await t.step("Л4/Р1: человек другого клуба — 403 other_club, клуб не меняется", async () => {
      supa.reset();
      supa.state.users = [{ id: AUTH_ID, telegram_id: 42, club_id: "club-k" }];
      supa.state.loginClub = { error: "other_club" };
      const r = await send(await payload({ start_param: "club_club-b" }, SHARED));
      assert.equal(r.res.status, 403);
      assert.deepEqual(r.data, { error: "other_club" });
      assert.deepEqual(rpcBody("auth_shared_login_club"), { p_bot: "shared_bot", p_start: "club_club-b", p_user_club: "club-k" });
      assert.equal(supa.state.users[0].club_id, "club-k");
    });
    const other = () => {
      supa.reset();
      supa.state.users = [{ id: AUTH_ID, telegram_id: 42, club_id: "club-k" }];
      supa.state.loginClub = { error: "other_club" };
    };
    await t.step("0450 В1: владелец приложения входит в общий бот, клуб не меняется", async () => {
      other();
      supa.state.appOwnerOk = true;
      const r = await send(await payload({ start_param: "new_" + "a".repeat(32) }, SHARED));
      assert.equal(r.res.status, 200);
      assert.ok((r.data as { token_hash: string }).token_hash);
      assert.deepEqual(rpcBody("app_owner_ok"), { p_telegram_id: 42 });
      assert.equal(supa.state.users[0].club_id, "club-k");
      assert.equal(rpcBody("club_invite_ok"), undefined); // своя ссылка не расходуется
    });
    for (const [name, value] of [["В2: без права", false], ["В6: миграции 0450 нет", null]] as const) {
      await t.step(`0450 ${name} — прежний 403 other_club`, async () => {
        other();
        supa.state.appOwnerOk = value;
        const r = await send(await payload({}, SHARED));
        assert.equal(r.res.status, 403);
        assert.deepEqual(r.data, { error: "other_club" });
        assert.equal(authCalls(), 0);
      });
    }
    await t.step("0450 В2: в боте Kickstart и при no_club_invite право не спрашивается", async () => {
      other();
      supa.state.appOwnerOk = true;
      assert.equal((await send(await payload())).res.status, 403);
      supa.state.loginClub = { error: "no_club_invite" };
      assert.equal((await send(await payload({}, SHARED))).res.status, 403);
      assert.equal(rpcBody("app_owner_ok"), undefined);
    });
    await t.step("0450 В4: username_only сообщает, какой бот открыт", async () => {
      other();
      assert.equal(((await send({ ...(await payload({}, SHARED)), username_only: true })).data as { shared: boolean }).shared, true);
      assert.equal(((await send({ ...(await payload()), username_only: true })).data as { shared: boolean }).shared, false);
    });
    const guest = () => {
      other();
      supa.state.guestCanMove = true;
    };
    await t.step("0457 Г1, Г6: гостю Kickstart форма с отметкой перехода; без подтверждения клуб не создается", async () => {
      guest();
      for (const extra of [{}, { create_club: CLUB }, { create_club: { ...CLUB, move: "true" } }]) {
        const r = await send({ ...(await payload({ start_param: START }, SHARED)), ...extra });
        assert.equal(r.res.status, 403);
        assert.deepEqual(r.data, { error: "create_club", move: true });
      }
      assert.deepEqual(rpcBody("club_guest_can_move"), { p_telegram_id: 42 });
      assert.equal(rpcBody("club_self_create"), undefined);
      assert.equal(authCalls(), 0);
    });
    await t.step("0457 Г4: с подтверждением клуб создается", async () => {
      guest();
      const r = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: { ...CLUB, move: true } });
      assert.equal(r.res.status, 200);
      assert.deepEqual(rpcBody("club_self_create"), { p_bot: "shared_bot", p_start: START, p_user: AUTH_ID, p_telegram_id: 42, p_name: "Ivan Petrov", p: { ...CLUB, move: true } });
    });
    await t.step("0457 Г5: роль появилась, пока заполняли форму — 403 other_club", async () => {
      guest();
      supa.state.selfCreateError = { code: "55000", message: "user has club" };
      const r = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: { ...CLUB, move: true } });
      assert.equal(r.res.status, 403);
      assert.deepEqual(r.data, { error: "other_club" });
    });
    await t.step("0457: недействующая ссылка гостю — 403 club_link_inactive", async () => {
      guest();
      supa.state.inviteOk = false;
      assert.deepEqual((await send(await payload({ start_param: START }, SHARED))).data, { error: "club_link_inactive" });
    });
    for (const [name, value] of [["Г3: есть роль или заявка", false], ["Г9: миграции 0457 нет", null]] as const) {
      await t.step(`0457 ${name} — прежний 403 other_club`, async () => {
        other();
        supa.state.guestCanMove = value;
        const r = await send({ ...(await payload({ start_param: START }, SHARED)), create_club: { ...CLUB, move: true } });
        assert.equal(r.res.status, 403);
        assert.deepEqual(r.data, { error: "other_club" });
        assert.equal(rpcBody("club_self_create"), undefined);
      });
    }
    await t.step("0457: без ссылки new_ и в боте Kickstart переход не проверяется", async () => {
      guest();
      await send(await payload({}, SHARED));
      await send(await payload({ start_param: START }));
      assert.equal(rpcBody("club_guest_can_move"), undefined);
    });
    await t.step("С1: известный человек без клуба получает клуб", async () => {
      supa.reset();
      supa.state.users = [{ id: AUTH_ID, telegram_id: 42, club_id: null }];
      const r = await send(await payload());
      assert.equal(r.res.status, 200);
      assert.equal(supa.state.users[0].club_id, "club-k");
    });
    await t.step("ошибка базы при выборе клуба — 500, аккаунт не создаётся", async () => {
      supa.reset();
      supa.state.loginClubError = "boom";
      const r = await send(await payload());
      assert.equal(r.res.status, 500);
      assert.equal((r.data as { error: string }).error, "login_club");
      assert.equal(supa.state.users.length, 0);
    });
    await t.step("Л1: подпись неизвестного бота — 401 bad_hash", async () => {
      supa.reset();
      const r = await send(await payload({}, "999:OTHER"));
      assert.equal(r.res.status, 401);
      assert.deepEqual(r.data, { error: "unauthorized", reason: "bad_hash" });
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-auth 1236: без имени бота вход как до этапа 2 (клуб не выбирается)", async () => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const env = envFor(supa.url, telegram.url);
  delete env.TELEGRAM_BOT_USERNAME;
  const fn = await startFunction("tg-auth", env);
  try {
    const r = await postJson(fn.url, await payload());
    assert.equal(r.res.status, 200);
    assert.equal(supa.state.requests.filter((q) => q.path === "/rest/v1/rpc/auth_login_club").length, 0);
    assert.equal(supa.state.users[0].club_id, undefined);
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});

Deno.test("tg-auth: HTTP → Supabase Auth/PostgREST", async (t) => {
  const supa = createSupabaseFake();
  const telegram = createTelegramFake();
  const fn = await startFunction("tg-auth", envFor(supa.url, telegram.url));
  const send = (body: unknown) => postJson(fn.url, body);

  try {
    await t.step("OPTIONS, wrong method and malformed body", async () => {
      const options = await fetch(fn.url, { method: "OPTIONS" });
      assert.equal(options.status, 204);
      assert.equal(
        options.headers.get("access-control-allow-origin"),
        "https://app.test",
      );

      const get = await fetch(fn.url, { method: "GET" });
      assert.equal(get.status, 405);

      const malformed = await fetch(fn.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{",
      });
      assert.equal(malformed.status, 400);

      const empty = await send({});
      assert.equal(empty.res.status, 401);
      assert.deepEqual(empty.data, { error: "unauthorized", reason: "empty" });
    });

    await t.step(
      "bad and expired signatures are rejected before Supabase",
      async () => {
        supa.reset();
        const bad = await send(await payload({}, "other:token"));
        assert.equal(bad.res.status, 401);
        assert.deepEqual(bad.data, {
          error: "unauthorized",
          reason: "bad_hash",
        });
        assert.equal(supa.state.requests.length, 0);

        const expired = await send(
          await payload({ auth_date: String(now - 7200) }),
        );
        assert.equal(expired.res.status, 401);
        assert.deepEqual(expired.data, {
          error: "unauthorized",
          reason: "expired",
        });
        assert.equal(supa.state.requests.length, 0);
      },
    );

    await t.step(
      "new user is created in Auth and linked in users",
      async () => {
        supa.reset();
        const r = await send(await payload());
        assert.equal(r.res.status, 200);
        assert.deepEqual(r.data, {
          token_hash: "token-1",
          email: "tg42@telegram.invalid",
        });
        assert.deepEqual(supa.state.users, [{
          id: AUTH_ID,
          telegram_id: 42,
          display_name: "Ivan Petrov",
          club_id: "club-k", // #1236 этап 2: клуб от базы (auth_login_club)
          telegram_username: null, // ник 0218: в initData его нет
        }]);
        const paths = supa.state.requests.map((x) => `${x.method} ${x.path}`);
        assert.ok(paths.includes("POST /auth/v1/admin/users"));
        assert.ok(paths.includes("POST /auth/v1/admin/generate_link"));
        assert.ok(paths.includes("POST /rest/v1/users"));
      },
    );

    await t.step(
      "concurrent insert with the same Auth ID succeeds with a single row",
      async () => {
        supa.reset();
        supa.state.usersInsertConflictRow = {
          id: AUTH_ID,
          telegram_id: 42,
          display_name: "Concurrent Winner",
        };
        const r = await send(await payload());
        assert.equal(r.res.status, 200);
        // Сохранилась именно конкурентная строка: строку из текущего INSERT fake не добавлял.
        assert.deepEqual(supa.state.users, [{
          id: AUTH_ID,
          telegram_id: 42,
          display_name: "Concurrent Winner",
          telegram_username: null,
        }]);
        const paths = supa.state.requests.map((x) => `${x.method} ${x.path}`);
        const insert = paths.indexOf("POST /rest/v1/users");
        const verifyGet = paths.indexOf("GET /rest/v1/users", insert + 1);
        assert.ok(insert >= 0);
        assert.ok(verifyGet > insert); // строка перечитана после вставки
      },
    );

    await t.step(
      "concurrent insert with another Auth ID returns 409 and keeps that row",
      async () => {
        supa.reset();
        supa.state.usersInsertConflictRow = {
          id: OTHER_AUTH_ID,
          telegram_id: 42,
          display_name: "Other Account",
        };
        const r = await send(await payload());
        assert.equal(r.res.status, 409);
        assert.deepEqual(r.data, { error: "identity_mismatch" });
        assert.deepEqual(supa.state.users, [{
          id: OTHER_AUTH_ID,
          telegram_id: 42,
          display_name: "Other Account",
        }]);
      },
    );

    await t.step(
      "insert error without a concurrent row returns 500 and creates nothing",
      async () => {
        supa.reset();
        supa.state.usersInsertError = "insert failed";
        const r = await send(await payload());
        assert.equal(r.res.status, 500);
        assert.deepEqual(r.data, {
          error: "users_insert",
          detail: "insert failed",
        });
        assert.deepEqual(supa.state.users, []);
      },
    );

    await t.step("known user is not inserted again", async () => {
      supa.reset();
      supa.state.users = [{
        id: AUTH_ID,
        telegram_id: 42,
        display_name: "Ivan Petrov",
      }];
      const r = await send(await payload());
      assert.equal(r.res.status, 200);
      assert.equal(supa.state.users.length, 1);
      assert.equal(
        supa.state.requests.filter((x) =>
          x.method === "POST" && x.path === "/rest/v1/users"
        ).length,
        0,
      );
    });

    await t.step("already-registered Auth error is tolerated", async () => {
      supa.reset();
      supa.state.authCreateError = "User already registered";
      supa.state.users = [{ id: AUTH_ID, telegram_id: 42 }];
      const r = await send(await payload());
      assert.equal(r.res.status, 200);
    });

    await t.step("per-user rate limit returns 429", async () => {
      supa.reset();
      supa.state.rates["tg:42"] = false;
      const r = await send(await payload());
      assert.equal(r.res.status, 429);
      assert.deepEqual(r.data, { error: "rate_limited" });
      assert.equal(r.res.headers.get("retry-after"), "600");
      assert.equal(
        supa.state.requests.filter((x) => x.path === "/auth/v1/admin/users")
          .length,
        0,
      );
    });

    await t.step("new-users rate limit returns 429", async () => {
      supa.reset();
      supa.state.rates["tg:42"] = true;
      supa.state.rates["new_users:club-k"] = false;
      const r = await send(await payload());
      assert.equal(r.res.status, 429);
      assert.equal(r.res.headers.get("retry-after"), "3600");
    });

    await t.step("identity mismatch returns 409", async () => {
      supa.reset();
      supa.state.users = [{ id: OTHER_AUTH_ID, telegram_id: 42 }];
      const r = await send(await payload());
      assert.equal(r.res.status, 409);
      assert.deepEqual(r.data, { error: "identity_mismatch" });
      assert.equal(supa.state.users[0].id, OTHER_AUTH_ID);
    });

    await t.step("Supabase failures are reported with their code", async () => {
      supa.reset();
      supa.state.rateError = "limiter down";
      let r = await send(await payload());
      assert.equal(r.res.status, 500);
      assert.match(
        String((r.data as { detail?: string }).detail),
        /rate_limit: limiter down/,
      );

      supa.reset();
      supa.state.usersSelectError = "users down";
      r = await send(await payload());
      assert.equal(r.res.status, 500);
      assert.deepEqual(r.data, { error: "users_select", detail: "users down" });

      supa.reset();
      supa.state.authCreateError = "create failed";
      r = await send(await payload());
      assert.equal(r.res.status, 500);
      assert.deepEqual(r.data, {
        error: "auth_create",
        detail: "create failed",
      });

      supa.reset();
      supa.state.linkError = "link failed";
      r = await send(await payload());
      assert.equal(r.res.status, 500);
      assert.deepEqual(r.data, { error: "auth_link", detail: "link failed" });

      supa.reset();
      supa.state.usersInsertError = "insert failed";
      r = await send(await payload());
      assert.equal(r.res.status, 500);
      assert.deepEqual(r.data, {
        error: "users_insert",
        detail: "insert failed",
      });
    });
  } finally {
    await fn.close();
    await telegram.close();
    await supa.close();
  }
});
