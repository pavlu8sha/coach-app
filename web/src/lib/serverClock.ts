import { supabase } from './supabase';

// #887 (0358): «матч начался» сервер решает по своим часам (clock_timestamp() базы), а экран раньше брал часы
// устройства. При неверных часах телефона администратор видел не ту форму. Разница часов узнается один раз за сеанс
// через server_now(); без функции (0358 не применена), при сбое сети или странном ответе считаем по часам
// устройства, как раньше, и пробуем снова при следующем вызове.
// Разница часов не зависит от пользователя, поэтому сброс при смене аккаунта не нужен; тесты сбрасывают ее в setup.ts.
let offsetMs: number | null = null;
let pending: Promise<number | null> | null = null;

export function resetServerClock() {
  offsetMs = null;
  pending = null;
}

/** «Сейчас» по часам сервера, мс; пока разница неизвестна, по часам устройства. */
export function serverNowSync(): number {
  return Date.now() + (offsetMs ?? 0);
}

async function measure(): Promise<number | null> {
  await Promise.resolve(); // pending присваивается до того, как запрос может завершиться
  const t0 = Date.now();
  try {
    const r = await supabase.rpc('server_now');
    const t1 = Date.now();
    const s = !r?.error && typeof r?.data === 'string' ? Date.parse(r.data) : NaN;
    if (!Number.isFinite(s)) return null;
    offsetMs = s - Math.round((t0 + t1) / 2); // середина запроса
    return offsetMs;
  } catch {
    return null;
  } finally {
    pending = null;
  }
}

/** «Сейчас» по часам сервера, мс; узнает разницу часов при первом вызове. */
export async function serverNow(): Promise<number> {
  if (offsetMs === null) {
    pending ??= measure();
    await pending;
  }
  return serverNowSync();
}
