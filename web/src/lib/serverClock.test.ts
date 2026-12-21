import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { resetServerClock, serverNow, serverNowSync } from './serverClock';

// Условия приемки: docs/acceptance/match-887-server-start-time.md (п. 2, 5, 7)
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

  it('разница берется от середины запроса', async () => {
    let t = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    fake.rpc.server_now = () => { t += 400; return iso(10_000_000); }; // ответ пришел через 400 мс
    await serverNow();
    expect(serverNowSync()).toBe(10_000_000 + 200);
  });

  it('сброс: разница снова неизвестна', async () => {
    fake.rpc.server_now = () => iso(Date.now() + HOUR);
    await serverNow();
    resetServerClock();
    expect(Math.abs(serverNowSync() - Date.now())).toBeLessThan(1000);
  });
});
