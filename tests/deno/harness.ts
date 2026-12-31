export const TOKEN = "123456:TEST_TOKEN_NOT_REAL";
export const WEBHOOK_SECRET = "test-webhook-secret";
export const NOTIFY_SECRET = "test-notify-secret";
export const APP_URL = "https://mini.test/";
export const AUTH_ID = "00000000-0000-0000-0000-000000000001";
export const OTHER_AUTH_ID = "00000000-0000-0000-0000-000000000002";

type Json = Record<string, unknown>;

export interface SupabaseState {
  rates: Record<string, boolean | boolean[]>;
  rateError: string | null;
  users: Array<
    { id: string; telegram_id: number; display_name?: string | null; club_id?: string | null }
  >;
  authId: string;
  authCreateError: string | null;
  linkError: string | null;
  usersSelectError: string | null;
  usersInsertError: string | null;
  // конкурентная вставка профиля (#816): строку уже создал другой запрос
  usersInsertConflictRow: { id: string; telegram_id: number; display_name?: string | null } | null;
  claimError: string | null;
  // tg-notify читает вид уведомления отдельно (0293): id → kind; kindsError — сбой этого чтения
  notificationKinds: Record<string, string>;
  kindsError: string | null;
  notifications: Array<{ id: string; telegram_id: number; text: string; buttons?: unknown; claim_token?: string }>;
  rsvpResult: Json;
  rsvpError: string | null;
  bookingResults: Record<string, Json>;
  bookingError: string | null;
  // tg-bot, гостевая заявка на сбор (camp_guest_*_by_telegram, 0480): ответы по порядку вызовов; нет ответа — ошибка базы
  campGuest: unknown[];
  finish: Array<
    { id: string; ok: boolean; err: string | null; give_up: boolean; token: string | null }
  >;
  // tg-notify перед отправкой продлевает закрепление (renew_notifications, 0220)
  renewed: Array<{ id: string; token: string | null }>;
  renewChats: Array<{ id: string; chat: number | null }>
  renewResults: boolean[];
  renewError: string | null;
  renewDelayMs: number;
  // tg-notify после 429: какие строки возвращены в очередь (release_notifications, 0184)
  released: Array<{ ids: string[]; token: string | null }>;
  releaseError: string | null;
  requests: Array<
    { method: string; path: string; query: string; body: Json | null; auth?: string; size?: number }
  >;
  // camp-docs: ответы функций базы и хранилища
  docBegin: Json;
  docBeginError: { code: string; message: string } | null;
  docPath: string;
  docPathError: { code: string; message: string } | null;
  docFinishError: { code: string; message: string } | null;
  storageUploadStatus: number;
  storageSignStatus: number;
  docStatus: string | null;
  docStatusError: string | null;
  // tg-bot читает паспорт клуба своего бота (rpc/club_profile_by_bot, 0361): строки ответа или ошибка
  clubProfile: Json[];
  clubProfileError: string | null;
  // tg-auth выбирает клуб при входе (rpc/auth_login_club, 0362): ответ базы или ошибка
  loginClub: Json;
  loginClubError: string | null;
  // club-export (0447): ответы функций базы по имени и сбой хранилища; загруженный файл лежит в exportFile
  exportRpc: Record<string, (body: Json | null) => unknown>;
  exportUploadStatus: number;
  exportFile: Uint8Array | null;
  // tg-auth, ссылка new_<код> (rpc/club_invite_ok и rpc/club_self_create, 0446); inviteOk null — миграции нет
  inviteOk: boolean | null;
  // tg-auth, владелец приложения в общем боте (rpc/app_owner_ok, 0450); null — миграции нет
  appOwnerOk: boolean | null;
  selfCreateError: { code: string; message: string } | null;
  // tg-auth, гость Kickstart может перейти в свой клуб (rpc/club_guest_can_move, 0457); null — миграции нет
  guestCanMove: boolean | null;
  // tg-notify: бот клуба получателя (rpc/notify_bots, 0362); null — всем «kicksapp»
  notifyBots: Record<string, string | null> | null;
  notifyBotsError: string | null;
  // tg-bot, общий бот: паспорт для текстов (rpc/shared_bot_club_profile, 0362)
  botClub: Json[];
  botClubStatus: number;
}

function freshState(): SupabaseState {
  return {
    rates: {},
    rateError: null,
    users: [],
    authId: AUTH_ID,
    authCreateError: null,
    linkError: null,
    usersSelectError: null,
    usersInsertError: null,
    usersInsertConflictRow: null,
    claimError: null,
    notificationKinds: {},
    kindsError: null,
    notifications: [],
    rsvpResult: { ok: true, player: "Иванов Пётр" },
    rsvpError: null,
    bookingResults: {},
    bookingError: null,
    campGuest: [],
    finish: [],
    renewed: [],
    renewChats: [],
    renewResults: [],
    renewError: null,
    renewDelayMs: 0,
    released: [],
    releaseError: null,
    requests: [],
    docBegin: {},
    docBeginError: null,
    docPath: "",
    docPathError: null,
    docFinishError: null,
    storageUploadStatus: 200,
    storageSignStatus: 200,
    docStatus: null,
    docStatusError: null,
    clubProfile: [{
      club_id: "00000000-0000-0000-0000-000000000001",
      title: "FC KickStart Tbilisi",
      short_title: "FC KickStart",
      channel_url: "https://t.me/fc_kickstart_tbs",
      admin_chat_url: "https://t.me/fc_kickstart_tbs_admin",
      installment_chat_url: "https://t.me/coach_siordia",
      branches: [],
    }],
    clubProfileError: null,
    loginClub: { club: "club-k" },
    loginClubError: null,
    exportRpc: {},
    exportUploadStatus: 200,
    exportFile: null,
    inviteOk: true,
    appOwnerOk: false,
    selfCreateError: null,
    guestCanMove: false,
    notifyBots: null,
    notifyBotsError: null,
    botClub: [],
    botClubStatus: 200,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function postgrestError(message: string): Response {
  return json({ code: "XX000", message, details: null, hint: null }, 400);
}

function takeRate(state: SupabaseState, key: string): boolean {
  const value = state.rates[key];
  if (Array.isArray(value)) return value.length === 0 ? true : value.shift()!;
  return value ?? true;
}

async function bodyOf(req: Request): Promise<Json | null> {
  const text = await req.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

export function createSupabaseFake() {
  const state = freshState();
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1" }, async (req) => {
    const url = new URL(req.url);
    const raw = new Uint8Array(await req.arrayBuffer());
    let body: Json | null = null;
    try {
      body = raw.length ? JSON.parse(new TextDecoder().decode(raw)) as Json : null;
    } catch {
      body = null;
    }
    state.requests.push({
      method: req.method,
      path: url.pathname,
      query: url.search,
      body,
      auth: req.headers.get("authorization") ?? "",
      size: raw.length,
    });

    const pgError = (e: { code: string; message: string }) =>
      json({ code: e.code, message: e.message, details: null, hint: null }, e.code === "42501" ? 403 : 400);
    if (url.pathname === "/rest/v1/rpc/camp_document_begin") {
      return state.docBeginError ? pgError(state.docBeginError) : json(state.docBegin);
    }
    if (url.pathname === "/rest/v1/rpc/camp_document_path") {
      return state.docPathError ? pgError(state.docPathError) : json(state.docPath);
    }
    if (url.pathname === "/rest/v1/rpc/camp_document_finish") {
      return state.docFinishError ? pgError(state.docFinishError) : new Response(null, { status: 204 });
    }
    if (url.pathname === "/rest/v1/camp_documents" && req.method === "GET") {
      if (state.docStatusError) return postgrestError(state.docStatusError);
      return json(state.docStatus ? [{ status: state.docStatus }] : []);
    }
    if (url.pathname.startsWith("/storage/v1/object/sign/camp-docs/") && req.method === "POST") {
      if (state.storageSignStatus !== 200) return json({ message: "sign failed" }, state.storageSignStatus);
      return json({ signedURL: url.pathname.replace("/storage/v1", "") + "?token=signed-test-token" });
    }
    if (url.pathname.startsWith("/storage/v1/object/camp-docs") && (req.method === "POST" || req.method === "DELETE")) {
      if (req.method === "POST" && state.storageUploadStatus !== 200) return json({ message: "upload failed" }, state.storageUploadStatus);
      return json(req.method === "POST" ? { Key: url.pathname, Id: "x" } : []);
    }

    if (url.pathname.startsWith("/rest/v1/rpc/club_export_")) {
      const out = state.exportRpc[url.pathname.split("/").pop()!]?.(body) ?? null;
      return out && typeof out === "object" && "code" in out ? pgError(out as { code: string; message: string }) : json(out);
    }
    if (url.pathname.startsWith("/storage/v1/object/sign/club-exports/")) {
      if (state.storageSignStatus !== 200) return json({ message: "sign failed" }, state.storageSignStatus);
      return json({ signedURL: url.pathname.replace("/storage/v1", "") + "?token=signed-test-token" });
    }
    if (url.pathname.startsWith("/storage/v1/object/club-exports")) {
      if (req.method === "DELETE") return json([]);
      if (state.exportUploadStatus !== 200) return json({ message: "upload failed" }, state.exportUploadStatus);
      state.exportFile = raw;
      return json({ Key: url.pathname, Id: "x" });
    }

    if (url.pathname === "/rest/v1/rpc/club_profile_by_bot") {
      if (state.clubProfileError) return postgrestError(state.clubProfileError);
      return json(state.clubProfile);
    }

    if (url.pathname === "/rest/v1/rpc/rate_limit_hit") {
      if (state.rateError) return postgrestError(state.rateError);
      return json(takeRate(state, String(body?.k ?? "")));
    }

    if (url.pathname === "/rest/v1/rpc/claim_notifications") {
      if (state.claimError) return postgrestError(state.claimError);
      return json(state.notifications);
    }

    if (url.pathname === "/rest/v1/notifications" && req.method === "GET") {
      if (state.kindsError) return postgrestError(state.kindsError);
      const m = /^in\.\((.*)\)$/.exec(url.searchParams.get("id") ?? "");
      const ids = m ? m[1].split(",").map((x) => x.replace(/"/g, "")) : [];
      return json(ids.filter((id) => id in state.notificationKinds).map((id) => ({ id, kind: state.notificationKinds[id] })));
    }

    if (url.pathname === "/rest/v1/rpc/rsvp_answer_by_telegram") {
      if (state.rsvpError) return postgrestError(state.rsvpError);
      return json(state.rsvpResult);
    }

    if (/^\/rest\/v1\/rpc\/(booking_options_by_telegram|booking_signup_by_telegram|waitlist_join_by_telegram)$/.test(url.pathname)) {
      if (state.bookingError) return postgrestError(state.bookingError);
      return json(state.bookingResults[url.pathname.split("/").pop()!] ?? { ok: false, code: "error" });
    }

    if (/^\/rest\/v1\/rpc\/camp_guest_(open|confirm|discard)_by_telegram$/.test(url.pathname)) {
      return state.campGuest.length ? json(state.campGuest.shift()) : postgrestError("camp guest failed");
    }

    if (url.pathname === "/rest/v1/rpc/renew_notifications_v2") {
      if (state.renewError) return postgrestError(state.renewError);
      if (state.renewDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.renewDelayMs));
      }
      state.renewChats.push({ id: String(body?.i ?? ''), chat: (body?.expected_chat as number | null) ?? null });
      state.renewed.push({
        id: String(body?.i ?? ""),
        token: (body?.token as string | null) ?? null,
      });
      return json(state.renewResults.length ? state.renewResults.shift()! : true);
    }

    if (url.pathname === "/rest/v1/rpc/release_notifications") {
      if (state.releaseError) return postgrestError(state.releaseError);
      const ids = Array.isArray(body?.ids) ? (body?.ids as unknown[]).map(String) : [];
      state.released.push({ ids, token: (body?.token as string | null) ?? null });
      return json(ids.length);
    }

    if (url.pathname === "/rest/v1/rpc/finish_notification") {
      state.finish.push({
        id: String(body?.i ?? ""),
        ok: Boolean(body?.ok),
        err: (body?.err as string | null) ?? null,
        give_up: Boolean(body?.give_up),
        token: (body?.token as string | null) ?? null,
      });
      return new Response(null, { status: 204 });
    }

    if (url.pathname === "/rest/v1/users" && req.method === "GET") {
      if (state.usersSelectError) return postgrestError(state.usersSelectError);
      const telegramId = Number(
        String(url.searchParams.get("telegram_id") ?? "").replace(/^eq\./, ""),
      );
      return json(state.users.filter((u) => u.telegram_id === telegramId));
    }

    if (url.pathname === "/rest/v1/rpc/shared_bot_club_profile") {
      return json(state.botClub, state.botClubStatus);
    }

    if (url.pathname === "/rest/v1/rpc/notify_bots") {
      if (state.notifyBotsError) return postgrestError(state.notifyBotsError);
      const ids = Array.isArray(body?.p_tg) ? (body?.p_tg as number[]) : [];
      return json(ids.map((id) => ({
        telegram_id: id,
        bot_username: state.notifyBots ? (state.notifyBots[String(id)] ?? null) : "kicksapp",
      })));
    }

    if (url.pathname === "/rest/v1/rpc/auth_login_club" || url.pathname === "/rest/v1/rpc/auth_shared_login_club") {
      if (state.loginClubError) return postgrestError(state.loginClubError);
      return json(state.loginClub);
    }

    if (url.pathname === "/rest/v1/rpc/club_invite_ok") {
      return state.inviteOk === null ? json({ code: "PGRST202", message: "no function" }, 404) : json(state.inviteOk);
    }
    if (url.pathname === "/rest/v1/rpc/app_owner_ok") {
      return state.appOwnerOk === null ? json({ code: "PGRST202", message: "no function" }, 404) : json(state.appOwnerOk);
    }
    if (url.pathname === "/rest/v1/rpc/club_guest_can_move") {
      return state.guestCanMove === null ? json({ code: "PGRST202", message: "no function" }, 404) : json(state.guestCanMove);
    }
    if (url.pathname === "/rest/v1/rpc/club_self_create") {
      if (state.selfCreateError) return json(state.selfCreateError, 400);
      state.users.push({ id: String(body?.p_user), telegram_id: Number(body?.p_telegram_id), club_id: "club-new" });
      return json("club-new");
    }

    if (url.pathname === "/rest/v1/users" && req.method === "PATCH") {
      // обновление строк по telegram_id (ник 0218, клуб 0362); club_id=is.null — только строки без клуба
      const telegramId = Number(String(url.searchParams.get("telegram_id") ?? "").replace(/^eq\./, ""));
      const onlyNull = url.searchParams.get("club_id") === "is.null";
      const hits = state.users.filter((u) => u.telegram_id === telegramId && (!onlyNull || !u.club_id));
      for (const u of hits) Object.assign(u, body ?? {});
      return json(hits.map((u) => ({ id: u.id })));
    }

    if (url.pathname === "/rest/v1/users" && req.method === "POST") {
      if (state.usersInsertError) return postgrestError(state.usersInsertError);
      const concurrent = state.usersInsertConflictRow;
      if (concurrent) {
        // Гонка (#816): пока шёл текущий INSERT, другой запрос уже создал строку.
        // В состояние попадает именно чужая строка; строку из тела запроса не добавляем.
        if (!state.users.some((u) => u.id === concurrent.id)) {
          state.users.push({ ...concurrent });
        }
        return postgrestError("duplicate key value violates unique constraint");
      }
      const rows = Array.isArray(body) ? body : [body];
      for (const row of rows) {
        if (row && typeof row === "object") {
          state.users.push(row as SupabaseState["users"][number]);
        }
      }
      return new Response(null, { status: 201 });
    }

    if (url.pathname === "/auth/v1/admin/users" && req.method === "POST") {
      if (state.authCreateError) {
        return json({ message: state.authCreateError }, 422);
      }
      return json({ user: { id: state.authId, email: body?.email } });
    }

    if (
      url.pathname === "/auth/v1/admin/generate_link" && req.method === "POST"
    ) {
      if (state.linkError) return json({ message: state.linkError }, 422);
      return json({
        hashed_token: `token-${state.authId.slice(-1)}`,
        id: state.authId,
        email: body?.email,
      });
    }

    return json({ message: `unexpected ${req.method} ${url.pathname}` }, 404);
  });
  const port = (server.addr as Deno.NetAddr).port;
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    reset() {
      Object.assign(state, freshState());
    },
    close() {
      return server.shutdown();
    },
  };
}

export interface TelegramState {
  status: number;
  text: string;
  delayMs: number;
  calls: Array<{ method: string; body: Json | null }>;
}

export function createTelegramFake() {
  const state: TelegramState & { tokens: string[] } = { status: 200, text: "{}", delayMs: 0, calls: [], tokens: [] };
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1" }, async (req) => {
    const url = new URL(req.url);
    const method = url.pathname.split("/").pop() ?? "";
    state.calls.push({ method, body: await bodyOf(req) });
    // токен бота из адреса /bot<токен>/<метод> (#1236: от какого бота ушло сообщение)
    state.tokens.push(url.pathname.split("/").find((p) => p.startsWith("bot"))?.slice(3) ?? "");
    if (state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    return new Response(state.text, {
      status: state.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  const port = (server.addr as Deno.NetAddr).port;
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    reset() {
      state.status = 200;
      state.text = "{}";
      state.delayMs = 0;
      state.calls = [];
      state.tokens = [];
    },
    close() {
      return server.shutdown();
    },
  };
}

const ROOT = new URL("../../", import.meta.url);

function bootstrapPath(): string {
  return Deno.realPathSync(new URL("./bootstrap.ts", import.meta.url));
}

async function freePort(): Promise<number> {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = (listener.addr as Deno.NetAddr).port;
  listener.close();
  return port;
}

export async function startFunction(name: string, env: Record<string, string>) {
  const port = await freePort();
  // Never inherit the trial sweep opt-in from the machine running tests.
  const inherited = Deno.env.toObject();
  delete inherited.TRIAL_REMINDER_SWEEP_ENABLED;
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-env",
      name === "tg-notify" ? "--allow-net=127.0.0.1,localhost" : "--allow-net",
      "--allow-read",
      bootstrapPath(),
    ],
    cwd: Deno.realPathSync(ROOT),
    clearEnv: true,
    env: {
      ...inherited,
      ...env,
      EDGE_PORT: String(port),
      EDGE_FUNCTION: name,
    },
    stdout: "null",
    stderr: "piped",
  }).spawn();

  let stderr = "";
  const pump = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) stderr += decoder.decode(chunk);
  })();

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const conn = await Deno.connect({ hostname: "127.0.0.1", port });
      conn.close();
      return {
        url: `http://127.0.0.1:${port}`,
        async close() {
          try {
            child.kill("SIGTERM");
          } catch {
            // already stopped
          }
          await child.status;
          await pump;
        },
        stderr() {
          return stderr;
        },
      };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  try {
    child.kill("SIGTERM");
  } catch {
    // already stopped
  }
  await child.status;
  await pump;
  throw new Error(`function ${name} did not start: ${stderr}`);
}

export async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { res, text, data };
}

export function envFor(
  supaUrl: string,
  telegramUrl: string,
): Record<string, string> {
  return {
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    NOTIFY_SECRET,
    SUPABASE_URL: supaUrl,
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    ALLOWED_ORIGIN: "https://app.test",
    MINI_APP_URL: APP_URL,
    TELEGRAM_BOT_USERNAME: "kicksapp",
    TELEGRAM_API_BASE: telegramUrl,
  };
}
