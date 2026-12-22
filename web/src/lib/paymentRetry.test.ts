import { describe, expect, it, vi } from 'vitest';

const payment = { player_id: 'private-player', amount: 142.37, method: 'private-method', paid_on: '2026-11-08' };
const refund = { pid: payment.player_id, amt: payment.amount, d: payment.paid_on, cmt: 'private-note', mth: 'Наличные' };

describe.each(['payment_add', 'camp_refund'] as const)('%s после потери ответа', rpc => {
  const send = async (amount = payment.amount) => rpc === 'payment_add'
    ? (await import('./paymentAdd')).addPayment({ ...payment, amount })
    : (await import('./campRefund')).refundCamp({ ...refund, amt: amount });

  it('A → 31 минута → перезагрузка → B → A: сервер учитывает A один раз, затем разрешает новый такой же платеж', async () => {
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
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31 * 60_000);
    try {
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
    } finally { vi.useRealTimers(); }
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

it('не принимает подтвержденный платеж за повтор, если удаление ключа не удалось', async () => {
  const { fake } = await import('../test/fakeSupabase');
  fake.reset();
  const { addPayment } = await import('./paymentAdd');
  const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
  fake.rpc.payment_add = () => ({ id: 'x', duplicate: false });
  try {
    expect((await addPayment(payment)).warning).toBeUndefined();
    vi.resetModules();
    const fresh = (await import('../test/fakeSupabase')).fake;
    fresh.rpc.payment_add = () => ({ id: 'y', duplicate: false });
    const a = fake.paymentKeys()[0];
    expect((await (await import('./paymentAdd')).addPayment(payment)).warning).toBeUndefined();
    expect(fresh.paymentKeys().at(-1)).not.toBe(a);
  } finally { remove.mockRestore(); }
});

it('предупреждает о подтвержденной записи, если после отправки не работает ни удаление, ни запись', async () => {
  const { fake } = await import('../test/fakeSupabase');
  fake.reset();
  const { addPayment } = await import('./paymentAdd');
  const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
  const write = vi.spyOn(Storage.prototype, 'setItem');
  fake.rpc.payment_add = () => {
    write.mockImplementation(() => { throw new Error('blocked'); });
    return { id: 'x', duplicate: false };
  };
  try {
    const first = await addPayment(payment);
    expect(first.error).toBeNull();
    expect(first.warning).toContain('Запись подтверждена');
    expect((await addPayment(payment)).error?.message).toContain('не отправлена');
    expect(fake.paymentKeys()).toHaveLength(1);
  } finally { remove.mockRestore(); write.mockRestore(); }
});

it('запись обычного платежа не завершает прежний составной платеж со скидкой', async () => {
  const { fake } = await import('../test/fakeSupabase');
  fake.reset();
  fake.rpc.payment_add = () => ({ id: 'x', duplicate: false });
  const { addPayment } = await import('./paymentAdd');
  const first = await addPayment(payment, { keep: true, discount: true });
  expect(first.error).toBeNull();
  expect((await addPayment(payment)).error?.message).toContain('платеж со скидкой не завершен');
  expect(fake.paymentKeys()).toHaveLength(1);
  expect(first.settle!()).toBe(true);
  expect((await addPayment(payment)).error).toBeNull();
  expect(fake.paymentKeys()).toHaveLength(2);
  expect(fake.paymentKeys()[0]).not.toBe(fake.paymentKeys()[1]);
});

it('не завершает скидку по чужой, отмененной или несовпадающей записи журнала', async () => {
  const { fake } = await import('../test/fakeSupabase');
  fake.reset();
  fake.rpc.payment_add = () => ({ id: 'p1' });
  const { addPayment, recoverDiscountPayment } = await import('./paymentAdd');
  const input = { ...payment, for_month: '2026-11-01' };
  await addPayment(input, { keep: true, discount: true });
  const row = { id: 'p1', player_id: input.player_id, request_id: fake.paymentKeys()[0], recorded_by: 'u', amount: input.amount, paid_on: input.paid_on, method: input.method, for_month: input.for_month };
  fake.db.payments = [{ ...row, recorded_by: 'another-user' }];
  expect((await recoverDiscountPayment(input)).error).not.toBeNull();
  fake.db.payments = [{ ...row, amount: row.amount + 1 }];
  expect((await recoverDiscountPayment(input)).error).not.toBeNull();
  fake.db.payments = [row, { id: 'cancel-p1', cancels: row.id }];
  expect((await recoverDiscountPayment(input)).error).not.toBeNull();
  fake.db.payments = [row];
  fake.errors.payments = 'journal unavailable';
  expect((await recoverDiscountPayment(input)).error).not.toBeNull();
  delete fake.errors.payments;
  expect((await recoverDiscountPayment(input)).duplicate).toBe(true);
  expect(fake.paymentKeys()).toHaveLength(1);
});
