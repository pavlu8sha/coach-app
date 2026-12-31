import { expect, it, vi } from 'vitest';
import { operations, reversePayment, changePaymentMethod, finishDiscount } from './cashOperations';
import { CashActorChanged, type CashAuthorization } from './cashMutationScope';
import { supabase } from '../test/fakeSupabase';

const authFor = (current: () => boolean = () => true): CashAuthorization => ({
  actor: 'u', token: 'synthetic', signal: new AbortController().signal, current,
});

it('all cash writers refuse a stale actor before querying the ledger', async () => {
  const auth = authFor(() => false);
  const rpc = vi.spyOn(supabase, 'rpc');
  const from = vi.spyOn(supabase, 'from');
  const chosen = [
    operations.subscription('p', '2026-12-01'), operations.equipment('o'), operations.individual('s', 'p'),
    operations.extra('s', 'p'), operations.camp('participant'), operations.match('m', 'p'), operations.event('t', 'p'),
    operations.guest('s', 'p'), operations.ownVisit('s', 'p'), operations.clubEvent('e', 'p'),
  ];
  for (const op of chosen) {
    // payFee may map a failed RPC into a result. The required invariant is zero request construction.
    try { await op.pay(auth, 15, 'Наличные', '2026-12-22', 'req'); } catch { /* expected */ }
  }
  await expect(finishDiscount(auth, chosen[0].discount!)).rejects.toBeInstanceOf(CashActorChanged);
  expect(() => chosen[7].closeFree!(auth, 0, 'synthetic')).toThrow(CashActorChanged);
  expect(() => reversePayment(auth, { id: 'x', player_id: 'p', amount: 15 }, '2026-12-22')).toThrow(CashActorChanged);
  expect(() => changePaymentMethod(auth, 'x', 'Наличные', 'Перевод')).toThrow(CashActorChanged);
  expect(rpc).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
  rpc.mockRestore();
  from.mockRestore();
});

it('discount response is distinct from the confirmed payment and never settles a key', async () => {
  const auth = authFor();
  const discount = vi.fn(async () => ({ error: null }));
  expect(await finishDiscount(auth, discount)).toEqual({ status: 'confirmed' });
  expect(discount).toHaveBeenCalledWith(auth);
  expect(await finishDiscount(auth, async () => ({ error: { message: 'synthetic error' } }))).toEqual({ status: 'failed', error: { message: 'synthetic error' } });
  expect(await finishDiscount(auth, async () => { throw Error('synthetic response lost'); })).toEqual({ status: 'unknown' });
});

it('does not return discount success or unknown when the verified actor is lost in flight', async () => {
  let current = true;
  const auth = authFor(() => current);
  await expect(finishDiscount(auth, async () => { current = false; return { error: null }; })).rejects.toBeInstanceOf(CashActorChanged);
});
