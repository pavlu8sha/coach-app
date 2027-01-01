import { useEffect, useReducer } from 'react';
import { supabase } from './supabase';

// #887: estimate DB time without blocking data loads. Before the first successful sample
// (including missing 0358), use device time. Server mutations still enforce actual DB time.
// Use elapsed monotonic time so manual wall-clock changes do not invalidate a known sample.
// Refresh on visibility/focus (monotonic timers may pause in suspended browser processes).
export const SERVER_CLOCK_TIMEOUT_MS = 5000;
let anchor: { serverMs: number; monotonicMs: number } | null = null;
let pending: Promise<void> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

export function resetServerClock() {
  generation++;
  anchor = null;
  pending = null;
  listeners.clear();
}

export function serverNowSync(): number {
  return anchor ? anchor.serverMs + Math.max(0, performance.now() - anchor.monotonicMs) : Date.now();
}

async function measure(epoch: number): Promise<void> {
  await Promise.resolve();
  const t0 = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (epoch !== generation) return;
    const timeout = new Promise<null>(res => { timer = setTimeout(() => res(null), SERVER_CLOCK_TIMEOUT_MS); });
    const r = await Promise.race([Promise.resolve(supabase.rpc('server_now')), timeout]);
    const t1 = performance.now();
    const s = r && !r.error && typeof r.data === 'string' ? Date.parse(r.data) : NaN;
    if (epoch !== generation || !Number.isFinite(s) || t1 < t0) return;
    anchor = { serverMs: s, monotonicMs: (t0 + t1) / 2 };
    listeners.forEach(l => l());
  } catch {
    // Network failure: keep a previous sample if any, else device-time fallback.
  } finally {
    clearTimeout(timer);
    if (epoch === generation) pending = null;
  }
}

export function syncServerClock(refresh = false): Promise<void> {
  if (pending) return pending;
  if (anchor && !refresh) return Promise.resolve();
  pending = measure(generation);
  return pending;
}

export async function serverNow(): Promise<number> {
  await syncServerClock();
  return serverNowSync();
}

const MAX_TIMER_MS = 6 * 3600_000;

export function useServerTimeReached(at: string | null | undefined): boolean {
  const target = at ? new Date(at).getTime() : NaN;
  const reached = Number.isFinite(target) && target <= serverNowSync();
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      const left = target - serverNowSync();
      if (left > 0) timer = setTimeout(refresh, Math.min(left + 50, MAX_TIMER_MS));
      return left <= 0;
    };
    const update = () => { rerender(); schedule(); };
    const refresh = () => { update(); void syncServerClock(true); };
    const onVisible = () => { if (document.visibilityState !== 'hidden') refresh(); };
    listeners.add(update);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    // Время могло наступить между рендером и подпиской: не оставляем старую отметку без таймера.
    if (schedule() !== reached) rerender();
    void syncServerClock();
    return () => {
      clearTimeout(timer);
      listeners.delete(update);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
    };
  }, [target]);
  return reached;
}
