// Webhook бота клуба: приветствие после /start и «что важно знать» (логика — bot-logic.js).
// Секреты функции: TELEGRAM_BOT_TOKEN (уже задан для tg-auth), TELEGRAM_WEBHOOK_SECRET (случайная строка; та же передаётся
// в setWebhook как secret_token — Telegram шлёт её в заголовке X-Telegram-Bot-Api-Secret-Token). Необязательно: MINI_APP_URL.
// Деплой с --no-verify-jwt: Telegram не присылает ключ Supabase. См. README.md.
import { route, beforeStartText, clubFromRow, clubsAppUrl, startPayload } from './bot-logic.js';
import { createClubCache } from './club-profile.js';
import { leadStep, withLeadButton } from './lead-logic.js';
import { parseRsvp, rsvpCalls } from './rsvp-logic.js';
import { parseWaitlist, waitlistCalls } from './waitlist-logic.js';
import { parseBookingData, bookingFlow, bookingCommand } from './booking-logic.js';
import { shortcut } from './shortcuts.js';
import { parseGuestStart, parseGuestButton, guestOpenCalls, guestAnswerCalls } from './camp-guest-logic.js';

const APP_URL = Deno.env.get('MINI_APP_URL') ?? 'https://coach-app-84b.pages.dev/';
// Заявки на пробную тренировку (lead-logic.js): включаются LEADS_ENABLED=1 и требуют миграцию 0039 и ключ службы Supabase
const LEADS = Deno.env.get('LEADS_ENABLED') === '1';
const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const sb = (path: string, init: RequestInit = {}) =>
  fetch(`${SB_URL}/rest/v1/${path}`, { ...init, headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });

// Паспорт клуба (#1236, 1в/1д, миграция 0361): название и канал в текстах бота — паспорт клуба, к которому привязан этот бот
// (club_profile.bot_username = TELEGRAM_BOT_USERNAME). Без имени бота, ключа службы или при ошибке — нейтральные тексты.
const BOT_NAME = (Deno.env.get('TELEGRAM_BOT_USERNAME') ?? '').trim().replace(/^@/, '');
const clubCache = createClubCache(async () => {
  const r = await sb('rpc/club_profile_by_bot', { method: 'POST', body: JSON.stringify({ p_bot: BOT_NAME }), signal: AbortSignal.timeout(2000) });
  if (!r.ok) throw new Error(`club_profile_by_bot ${r.status} ${(await r.text()).slice(0, 200)}`);
  return await r.json();
});
const loadClub = () => (SB_URL && SB_KEY && BOT_NAME ? clubCache.get() : Promise.resolve(null));

// #1236 этап 2 (Н2–Н3): общий бот остальных клубов — тот же код, свой webhook. Бот определяется секретом webhook,
// ответы уходят от него же. Секреты: TELEGRAM_SHARED_WEBHOOK_SECRET, TELEGRAM_SHARED_BOT_TOKEN, TELEGRAM_SHARED_BOT_USERNAME
// (только все три вместе). Паспорт для текстов — клуб человека или клуб из приглашения (shared_bot_club_profile, 0387).
const SHARED_NAME = (Deno.env.get('TELEGRAM_SHARED_BOT_USERNAME') ?? '').trim().replace(/^@/, '');
// Только пустой массив подтверждает отсутствие клуба. undefined означает сбой проверки.
const sharedClub = async (tg: number | undefined, start: string | null) => {
  if (!SB_URL || !SB_KEY || !SHARED_NAME || !tg) return undefined;
  try {
    const r = await sb('rpc/shared_bot_club_profile', { method: 'POST', body: JSON.stringify({ p_bot: SHARED_NAME, p_tg: tg, p_start: start }), signal: AbortSignal.timeout(2000) });
    if (!r.ok) { console.error('shared_bot_club_profile', r.status); return undefined; }
    const rows = await r.json();
    if (!Array.isArray(rows) || rows.length > 1) return undefined;
    if (!rows.length) return null;
    return rows[0]?.club_id ? clubFromRow(rows[0]) ?? undefined : undefined;
  } catch {
    console.error('shared_bot_club_profile failed');
    return undefined;
  }
};

const bookingRpc = async (fn: string, args: object) => {
  const r = await sb(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  if (!r.ok) { console.error(fn, r.status, (await r.text()).slice(0, 200)); return null; }
  return await r.json();
};

// ID аккаунта входа для нового человека: создается так же, как в tg-auth, иначе его первый вход дал бы identity_mismatch.
const authId = async (tg: number, name: string | null): Promise<string | null> => {
  const email = `tg${tg}@telegram.invalid`;
  const call = async (path: string, body: object) => {
    const r = await fetch(`${SB_URL}/auth/v1/admin/${path}`, { method: 'POST', headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) { console.error('auth', path, r.status, (await r.text()).slice(0, 200)); return null; }
    const d = await r.json();
    const id = d?.user?.id ?? d?.id;
    return typeof id === 'string' ? id : null;
  };
  return await call('users', { email, email_confirm: true, user_metadata: { telegram_id: tg, name } })
    ?? await call('generate_link', { type: 'magiclink', email }); // аккаунт уже есть: ссылка не отправляется, нужен только ID
};

// Гостевая заявка на сбор (0480, #1223): черновик, права и заявку ведет база, здесь только доставка.
const guestConfirm = async (bot: string, from: { id: number; first_name?: string; last_name?: string; username?: string }, code: string) => {
  const args = { p_bot: bot, p_telegram_id: from.id, p_code: code };
  const r = await bookingRpc('camp_guest_confirm_by_telegram', args);
  if (r?.code !== 'need_user') return r;
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username || null;
  const id = await authId(from.id, name);
  return id ? await bookingRpc('camp_guest_confirm_by_telegram', { ...args, p_auth: id, p_name: name }) : null;
};

// Сравнение за время, не зависящее от места первого расхождения
const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? '';
  const mainToken = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
  const sharedSecret = Deno.env.get('TELEGRAM_SHARED_WEBHOOK_SECRET') ?? '';
  const sharedToken = Deno.env.get('TELEGRAM_SHARED_BOT_TOKEN') ?? '';
  const got = req.headers.get('x-telegram-bot-api-secret-token') ?? '';
  // без секрета функция закрыта: иначе любой мог бы слать ей «обновления»
  const isMain = req.method === 'POST' && !!secret && !!mainToken && same(got, secret);
  const isShared = req.method === 'POST' && !isMain && !!sharedSecret && !!sharedToken && !!SHARED_NAME && same(got, sharedSecret);
  if (!isMain && !isShared) return new Response('forbidden', { status: 403 });
  const token = isShared ? sharedToken : mainToken;
  try {
    const update = await req.json();
    const start = isShared ? startPayload(update) : null;
    const from = update?.message?.from?.id ?? update?.callback_query?.from?.id;
    const club = isShared ? await sharedClub(typeof from === 'number' ? from : undefined, start) : await loadClub();
    // приглашение работает, только если по нему нашёлся клуб (код этого бота)
    const invite = isShared && club && start ? { bot: SHARED_NAME, code: start.slice('club_'.length) } : null;
    let calls = route(update, isShared ? clubsAppUrl(APP_URL) : APP_URL, club ?? null, { invite, shared: isShared, lookupFailed: isShared && club === undefined });
    // Нажатие «Будет» / «Не будет» в уведомлении о матче: ответ записывает база (rsvp_answer_by_telegram), включено при ключе службы
    const rsvp = parseRsvp(update?.callback_query?.data);
    const rsvpFrom = update?.callback_query?.from?.id;
    const guestCode = parseGuestStart(update);
    const guestButton = parseGuestButton(update);
    if ((guestCode || guestButton) && typeof from === 'number') {
      const bot = isShared ? SHARED_NAME : BOT_NAME;
      const app = isShared ? clubsAppUrl(APP_URL) : APP_URL;
      const args = { p_bot: bot, p_telegram_id: from };
      const ready = SB_URL && SB_KEY && bot;
      if (guestCode) {
        calls = guestOpenCalls(update.message.chat.id, guestCode, ready ? await bookingRpc('camp_guest_open_by_telegram', { ...args, p_code: guestCode }) : null, app);
      } else if (guestButton) {
        let r = null;
        if (ready && guestButton.send) r = await guestConfirm(bot, update.callback_query.from, guestButton.code);
        else if (ready) {
          const gone = await bookingRpc('camp_guest_discard_by_telegram', { p_bot: bot, p_code: guestButton.code });
          // false: черновика уже нет или заявка отправлена раньше, показываем ее состояние
          r = gone === true ? { ok: true, state: 'discarded' } : gone === false ? await bookingRpc('camp_guest_open_by_telegram', { ...args, p_code: guestButton.code }) : null;
        }
        calls = guestAnswerCalls(update.callback_query, r, app);
      }
    } else if (rsvp && typeof rsvpFrom === 'number' && SB_URL && SB_KEY) {
      let result: { ok: boolean; code?: string; player?: string } = { ok: false, code: 'error' };
      try {
        const r = await sb('rpc/rsvp_answer_by_telegram', { method: 'POST', body: JSON.stringify({ p_telegram_id: rsvpFrom, p_invitation: rsvp.invitation, p_response: rsvp.response }) });
        if (r.ok) result = await r.json();
        else console.error('rsvp_answer_by_telegram', r.status, (await r.text()).slice(0, 200));
      } catch (e) {
        console.error('rsvp_answer_by_telegram', e instanceof Error ? e.message : String(e));
      }
      calls = rsvpCalls(update.callback_query, rsvp, result);
    } else if (shortcut(update?.message) === 'booking' && (!isShared || club) && SB_URL && SB_KEY) {
      calls = await bookingCommand(update.message, bookingRpc);
    } else if (parseBookingData(update?.callback_query?.data) && SB_URL && SB_KEY) {
      // «Записаться на тренировку» (Issue #274, миграция 0158): списки и запись выполняет база тем же кодом, что и приложение
      calls = await bookingFlow(update.callback_query, parseBookingData(update.callback_query.data), bookingRpc);
    } else if (parseWaitlist(update?.callback_query?.data) && typeof update?.callback_query?.from?.id === 'number' && SB_URL && SB_KEY) {
      // «Занять место» в сообщении об освободившемся месте: место занимает база (waitlist_claim_by_telegram), первому нажавшему
      const wl = parseWaitlist(update.callback_query.data)!;
      let result: { ok: boolean; code?: string; player?: string } = { ok: false, code: 'error' };
      try {
        const r = await sb('rpc/waitlist_claim_by_telegram', { method: 'POST', body: JSON.stringify({ p_telegram_id: update.callback_query.from.id, p_waitlist: wl.waitlist }) });
        if (r.ok) result = await r.json();
        else console.error('waitlist_claim_by_telegram', r.status, (await r.text()).slice(0, 200));
      } catch (e) {
        console.error('waitlist_claim_by_telegram', e instanceof Error ? e.message : String(e));
      }
      calls = waitlistCalls(update.callback_query, wl, result);
    } else if (LEADS && !isShared && SB_URL && SB_KEY) {
      // заявки на пробную пока только у основного бота: lead_submit не знает клуба общего бота
      const from = update?.message?.from ?? update?.callback_query?.from;
      const tg = from?.id;
      if (typeof tg === 'number') {
        const got = await sb(`lead_drafts?telegram_id=eq.${tg}&select=*`);
        const draft = got.ok ? ((await got.json())[0] ?? null) : null;
        const trialReadFailed = !got.ok && shortcut(update?.message) === 'trial';
        const step = trialReadFailed ? null : leadStep(update, draft);
        if (trialReadFailed) {
          calls = [{ method: 'sendMessage', body: { chat_id: tg, text: 'Не получилось открыть заявку. Попробуйте позже.' } }];
        }
        if (step) {
          calls = step.calls;
          if (step.submit) {
            const r = await sb('rpc/lead_submit', { method: 'POST', body: JSON.stringify(step.submit) });
            if (!r.ok) {
              console.error('lead_submit', r.status, (await r.text()).slice(0, 200));
              calls = [{ method: 'sendMessage', body: { chat_id: update.callback_query.message.chat.id, text: 'Не получилось отправить заявку. Попробуйте ещё раз позже или напишите администратору клуба.' } }];
            }
          } else if (step.keepDraft) {
            // Повтор /trial не меняет уже начатую заявку.
          } else if (step.draft) {
            await sb('lead_drafts?on_conflict=telegram_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ ...step.draft, telegram_id: tg, updated_at: new Date().toISOString() }) });
          } else {
            await sb(`lead_drafts?telegram_id=eq.${tg}`, { method: 'DELETE' });
          }
        } else {
          calls = withLeadButton(calls, beforeStartText(club));
        }
      }
    }
    for (const call of calls) {
      const r = await fetch(`${Deno.env.get('TELEGRAM_API_BASE') ?? 'https://api.telegram.org'}/bot${token}/${call.method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(call.body),
      });
      if (!r.ok) console.error('telegram', call.method, r.status, (await r.text()).slice(0, 200));
    }
  } catch (e) {
    console.error('tg-bot', e instanceof Error ? e.message : String(e));
  }
  return new Response('ok'); // всегда 200, иначе Telegram будет повторять то же обновление
});
