import { describe, expect, it, vi } from 'vitest';

const payment = { player_id: 'private-player', amount: 142.37, method: 'private-method', paid_on: '2026-11-08' };
const refund = { pid: payment.player_id, amt: payment.amount, d: payment.paid_on, cmt: 'private-note' };

describe.each(['payment_add', 'camp_refund'] as const)('%s после потери ответа', rpc => {
  const send = async (amount = payment.amount) => rpc === 'payment_add'
    ? (await import('./paymentAdd')).addPayment({ ...payment, amount })
    : (await import('./campRefund')).refundCamp({ ...refund, amt: amount });

  it('A → перезагрузка → B → A: сервер учитывает A один раз, затем разрешает новый такой же платеж', async () => {
    const { fake } = await import('../test/fakeSupabase');
    fake.reset();
    const records = new Set<string>();
    fake.rpc[rpc] = ({ req }) => {
      const duplicate = records.has(req);
      records.add(req);
      if (fake.rpcCalls(rpc).length === 1) return { error: { message: 'Failed to fetch' } };
      return { id: req, duplicate };
    };
    expect((await send()).error).toBeTruthy();
    const raw = JSON.stringify(localStorage);
    for (const value of Object.values({ ...payment, ...refund })) expect(raw).not.toContain(String(value));
    vi.resetModules();
    const fresh = (await import('../test/fakeSupabase')).fake;
    fresh.reset();
    fresh.rpc[rpc] = ({ req }) => {
      const duplicate = records.has(req);
      records.add(req);
      return { id: req, duplicate };
    };
    expect((await send(100)).duplicate).toBe(false);
    expect((await send()).duplicate).toBe(true);
    expect(records.size).toBe(2);
    expect((await send()).duplicate).toBe(false);
    expect(records.size).toBe(3);
    expect(localStorage.length).toBe(0);
  });

  it('отделяет попытки разных пользователей', async () => {
    const { fake } = await import('../test/fakeSupabase');
    fake.reset();
    fake.rpc[rpc] = () => ({ error: { message: 'network' } });
    await send();
    fake.user = { id: 'another-user' };
    await send();
    fake.user = { id: 'u' };
    await send();
    const [a, b, again] = fake.rpcCalls(rpc);
    expect(a.req).not.toBe(b.req);
    expect(a.req).toBe(again.req);
  });

  it('при запрете записи в хранилище деньги не проводятся', async () => {
    const { fake } = await import('../test/fakeSupabase');
    fake.reset();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    try {
      expect((await send()).error?.message).toContain('не отправлена');
      expect(fake.rpcCalls(rpc)).toHaveLength(0);
    } finally { write.mockRestore(); }
  });
});

it('запоздалое завершение составной оплаты не удаляет ключ новой попытки', async () => {
  const { fake } = await import('../test/fakeSupabase');
  fake.reset();
  fake.rpc.payment_add = () => ({ id: 'x', duplicate: false });
  const { addPayment, paymentKey } = await import('./paymentAdd');
  const first = await addPayment(payment, { keep: true });
  expect(await paymentKey(payment)).toBe(fake.paymentKeys()[0]);
  first.settle!();
  const next = await paymentKey(payment);
  expect(next).not.toBe(fake.paymentKeys()[0]);
  first.settle!();
  expect(await paymentKey(payment)).toBe(next);
});
