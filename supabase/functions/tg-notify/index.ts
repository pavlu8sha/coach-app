// Отправка накопленных уведомлений ботом (очередь notifications, миграция 0026). Вызывается по расписанию (раз в минуту).
// Секреты функции: TELEGRAM_BOT_TOKEN (уже задан), NOTIFY_SECRET (случайная строка; её же кладёт в заголовок x-notify-secret
// планировщик). Необязательно: MINI_APP_URL. Деплой с --no-verify-jwt: планировщик не присылает ключ Supabase.
// Сообщения только подтверждения и решения по запросам; текст готовит база, функция его не меняет. См. docs/NOTIFICATIONS.md.
// #1236 этап 2: с TELEGRAM_BOT_USERNAME каждое сообщение уходит от бота клуба получателя (notify_bots, 0362);
// общий бот — TELEGRAM_SHARED_BOT_TOKEN и TELEGRAM_SHARED_BOT_USERNAME. Нет токена бота клуба — сообщение не отправляется.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildCall, classify, clubsAppUrl, isSharedToken, notifyBotsFromEnv, perClubBots, tokenFor } from './notify-logic.js';

const APP_URL = Deno.env.get('MINI_APP_URL') ?? 'https://coach-app-84b.pages.dev/';
const TELEGRAM_TIMEOUT_MS = Number(Deno.env.get('TELEGRAM_TIMEOUT_MS') ?? '15000');
const RENEW_TIMEOUT_MS = Number(Deno.env.get('NOTIFY_RENEW_TIMEOUT_MS') ?? '10000');
const BATCH_BUDGET_MS = Number(Deno.env.get('NOTIFY_BATCH_BUDGET_MS') ?? '90000');
// Separate release decision: never activate the unshipped sweep with diary.
const TRIAL_REMINDER_SWEEP_RELEASED: boolean = false;
// claim_notifications закрепляет строку на 2 минуты. Отсчёт ведём от начала renew: ответ мог задержаться,
// а база обновила claimed_at раньше, поэтому это консервативная оценка остатка lease.
const LEASE_TTL_MS = 120000;
const LEASE_SAFETY_MS = 5000;

const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('NOTIFY_SECRET') ?? '';
  const bots = notifyBotsFromEnv(k => Deno.env.get(k));
  const token = bots[0]?.token ?? '';
  // без секрета функция закрыта: иначе любой мог бы запускать рассылку
  if (req.method !== 'POST' || !secret || !token || !same(req.headers.get('x-notify-secret') ?? '', secret)) return new Response('forbidden', { status: 403 });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    // Trial reminder sweep has not been activated in production. Keep the
    // existing implementation available. Both a separately reviewed code
    // release and an explicit exact true opt-in will be needed to activate it.
    if (TRIAL_REMINDER_SWEEP_RELEASED && Deno.env.get('TRIAL_REMINDER_SWEEP_ENABLED') === 'true') {
      // A failed reminder sweep must not stop delivery of other notifications.
      try {
        const sweep = await admin.rpc('trial_reminders');
        if (sweep.error) console.warn('trial_reminders unavailable');
      } catch { console.warn('trial_reminders unavailable'); }
    }
    const claimed = await admin.rpc('claim_notifications', { n: 20 });
    if (claimed.error) throw new Error(`claim: ${claimed.error.message}`);
    const rows = (claimed.data ?? []) as { id: string; telegram_id: number; text: string; buttons?: { text: string; data: string }[][] | null; claim_token?: string | null; kind?: string | null }[];
    // Вид уведомления нужен только для адреса «Открыть приложение» (запись на занятия открывается сразу, 0293).
    // claim_notifications его не возвращает; читаем отдельно. Сбой чтения не мешает отправке: кнопка откроет главный экран.
    if (rows.length > 0) {
      try {
        const kinds = await admin.from('notifications').select('id, kind').in('id', rows.map(r => r.id))
          .abortSignal(AbortSignal.timeout(RENEW_TIMEOUT_MS));
        if (kinds.error) console.error('notifications kind', kinds.error.message);
        else {
          const byId = new Map(((kinds.data ?? []) as { id: string; kind: string }[]).map(k => [k.id, k.kind]));
          for (const r of rows) r.kind = byId.get(r.id) ?? null;
        }
      } catch (e) {
        console.error('notifications kind', e instanceof Error ? e.message : String(e));
      }
    }
    // Бот клуба каждого получателя (Н1). Сбой чтения: строки возвращаются в очередь без потери попытки, отправки нет.
    const botOf = new Map<number, string | null>();
    if (rows.length > 0 && perClubBots(bots)) {
      const nb = await admin.rpc('notify_bots', { p_tg: [...new Set(rows.map(r => r.telegram_id))] })
        .abortSignal(AbortSignal.timeout(RENEW_TIMEOUT_MS));
      if (nb.error) {
        console.error('notify_bots', nb.error.message);
        const tok = rows.find(r => r.claim_token)?.claim_token ?? null;
        const ids = rows.map(r => r.id);
        let rel = 0;
        if (tok) {
          const r = await admin.rpc('release_notifications', { ids, token: tok });
          if (r.error) console.error('release_notifications', r.error.message); else rel = Number(r.data ?? 0);
        }
        return new Response(JSON.stringify({ claimed: rows.length, sent: 0, failed: 0, released: rel }), { headers: { 'Content-Type': 'application/json' } });
      }
      for (const b of (nb.data ?? []) as { telegram_id: number; bot_username: string | null }[]) botOf.set(Number(b.telegram_id), b.bot_username);
    }
    let sent = 0, failed = 0, released = 0;
    const startedAt = Date.now();
    const releaseFrom = async (from: number, claimToken: string | null) => {
      const ids = rows.slice(from).map(r => r.id);
      if (ids.length === 0 || !claimToken) return 0;
      const rel = await admin.rpc('release_notifications', { ids, token: claimToken });
      if (rel.error) {
        console.error('release_notifications', rel.error.message);
        return 0;
      }
      return Number(rel.data ?? 0);
    };
    for (const [idx, n] of rows.entries()) {
      const claimToken = n.claim_token ?? null;
      // Строка без токена уже не наша либо создана в обход claim_notifications: не отправляем и не трогаем.
      if (!claimToken) continue;
      // Не начинаем запрос, если его полный timeout уже не помещается в бюджет пачки.
      if (Date.now() - startedAt + TELEGRAM_TIMEOUT_MS > BATCH_BUDGET_MS) {
        released = await releaseFrom(idx, claimToken);
        break;
      }
      // Продлеваем закрепление перед каждым запросом: даже долгая отправка не отдаёт строку другому запуску.
      // Ограничиваем сам renew: если RPC завис, старый worker не должен отправить сообщение уже после истечения lease.
      const renewStartedAt = Date.now();
      const ren = await admin.rpc('renew_notifications_v2', { i: n.id, token: claimToken, expected_chat: n.telegram_id })
        .abortSignal(AbortSignal.timeout(RENEW_TIMEOUT_MS));
      if (ren.error) {
        console.error('renew_notifications_v2', ren.error.message);
        released = await releaseFrom(idx, claimToken);
        break;
      }
      if (ren.data !== true) {
        // За время обработки строку забрал другой запуск. Его finish/release не перебиваем.
        continue;
      }
      // После renew проверяем ещё раз: ответ RPC мог съесть бюджет пачки, а Telegram-запрос должен
      // целиком поместиться и в бюджет, и в остаток lease (с запасом).
      if (Date.now() - startedAt + TELEGRAM_TIMEOUT_MS > BATCH_BUDGET_MS ||
          Date.now() - renewStartedAt + TELEGRAM_TIMEOUT_MS + LEASE_SAFETY_MS > LEASE_TTL_MS) {
        released = await releaseFrom(idx, claimToken);
        break;
      }
      const botToken = tokenFor(botOf.get(Number(n.telegram_id)) ?? null, bots);
      const call = buildCall(n, isSharedToken(botToken, bots) ? clubsAppUrl(APP_URL) : APP_URL);
      let res: { ok: boolean; giveUp: boolean; stop: boolean; error: string | null };
      if (!botToken) {
        // у клуба получателя нет бота с токеном: от чужого бота не отправляем, строку закрываем с причиной
        res = { ok: false, giveUp: true, stop: false, error: 'no_bot_for_club' };
      } else try {
        const r = await fetch(`${Deno.env.get('TELEGRAM_API_BASE') ?? 'https://api.telegram.org'}/bot${botToken}/${call.method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(call.body), signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS) });
        res = classify(r.status, r.ok ? '' : await r.text());
      } catch (e) {
        res = { ok: false, giveUp: false, stop: false, error: e instanceof Error ? e.message : String(e) };
      }
      const fin = await admin.rpc('finish_notification', { i: n.id, ok: res.ok, err: res.error, give_up: res.giveUp, token: claimToken });
      if (fin.error) console.error('finish_notification', fin.error.message);
      else if (fin.data === false) console.warn('finish_notification: lease lost', n.id);
      if (res.ok) sent++; else failed++;
      if (res.stop) {
        // Telegram просит притормозить: необработанные строки возвращаем без потери попытки (0184, REL-02),
        // иначе после трёх таких пачек они закрывались бы как зависшие. Следующий запуск заберёт их снова.
        // Токен своей выдачи: release не снимает строки, которые уже забрал другой запуск.
        released = await releaseFrom(idx + 1, claimToken);
        break;
      }
    }
    return new Response(JSON.stringify({ claimed: rows.length, sent, failed, released }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error('tg-notify', e instanceof Error ? e.message : String(e));
    return new Response(JSON.stringify({ error: 'internal' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
});
