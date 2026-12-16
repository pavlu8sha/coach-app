import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { campPay, resetCampPayKeys } from './campPay';

const input = { pid: 'participant-fixture', amt: 100, k: 'payment' as const, d: '2026-10-01', mth: 'Наличные', cmt: null };
describe('camp_pay idempotency (#725)', () => {
  beforeEach(resetCampPayKeys);
  it('reuses the same action after 60s, preserves A→B→A and clears an acknowledged duplicate', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const rows = new Map();
      fake.rpc.camp_pay = ({ req }) => {
        const duplicate = rows.has(req);
        if (!duplicate) rows.set(req, String(rows.size + 1));
        return fake.rpcCalls('camp_pay').length === 1 ? { error: { message: 'Failed to fetch' } } : { id: rows.get(req), duplicate };
      };
      expect((await campPay(input)).error).not.toBeNull();
      vi.setSystemTime(new Date(Date.now() + 61_000));
      expect((await campPay({ ...input, amt: 200 })).duplicate).toBe(false);
      expect((await campPay(input)).duplicate).toBe(true);
      expect((await campPay(input)).duplicate).toBe(false);
      expect(rows.size).toBe(3);
      const [a, b, again, independent] = fake.rpcCalls('camp_pay');
      expect(a.req).toBe(again.req);
      expect(a.req).not.toBe(b.req);
      expect(a.req).not.toBe(independent.req);
    } finally { vi.useRealTimers(); }
  });
  it('does not share an unresolved key between cashier accounts', async () => {
    fake.rpc.camp_pay = () => ({ error: { message: 'Failed to fetch' } });
    await campPay(input);
    const original = fake.user;
    fake.user = { id: 'other-fixture-cashier' };
    await campPay(input);
    fake.user = original;
    await campPay(input);
    const [a, b, again] = fake.rpcCalls('camp_pay');
    expect(a.req).not.toBe(b.req);
    expect(a.req).toBe(again.req);
  });
});
