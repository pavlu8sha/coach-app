import { act, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { SERVER_CLOCK_TIMEOUT_MS, resetServerClock, serverNow, serverNowSync, useServerTimeReached } from './serverClock';

// Условия приемки: docs/acceptance/match-887-server-start-time.md (п. 2, 5, 7, 8)
const HOUR = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('время сервера (#887, 0358)', () => {
  it('разница часов узнается один раз: «сейчас» = часы устройства + разница', async () => {
    fake.rpc.server_now = () => iso(Date.now() + 5 * HOUR);
    const now = await serverNow();
    expect(Math.abs(now - (Date.now() + 5 * HOUR))).toBeLessThan(1000);
    expect(Math.abs(serverNowSync() - (Date.now() + 5 * HOUR))).toBeLessThan(1000);
    await serverNow();
    expect(fake.rpcCalls('server_now')).toHaveLength(1);
  });

  it('одновременные вызовы делят один запрос', async () => {
    fake.rpc.server_now = () => iso(Date.now() - 2 * HOUR);
    const [a, b] = await Promise.all([serverNow(), serverNow()]);
    expect(fake.rpcCalls('server_now')).toHaveLength(1);
    expect(Math.abs(a - b)).toBeLessThan(1000);
    expect(Math.abs(a - (Date.now() - 2 * HOUR))).toBeLessThan(1000);
  });

  it.each([
    ['функции нет (0358 не применена)', () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.server_now without parameters in the schema cache' } })],
    ['пустой ответ', () => null],
    ['ответ не время', () => 'not a date'],
    ['сбой сети', () => Promise.reject(new Error('network down'))],
  ])('%s: часы устройства, при следующем вызове снова спрашивает', async (_l, answer) => {
    fake.rpc.server_now = answer as () => unknown;
    const now = await serverNow();
    expect(Math.abs(now - Date.now())).toBeLessThan(1000);
    expect(Math.abs(serverNowSync() - Date.now())).toBeLessThan(1000);
    fake.rpc.server_now = () => iso(Date.now() + HOUR);
    const later = await serverNow();
    expect(Math.abs(later - (Date.now() + HOUR))).toBeLessThan(1000);
    expect(fake.rpcCalls('server_now')).toHaveLength(2);
  });

  it('запрос завис: ожидание ограничено, остаются часы устройства', async () => {
    vi.useFakeTimers();
    try {
      fake.rpc.server_now = () => new Promise(() => {});
      let done = false;
      const p = serverNow().then(v => { done = true; return v; });
      await vi.advanceTimersByTimeAsync(SERVER_CLOCK_TIMEOUT_MS - 1);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(done).toBe(true);
      expect(Math.abs((await p) - Date.now())).toBeLessThan(1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('разница берется от середины запроса', async () => {
    let t = 1_000_000;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    fake.rpc.server_now = () => { t += 400; return iso(10_000_000); }; // ответ пришел через 400 мс
    await serverNow();
    expect(serverNowSync()).toBe(10_000_000 + 200);
  });

  it('changing device wall clock does not move a known server instant', async () => {
    const m = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(m);
    fake.rpc.server_now = () => iso(10_000_000);
    await serverNow();
    vi.spyOn(Date, 'now').mockReturnValue(99_000_000);
    vi.spyOn(performance, 'now').mockReturnValue(m + 250);
    expect(serverNowSync()).toBe(10_000_250);
    vi.spyOn(Date, 'now').mockReturnValue(0);
    expect(serverNowSync()).toBe(10_000_250);
  });

  it('suspended screen refresh remains nonblocking and corrects state when fresh clock arrives', async () => {
    const start = Date.now();
    fake.rpc.server_now = () => iso(start);
    render(<Probe at={iso(start + HOUR)} />);
    await act(async () => {});
    expect(screen.getByText('еще нет')).toBeInTheDocument();
    let answer!: (v: string) => void;
    fake.rpc.server_now = () => new Promise<string>(r => { answer = r; });
    vi.spyOn(Date, 'now').mockReturnValue(start + 5 * HOUR);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(screen.getByText('еще нет')).toBeInTheDocument();
    await act(async () => { answer(iso(start + 2 * HOUR)); });
    expect(await screen.findByText('наступило')).toBeInTheDocument();
  });

  it('сброс: разница снова неизвестна', async () => {
    fake.rpc.server_now = () => iso(Date.now() + HOUR);
    await serverNow();
    resetServerClock();
    expect(Math.abs(serverNowSync() - Date.now())).toBeLessThan(1000);
  });
});

function Probe({ at }: { at: string | null }) {
  return <p>{useServerTimeReached(at) ? 'наступило' : 'еще нет'}</p>;
}

describe('useServerTimeReached (#887)', () => {
  it('не ждет сервер: сразу по часам устройства, потом по пришедшей разнице', async () => {
    let answer!: (v: string) => void;
    fake.rpc.server_now = () => new Promise<string>(r => { answer = r; });
    render(<Probe at={iso(Date.now() + HOUR)} />);
    expect(screen.getByText('еще нет')).toBeInTheDocument();
    await vi.waitFor(() => expect(fake.rpcCalls('server_now')).toHaveLength(1));
    expect(screen.getByText('еще нет')).toBeInTheDocument(); // запрос идет, экран не ждет
    await act(async () => { answer(iso(Date.now() + 2 * HOUR)); });
    expect(await screen.findByText('наступило')).toBeInTheDocument();
  });

  it('пересчитывает в момент наступления без перезагрузки', async () => {
    fake.rpc.server_now = () => iso(Date.now());
    render(<Probe at={iso(Date.now() + 300)} />);
    expect(screen.getByText('еще нет')).toBeInTheDocument();
    expect(await screen.findByText('наступило', {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it('при возврате в приложение пересчитывает (таймер мог не сработать во сне)', async () => {
    fake.rpc.server_now = () => iso(Date.now());
    const real = Date.now.bind(Date);
    render(<Probe at={iso(real() + 3 * HOUR)} />);
    await act(async () => {});
    expect(screen.getByText('еще нет')).toBeInTheDocument();
    // A sleeping monotonic clock may not advance; the server does.
    fake.rpc.server_now = () => iso(real() + 4 * HOUR);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByText('наступило')).toBeInTheDocument();
    expect(fake.rpcCalls('server_now')).toHaveLength(2);
  });

  it('время наступило между рендером и подпиской, серверные часы недоступны: отметка догоняет без нового focus', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const start = Date.parse('2026-12-25T13:30:00Z');
      vi.setSystemTime(new Date(start - 1));
      fake.rpc.server_now = () => null;
      function Boundary() {
        const reached = useServerTimeReached(iso(start));
        useLayoutEffect(() => {
          vi.setSystemTime(new Date(start + 1));
          window.dispatchEvent(new Event('focus'));
        }, []);
        return <p>{reached ? 'наступило' : 'еще нет'}</p>;
      }
      render(<Boundary />);
      await act(async () => {});
      expect(screen.getByText('наступило')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('новое время заменяет прежний таймер; после наступления и размонтирования старые события не действуют', async () => {
    vi.useFakeTimers();
    try {
      const now = Date.now();
      fake.rpc.server_now = () => null;
      const { rerender, unmount } = render(<Probe at={iso(now + 1000)} />);
      await act(async () => {});
      expect(screen.getByText('еще нет')).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      rerender(<Probe at={iso(now + 2000)} />);
      await act(async () => {});
      const callsAfterRetarget = fake.rpcCalls('server_now').length;
      await act(async () => { await vi.advanceTimersByTimeAsync(651); });
      expect(screen.getByText('еще нет')).toBeInTheDocument();
      expect(fake.rpcCalls('server_now')).toHaveLength(callsAfterRetarget);
      await act(async () => { await vi.advanceTimersByTimeAsync(999); });
      expect(screen.getByText('наступило')).toBeInTheDocument();
      rerender(<Probe at={iso(now + 5000)} />);
      await act(async () => {});
      expect(screen.getByText('еще нет')).toBeInTheDocument();
      unmount();
      const callsAfterUnmount = fake.rpcCalls('server_now').length;
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(6000);
      });
      expect(fake.rpcCalls('server_now')).toHaveLength(callsAfterUnmount);
    } finally { vi.useRealTimers(); }
  });

  it('пустая дата: не наступило', async () => {
    render(<Probe at={null} />);
    expect(screen.getByText('еще нет')).toBeInTheDocument();
  });
});
