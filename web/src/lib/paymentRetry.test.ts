import { beforeEach, describe, expect, it, vi } from 'vitest';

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

it('завершение после смены актера не снимает незавершенный ключ исходного актера', async () => {
  const { fake } = await import('../test/fakeSupabase');
  fake.reset();
  const { retryTicket } = await import('./paymentRetry');
  const fields = [payment.player_id, payment.amount, payment.paid_on, 'Наличные', null];
  const controller = new AbortController();
  let current = true;
  const auth = { actor: 'u', token: 'synthetic-a', current: () => current, signal: controller.signal };
  const ticket = (await retryTicket('payment_add', fields, 'plain', false, auth))!;
  const saved = JSON.stringify(localStorage);
  fake.user = { id: 'synthetic-b' };
  current = false;
  expect(ticket.settle()).toBe(false);
  expect(JSON.stringify(localStorage)).toEqual(saved);
  current = true;
  controller.abort();
  expect(ticket.settle()).toBe(false);
  expect(JSON.stringify(localStorage)).toEqual(saved);

  const other = (await retryTicket('payment_add', fields))!;
  expect(other.key).not.toBe(ticket.key);
  fake.user = { id: 'u' };
  const resumed = (await retryTicket('payment_add', fields))!;
  expect(resumed.key).toBe(ticket.key);
  expect(resumed.settle()).toBe(true);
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

describe('#1016: переход с английского значения способа оплаты', () => {
  beforeEach(async () => {
    // Reload tests create a fresh module instance, so shared test/setup resets a different fake.
    vi.resetModules();
    (await import('../test/fakeSupabase')).fake.reset();
  });

  it.each([
    ['Cash', 'Наличные', 142.37],
    ['Transfer', 'Перевод', 142.37],
    ['Correction', 'Исправление', -142.37],
  ] as const)('старый %s, потерянный ответ и перезагрузка не создают новый %s', async (oldMethod, method, amount) => {
    const { fake } = await import('../test/fakeSupabase');
    const old = { ...payment, amount, method: oldMethod, for_month: '2026-11-01' };
    const records = new Set<string>();
    fake.rpc.payment_add = ({ req }) => {
      records.add(req);
      return { error: { message: 'Failed to fetch' } };
    };
    const before = (await import('./paymentAdd')).addPayment;
    expect((await before(old)).error).toBeTruthy();
    expect(fake.paymentKeys()).toHaveLength(1);
    const stored = JSON.stringify(localStorage);
    vi.resetModules();
    const fresh = (await import('../test/fakeSupabase')).fake;
    fresh.reset();
    fresh.rpc.payment_add = ({ req }) => { records.add(req); return { duplicate: false, id: req }; };
    const result = await (await import('./paymentAdd')).addPayment({ ...old, method });
    expect(result.error?.message).toContain('другим названием способа');
    expect(fresh.paymentKeys()).toHaveLength(0);
    expect(records.size).toBe(1);
    expect(JSON.stringify(localStorage)).toBe(stored);
  });

  it.each([['Наличные', 'Cash'], ['Перевод', 'Transfer'], ['Исправление', 'Correction']] as const)('канонический %s также блокирует старый %s', async (method, oldMethod) => {
    const { fake } = await import('../test/fakeSupabase');
    const { retryTicket } = await import('./paymentRetry');
    const p = { ...payment, method, amount: method === 'Исправление' ? -payment.amount : payment.amount };
    await retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, method, null]);
    const stored = JSON.stringify(localStorage);
    const { addPayment } = await import('./paymentAdd');
    expect((await addPayment({ ...p, method: oldMethod })).error?.message).toContain('другим названием способа');
    expect(fake.paymentKeys()).toHaveLength(0);
    expect(JSON.stringify(localStorage)).toBe(stored);
  });

  it.each([['plain', true], ['discount', false]] as const)('старый %s блокирует новый платеж и восстановление скидки', async (purpose, discount) => {
    const { fake } = await import('../test/fakeSupabase');
    const { retryTicket } = await import('./paymentRetry');
    const p = { ...payment, method: 'Наличные', for_month: '2026-11-01' };
    await retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, 'Cash', p.for_month], purpose);
    const stored = JSON.stringify(localStorage);
    const { addPayment, recoverDiscountPayment, hasDiscountPayment } = await import('./paymentAdd');
    expect((await addPayment(p, { discount })).error?.message).toContain('другим названием способа');
    expect(await hasDiscountPayment(p)).toBe(false);
    expect((await recoverDiscountPayment(p)).error?.message).toContain('другим названием способа');
    expect(fake.paymentKeys()).toHaveLength(0);
    expect(JSON.stringify(localStorage)).toBe(stored);
  });

  it('старый маркер остается блокером, если запись подтверждения в хранилище не удалась', async () => {
    const { fake } = await import('../test/fakeSupabase');
    const { addPayment } = await import('./paymentAdd');
    const p = { ...payment, method: 'Cash' };
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    const write = vi.spyOn(Storage.prototype, 'setItem');
    fake.rpc.payment_add = () => {
      write.mockImplementation(() => { throw new Error('blocked'); });
      return { id: 'x', duplicate: false };
    };
    try {
      expect((await addPayment(p)).warning).toContain('Запись подтверждена');
      const saved = JSON.stringify(localStorage);
      expect((await addPayment({ ...p, method: 'Наличные' })).error?.message).toContain('другим названием способа');
      expect(fake.paymentKeys()).toHaveLength(1);
      expect(JSON.stringify(localStorage)).toBe(saved);
    } finally { remove.mockRestore(); write.mockRestore(); }
  });

  it('поврежденный старый маркер не считается подтвержденным даже после перезагрузки', async () => {
    const { fake } = await import('../test/fakeSupabase');
    const { retryTicket } = await import('./paymentRetry');
    const p = { ...payment, method: 'Перевод' };
    await retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, 'Transfer', null]);
    const slot = localStorage.key(0)!;
    const malformed = '1:invalid-key:settled';
    localStorage.setItem(slot, malformed);
    vi.resetModules();
    const fresh = (await import('../test/fakeSupabase')).fake;
    fresh.reset();
    expect((await (await import('./paymentAdd')).addPayment(p)).error?.message).toContain('другим названием способа');
    expect(fresh.paymentKeys()).toHaveLength(0);
    expect(localStorage.getItem(slot)).toBe(malformed);
  });

  it('подтвержденный старый маркер не блокирует новый, а другой игрок/месяц/автор не делят ключ', async () => {
    const { fake } = await import('../test/fakeSupabase');
    const { retryTicket } = await import('./paymentRetry');
    const p = { ...payment, method: 'Наличные', for_month: '2026-11-01' };
    const old = (await retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, 'Cash', p.for_month]))!;
    const slot = localStorage.key(0)!;
    localStorage.setItem(slot, Date.now() + ':' + old.key + ':settled');
    const { addPayment } = await import('./paymentAdd');
    fake.rpc.payment_add = () => ({ duplicate: false });
    expect((await addPayment(p)).error).toBeNull();
    await retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, 'Cash', p.for_month]);
    expect((await addPayment({ ...p, player_id: 'synthetic-other' })).error).toBeNull();
    expect((await addPayment({ ...p, for_month: '2026-12-01' })).error).toBeNull();
    expect((await addPayment({ ...p, amount: 100 })).error).toBeNull();
    fake.user = { id: 'synthetic-other-user' };
    expect((await addPayment(p)).error).toBeNull();
    expect(fake.paymentKeys()).toHaveLength(5);
  });

  it('проверка старого слота в отсутствие Web Locks и при ошибке чтения закрыта по умолчанию', async () => {
    vi.stubGlobal('navigator', { locks: undefined });
    const { fake } = await import('../test/fakeSupabase');
    const { retryTicket } = await import('./paymentRetry');
    const p = { ...payment, method: 'Наличные' };
    await retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, 'Cash', null]);
    const { addPayment } = await import('./paymentAdd');
    expect((await addPayment(p)).error?.message).toContain('другим названием способа');
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage blocked'); });
    try { expect((await addPayment(p)).error?.message).toContain('не отправлена'); }
    finally { read.mockRestore(); }
    expect(fake.paymentKeys()).toHaveLength(0);
  });

  it('каноническая попытка блокирует оба отпечатка в стабильном порядке', async () => {
    const acquired: string[] = [];
    vi.stubGlobal('navigator', { locks: { request: async (name: string, callback: () => unknown) => { acquired.push(name); return callback(); } } });
    const { retryTicket } = await import('./paymentRetry');
    const p = { ...payment, method: 'Перевод' };
    await retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, 'Transfer', null]);
    const oldSlot = acquired[0];
    acquired.length = 0;
    await expect(retryTicket('payment_add', [p.player_id, p.amount, p.paid_on, p.method, null])).rejects.toThrow('legacy payment method label');
    expect(acquired).toHaveLength(2);
    expect(acquired).toContain(oldSlot);
    expect(acquired).toEqual([...acquired].sort());
  });
});
