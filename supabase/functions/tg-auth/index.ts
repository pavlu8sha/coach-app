// Вход через Telegram Mini App. POST { initData } → { token_hash, email } для supabase.auth.verifyOtp({ token_hash, type: 'email' }).
// Схема: подпись initData проверяем сами (init-data.js), пользователя заводим в Supabase Auth (админ-ключ), сессию клиент
// получает обычным способом от Supabase — свои JWT не подписываем, поэтому работают асимметричные ключи проекта.
// Секреты функции: TELEGRAM_BOT_TOKEN. SUPABASE_URL и ключ службы функция получает от платформы.
// #1236 этап 2 (одна база, бот Kickstart и общий бот остальных клубов): TELEGRAM_BOT_USERNAME — имя бота Kickstart;
// TELEGRAM_SHARED_BOT_TOKEN и TELEGRAM_SHARED_BOT_USERNAME — общий бот. С именем бота клуб нового человека выбирает база
// (auth_login_club, 0362; общий бот — auth_shared_login_club, 0387) и записывает в users.club_id; без имени вход как до этапа 2.
// ВАЖНО: файл не проверялся на живом проекте — первая проверка на staging (см. README.md).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { botsFromEnv, validateWithBots } from './bots.js';
import { handleUsernameOnly, saveVerifiedUsername } from './username.js';

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Max-Age': '86400',
};
// Ответ 204 не может иметь тела (иначе Response бросает ошибку и предзапрос браузера падает)
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  status === 204
    ? new Response(null, { status, headers: cors })
    : new Response(JSON.stringify(body), { status, headers: { ...cors, ...extra, 'Content-Type': 'application/json' } });

// Лимиты (счётчики в таблице rate_limits, функция rate_limit_hit — миграция 0016).
const PER_USER = { max: 10, seconds: 600 };   // входов с одного Telegram-аккаунта за 10 минут
// Новые люди считаются отдельно по каждому клубу (docs/FIRST_CLUB_LIMITS_ACCEPTANCE.md): рассылка ссылки в одном клубе не закрывает вход другим.
const NEW_USERS = { max: 30, seconds: 3600 };         // бот Kickstart: открыт без ссылки; ключ общий с tg-login
const NEW_USERS_INVITED = { max: 120, seconds: 3600 }; // общий бот: войти можно только по ссылке клуба
const NEW_CLUBS = { max: 30, seconds: 3600 };         // создание клубов по одноразовым ссылкам

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return json(null, 204);
  try {
    return await handle(req);
  } catch (e) {
    // любая ошибка — тоже с заголовками CORS, иначе браузер показывает только «Load failed»
    return json({ error: 'internal', detail: e instanceof Error ? e.message : String(e) }, 500);
  }
});

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  let initData = '';
  let usernameOnly = false;
  let newClub: Record<string, unknown> | null = null; // форма «Создайте свой клуб» (0446)
  try { const b = await req.json(); initData = String(b.initData ?? ''); usernameOnly = b.username_only === true; if (b.create_club && typeof b.create_club === 'object') newClub = b.create_club; } catch { return json({ error: 'bad_request' }, 400); }

  const bots = botsFromEnv(k => Deno.env.get(k));
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  // 0) ограничение частоты: без него один аккаунт может бесконечно создавать ссылки входа, а спам-аккаунты — заводить пользователей
  const hit = async (key: string, lim: { max: number; seconds: number }) => {
    const r = await admin.rpc('rate_limit_hit', { k: key, max_hits: lim.max, window_seconds: lim.seconds });
    if (r.error) throw new Error(`rate_limit: ${r.error.message}`); // при сбое лимитера не пускаем (закрыто по умолчанию)
    return r.data === true;
  };
  if (usernameOnly) {
    // повторное открытие с живой сессией: вход не выдаём, только обновляем ник этого Telegram-аккаунта (лимит частоты общий)
    const r = await handleUsernameOnly({ initData, bots, admin, hit: k => hit(k, PER_USER) });
    return json(r.body, r.status, r.status === 429 ? { 'Retry-After': String(PER_USER.seconds) } : {});
  }
  const v = await validateWithBots(initData, bots);
  if (!v.ok) return json({ error: 'unauthorized', reason: v.reason }, 401);

  const email = `tg${v.user.id}@telegram.invalid`;
  const name = [v.user.first_name, v.user.last_name].filter(Boolean).join(' ') || v.user.username || null;

  if (!(await hit(`tg:${v.user.id}`, PER_USER))) return json({ error: 'rate_limited' }, 429, { 'Retry-After': String(PER_USER.seconds) });
  const known = await admin.from('users').select('id, club_id').eq('telegram_id', v.user.id).maybeSingle();
  if (known.error) return json({ error: 'users_select', detail: known.error.message }, 500);

  // 1) пользователь Auth: создаём, если нет (повторный вход получит ошибку «уже есть» — это нормально)
  // 2) одноразовая ссылка → токен, который клиент обменяет на сессию
  const openAuth = async (): Promise<{ authId: string; token: string } | Response> => {
    const created = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { telegram_id: v.user.id, name } });
    if (created.error && !/already|registered|exists/i.test(created.error.message)) return json({ error: 'auth_create', detail: created.error.message }, 500);
    const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (link.error || !link.data?.properties?.hashed_token) return json({ error: 'auth_link', detail: link.error?.message }, 500);
    return { authId: link.data.user.id, token: link.data.properties.hashed_token };
  };

  // Общий бот, ссылка new_<код> (0446, docs/CLUB_SELF_CREATE_ACCEPTANCE.md): человек без клуба создаёт свой клуб и становится владельцем.
  // Гость Kickstart без ролей и заявок (0457, раздел Г) тоже, но с подтверждением перехода. Нет 0457 или сбой проверки — прежний отказ.
  const byLink = v.shared && v.startParam?.startsWith('new_') === true;
  const moving = byLink && Boolean(known.data?.club_id) && (await admin.rpc('club_guest_can_move', { p_telegram_id: v.user.id })).data === true;
  if (byLink && (moving || !known.data?.club_id)) {
    const ok = await admin.rpc('club_invite_ok', { p_start: v.startParam });
    if (ok.error) return ok.error.code === 'PGRST202' ? json({ error: 'no_club_invite' }, 403) : json({ error: 'login_club', detail: ok.error.message }, 500);
    if (ok.data !== true) return json({ error: 'club_link_inactive' }, 403);
    if (!newClub || (moving && newClub.move !== true)) return json({ error: 'create_club', ...(moving ? { move: true } : {}) }, 403);
    if (!(await hit('new_clubs', NEW_CLUBS))) return json({ error: 'rate_limited' }, 429, { 'Retry-After': String(NEW_CLUBS.seconds) });
    const auth = await openAuth();
    if (auth instanceof Response) return auth;
    const { title, short_title = null, currency, time_zone } = newClub;
    const made = await admin.rpc('club_self_create', { p_bot: v.bot, p_start: v.startParam, p_user: auth.authId, p_telegram_id: v.user.id, p_name: name, p: { title, short_title, currency, time_zone, ...(moving ? { move: true } : {}) } });
    if (made.error) {
      if (made.error.code === 'P0002') return json({ error: 'club_link_inactive' }, 403);
      if (moving && made.error.code === '55000') return json({ error: 'other_club' }, 403); // за время заполнения формы появилась роль или запрос
      if (made.error.code === '22023') return json({ error: 'bad_club', reason: made.error.message }, 400);
      return json({ error: 'club_create', detail: made.error.message }, 500);
    }
    try { await saveVerifiedUsername(admin, v.user); } catch { /* ник не критичен */ }
    return json({ token_hash: auth.token, email, created_club_id: made.data });
  }

  // Клуб (Л2–Л4): решает база по боту, параметру запуска (club_<код>) и текущему клубу человека. Отказ — до создания аккаунта.
  let club: string | null = null;
  if (v.bot) {
    // Общий бот: новому человеку нужен код приглашения, даже если клуб в боте один (0387, Б1)
    const pick = await admin.rpc(v.shared ? 'auth_shared_login_club' : 'auth_login_club', { p_bot: v.bot, p_start: v.startParam, p_user_club: known.data?.club_id ?? null });
    if (pick.error) return json({ error: 'login_club', detail: pick.error.message }, 500);
    const got = (pick.data ?? {}) as { club?: string; error?: string };
    if (got.club) club = got.club;
    // Владелец приложения (0450, docs/APP_OWNER_ADMIN_ACCEPTANCE.md, В1): входит в общий бот со своим аккаунтом другого клуба, клуб не меняется.
    // Нет 0450 или сбой проверки — прежний отказ.
    else if (!(v.shared && got.error === 'other_club' && (await admin.rpc('app_owner_ok', { p_telegram_id: v.user.id })).data === true)) {
      return json({ error: got.error ?? 'no_club_invite' }, 403);
    }
  }
  const newUsers = v.shared ? NEW_USERS_INVITED : NEW_USERS;
  if (!known.data && !(await hit(club ? `new_users:${club}` : 'new_users', newUsers))) return json({ error: 'rate_limited' }, 429, { 'Retry-After': String(newUsers.seconds) });

  const auth = await openAuth();
  if (auth instanceof Response) return auth;
  const authId = auth.authId;

  // 3) строка users с тем же id (на неё смотрят RLS-функции: sub = users.id)
  const { data: row, error: selErr } = await admin.from('users').select('id').eq('telegram_id', v.user.id).maybeSingle();
  if (selErr) return json({ error: 'users_select', detail: selErr.message }, 500);
  if (row && row.id !== authId) return json({ error: 'identity_mismatch' }, 409); // строка заведена раньше с другим id — разбирает администратор
  if (!row) {
    const { error: insErr } = await admin.from('users').insert({ id: authId, telegram_id: v.user.id, display_name: name, ...(club ? { club_id: club } : {}) });
    // Не верим одному ответу вставки: конкурентный вход мог уже создать строку, а сеть — потерять ответ.
    const { data: check, error: checkErr } = await admin.from('users').select('id').eq('telegram_id', v.user.id).maybeSingle();
    if (checkErr) return json({ error: 'users_select', detail: checkErr.message }, 500);
    if (!check) return json({ error: 'users_insert', detail: insErr?.message ?? 'profile not created' }, 500);
    if (check.id !== authId) return json({ error: 'identity_mismatch' }, 409);
  }
  // Человек без клуба (заведён до этапа 2) получает клуб, выбранный базой; клуб уже заданного человека не меняется (Р1)
  if (club && row && !known.data?.club_id) {
    const upd = await admin.from('users').update({ club_id: club }).eq('telegram_id', v.user.id).is('club_id', null);
    if (upd.error) return json({ error: 'users_club', detail: upd.error.message }, 500);
  }
  // ник для связи тренера с родителем (0218): из initData с проверенной подписью, только в строку этого Telegram-аккаунта; сбой вход не ломает
  try { await saveVerifiedUsername(admin, v.user); } catch { /* ник не критичен */ }
  return json({ token_hash: auth.token, email });
}
