import { SUPABASE_URL } from './supabase';
import { inTelegram, tgApp } from './telegram';

// Ник родителя в Telegram для кнопки «Написать в Telegram» у тренера и администратора (миграция 0218).
// Клиент ник не пишет: он отправляет подписанные initData в Edge Function tg-auth, а та проверяет подпись и пишет ник
// в строку именно этого Telegram-аккаунта (при обычном входе — сразу в tg-auth, здесь — при повторном открытии с живой сессией).
// Тот же ответ говорит, какой бот открыт (shared, 0450): запрос за открытие один на оба дела.
let sent: Promise<boolean> | null = null;

/** Тест: сбросить отметку «уже отправлено за это открытие». */
export const resetTgUsernameSync = () => { sent = null; };

async function send(initData: string): Promise<boolean> {
  try {
    const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
    const r = await fetch(`${SUPABASE_URL}/functions/v1/tg-auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key },
      body: JSON.stringify({ initData, username_only: true }),
    });
    return ((await r.json()) as { shared?: unknown } | null)?.shared === true;
  } catch {
    // ник не критичен: вход и экраны работают без него
    return false;
  }
}

/** Один раз за открытие внутри Telegram с живой сессией попросить сервер обновить ник по проверенным initData. Ошибки молча игнорируются. */
export async function syncTelegramUsername(): Promise<void> {
  await launchedInSharedBot();
}

const WAIT_MS = 8000;
/** Открыт ли общий бот клубов: ответ сервера по подписи. Нет ответа за 8 секунд или сбой — false. */
export async function launchedInSharedBot(): Promise<boolean> {
  const initData = inTelegram() ? tgApp()?.initData : null;
  if (!initData) return false;
  sent ??= send(initData);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>(done => { timer = setTimeout(() => done(false), WAIT_MS); });
  return Promise.race([sent, late]).finally(() => clearTimeout(timer));
}
