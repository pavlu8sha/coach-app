import { useEffect, useReducer } from 'react';
import { supabase } from './supabase';

// #887 (0358): «матч начался» сервер решает по своим часам (clock_timestamp() базы), а экран раньше брал часы
// устройства. При неверных часах телефона администратор видел не ту форму. Разница часов узнается один раз за сеанс
// через server_now(), в фоне: экраны не ждут ее и сразу показывают данные по часам устройства, а когда разница
// придет, пересчитывают. Без функции (0358 не применена), при сбое, зависшем запросе или странном ответе остаются
// часы устройства, как раньше; при следующем открытии экрана запрос повторяется.
// Разница часов не зависит от пользователя, поэтому сброс при смене аккаунта не нужен; тесты сбрасывают ее в setup.ts.
export const SERVER_CLOCK_TIMEOUT_MS = 5000;
let offsetMs: number | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function resetServerClock() {
  offsetMs = null;
  pending = null;
  listeners.clear();
}

/** «Сейчас» по часам сервера, мс; пока разница неизвестна, по часам устройства. */
export function serverNowSync(): number {
  return Date.now() + (offsetMs ?? 0);
}

async function measure(): Promise<void> {
  await Promise.resolve(); // pending присваивается до того, как запрос может завершиться
  const t0 = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>(res => { timer = setTimeout(() => res(null), SERVER_CLOCK_TIMEOUT_MS); });
    const r = await Promise.race([Promise.resolve(supabase.rpc('server_now')), timeout]);
    const t1 = Date.now();
    const s = r && !r.error && typeof r.data === 'string' ? Date.parse(r.data) : NaN;
    if (!Number.isFinite(s)) return;
    offsetMs = s - Math.round((t0 + t1) / 2); // середина запроса
    listeners.forEach(l => l());
  } catch {
    // сбой сети: остаются часы устройства
  } finally {
    clearTimeout(timer);
    pending = null;
  }
}

/** Узнать разницу часов, если она еще неизвестна; никогда не отклоняется и ждет не дольше таймаута. */
export function syncServerClock(): Promise<void> {
  if (offsetMs !== null) return Promise.resolve();
  pending ??= measure();
  return pending;
}

/** «Сейчас» по часам сервера после попытки узнать разницу (не дольше таймаута). */
export async function serverNow(): Promise<number> {
  await syncServerClock();
  return serverNowSync();
}

const MAX_TIMER_MS = 6 * 3600_000; // дальний старт: перепроверка не реже раза в 6 часов

/**
 * Наступил ли момент `at` (ISO) по часам сервера. Не ждет сервер: сразу считает по известной разнице часов,
 * пересчитывает, когда разница придет, в момент наступления и при возврате в приложение.
 */
export function useServerTimeReached(at: string | null | undefined): boolean {
  const target = at ? new Date(at).getTime() : NaN;
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      const left = target - serverNowSync();
      if (Number.isFinite(left) && left > 0) timer = setTimeout(update, Math.min(left + 50, MAX_TIMER_MS));
    };
    const update = () => { rerender(); schedule(); };
    const onVisible = () => { if (document.visibilityState !== 'hidden') update(); };
    listeners.add(update);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', update);
    schedule();
    void syncServerClock();
    return () => {
      clearTimeout(timer);
      listeners.delete(update);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', update);
    };
  }, [target]);
  // считается при каждом показе, поэтому новый матч или пришедшая разница часов видны в том же кадре
  return Number.isFinite(target) && target <= serverNowSync();
}
