import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { fake, supabase } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { monthIso } from '../lib/monthFormat';
import { today, addDays } from '../lib/coach';

const adminA = 'cash-actor-a';
const adminB = 'cash-actor-b';
const club = 'cash-actor-club';
const player = 'cash-actor-player';
const month = monthIso(new Date());
let auth: ReturnType<typeof mockShellAuth>;
beforeEach(() => {
  fake.user = { id: adminA };
  fake.db.users = [adminA, adminB].map(id => ({ id, club_id: club, is_admin: true, chosen_role: 'parent' }));
  fake.db.clubs = [{ id: club }];
  fake.db.groups = [{ id: 'cash-actor-group', name: 'U9-A', has_subscription: true }];
  fake.db.players = [{ id: player, full_name: 'Synthetic Cash Player', group_id: 'cash-actor-group', groups: { name: 'U9-A', has_subscription: true }, status: 'active', pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
  fake.db.prices = [{ group_id: null, kind: 'subscription', amount: 165, valid_from: '2020-01-01', valid_to: null }];
  fake.db.payments = [{ id: 'cash-actor-old', player_id: player, amount: 50, paid_on: month, method: 'Наличные' }];
  fake.db.subscriptions = [];
  fake.rpc.cash_day_service = () => [];
  auth = mockShellAuth();
});
afterEach(() => auth.restore());

async function openDiscount() {
  const nav = await screen.findByRole('navigation', { name: 'Разделы' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Оплаты' }));
  fireEvent.change(await screen.findByLabelText(/^Игрок/), { target: { value: 'Synthetic Cash' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Synthetic Cash Player.*U9-A/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Перевод' }));
  const sub = (await screen.findByText(/Внесено 50 ₾ из 165 ₾/)).closest('.ks-card') as HTMLElement;
  fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
  fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '60' } });
  fireEvent.click(within(sub).getByRole('button', { name: 'Оплатить со скидкой' }));
  const confirm = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Оплатить' });
  return { sub, confirm };
}

it.each(['B', 'B→A'])('does not complete old cash discount after verified account switch %s', async mode => {
  let release!: (value: unknown) => void;
  const held = new Promise<unknown>(resolve => { release = resolve; });
  const writers: string[] = [];
  fake.rpc.payment_add = ({ req, amt, d, fm, mth }) => {
    writers.push(fake.user!.id);
    // Simulate committed request whose response was held, not a second payment.
    fake.db.payments.push({ id: 'cash-actor-committed', request_id: req, recorded_by: adminA, player_id: player, amount: amt, paid_on: d, for_month: fm, method: mth });
    return held;
  };
  render(<App />);
  const { sub, confirm } = await openDiscount();
  fireEvent.click(confirm);
  await waitFor(() => expect(fake.rpcCalls('payment_add')).toHaveLength(1));
  expect(writers).toEqual([adminA]);
  const key = fake.rpcCalls('payment_add')[0].req;
  await auth.change('SIGNED_IN', adminB);
  await waitFor(() => expect(sub.isConnected).toBe(false));
  if (mode === 'B→A') await auth.change('SIGNED_IN', adminA);
  await act(async () => release({ data: { id: 'cash-actor-committed', duplicate: false } }));
  expect(fake.writes('subscriptions', 'upsert')).toEqual([]);
  expect(fake.rpcCalls('payment_add')).toHaveLength(1);
  expect(Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!)).some(v => v?.includes(key))).toBe(true);
});

it('does not dispatch a confirmed operation under a mismatching session', async () => {
  render(<App />);
  const { confirm } = await openDiscount();
  const spy = vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
    data: { session: { user: { id: adminB }, access_token: 'synthetic-token-B' } }, error: null,
  });
  fireEvent.click(confirm);
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  expect(fake.rpcCalls('payment_add')).toEqual([]);
  expect(fake.writes('subscriptions', 'upsert')).toEqual([]);
});

it('same verified actor still records one payment and one discount', async () => {
  fake.rpc.payment_add = () => ({ data: { id: 'cash-actor-success', duplicate: false } });
  render(<App />);
  const { confirm } = await openDiscount();
  fireEvent.click(confirm);
  await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toHaveLength(1));
  expect(fake.rpcCalls('payment_add')).toHaveLength(1);
});

it('same actor route departure after confirm while session acquisition is held sends no payment', async () => {
  render(<App />);
  const { sub, confirm } = await openDiscount();
  let release!: (value: unknown) => void;
  const held = new Promise(resolve => { release = resolve; });
  const spy = vi.spyOn(supabase.auth, 'getSession').mockImplementationOnce(() => held);
  fireEvent.click(confirm);
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('tab', { name: 'По месяцам' }));
  await waitFor(() => expect(sub.isConnected).toBe(false));
  await act(async () => release({ data: { session: { user: { id: adminA }, access_token: 'synthetic-token-A' } }, error: null }));
  expect(fake.rpcCalls('payment_add')).toEqual([]);
  expect(fake.writes('subscriptions', 'upsert')).toEqual([]);
});

it('same actor departing CashDesk after first committed payment never continues old discount', async () => {
  let release!: (value: unknown) => void;
  const held = new Promise(resolve => { release = resolve; });
  fake.rpc.payment_add = ({ req, amt, d, fm, mth }) => {
    fake.db.payments.push({ id: 'cash-route-committed', request_id: req, recorded_by: adminA, player_id: player, amount: amt, paid_on: d, for_month: fm, method: mth });
    return held;
  };
  render(<App />);
  const { sub, confirm } = await openDiscount();
  fireEvent.click(confirm);
  await waitFor(() => expect(fake.rpcCalls('payment_add')).toHaveLength(1));
  const key = fake.rpcCalls('payment_add')[0].req;
  fireEvent.click(screen.getByRole('tab', { name: 'По месяцам' }));
  await waitFor(() => expect(sub.isConnected).toBe(false));
  await act(async () => release({ data: { id: 'cash-route-committed', duplicate: false } }));
  expect(fake.writes('subscriptions', 'upsert')).toEqual([]);
  expect(fake.rpcCalls('payment_add')).toHaveLength(1);
  expect(Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!)).some(v => v?.includes(key))).toBe(true);
});

it('does not expose old-day correction while the newly selected day is loading', async () => {
  const currentDay = today();
  const previousDay = addDays(currentDay, -1);
  fake.db.payments = [
    { id: 'cash-today', player_id: player, amount: 50, paid_on: currentDay, method: 'Наличные', players: { full_name: 'Synthetic Today Row' } },
    { id: 'cash-yesterday', player_id: player, amount: 40, paid_on: previousDay, method: 'Наличные', players: { full_name: 'Synthetic Yesterday Row' } },
  ];
  render(<App />);
  const nav = await screen.findByRole('navigation', { name: 'Разделы' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Оплаты' }));
  const old = await screen.findByRole('button', { name: 'Действия: Synthetic Today Row' });
  const held = fake.hold('payments');
  fireEvent.change(screen.getByLabelText('Дата платежей'), { target: { value: previousDay } });
  expect(screen.queryByRole('button', { name: 'Действия: Synthetic Today Row' })).toBeNull();
  expect(old.isConnected).toBe(false);
  expect(screen.queryByRole('button', { name: 'Действия: Synthetic Yesterday Row' })).toBeNull();
  // The stale detached node cannot open a confirmation or dispatch a mutation.
  fireEvent.click(old);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fake.writes('payments', 'insert')).toEqual([]);
  expect(fake.rpcCalls('payment_set_method')).toEqual([]);
  await act(async () => held.release());
  expect(await screen.findByRole('button', { name: 'Действия: Synthetic Yesterday Row' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Действия: Synthetic Today Row' })).toBeNull();
});

it.each(['B', 'B→A', 'route', 'day'])('keeps the payment ticket and reports a late unknown discount only on the same card (%s)', async mode => {
  fake.rpc.payment_add = () => ({ data: { id: 'cash-discount-committed', duplicate: false } });
  let reject!: (reason: Error) => void;
  const held = new Promise<never>((_, fail) => { reject = fail; });
  // The synthetic discount is dispatched once under A; delay only its response.
  const original = supabase.from.bind(supabase);
  vi.spyOn(supabase, 'from').mockImplementation((raw: unknown) => {
    const table = String(raw);
    const q = original(table);
    if (table !== 'subscriptions') return q;
    const upsert = q.upsert.bind(q);
    q.upsert = (...args: any[]) => {
      const result = upsert(...args);
      const then = result.then.bind(result);
      result.then = (resolve: any, fail: any) => then((value: unknown) => held.then(() => resolve(value), fail), fail);
      return result;
    };
    return q;
  });
  render(<App />);
  const { sub, confirm } = await openDiscount();
  fireEvent.click(confirm);
  await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toHaveLength(1));
  const key = fake.rpcCalls('payment_add')[0].req;
  if (mode === 'route') {
    fireEvent.click(screen.getByRole('tab', { name: 'По месяцам' }));
    await waitFor(() => expect(sub.isConnected).toBe(false));
  } else if (mode === 'day') {
    fireEvent.change(screen.getByLabelText('Дата платежей'), { target: { value: addDays(today(), -1) } });
  } else {
    await auth.change('SIGNED_IN', adminB);
    await waitFor(() => expect(sub.isConnected).toBe(false));
    if (mode === 'B→A') await auth.change('SIGNED_IN', adminA);
  }
  await act(async () => reject(new Error('synthetic lost discount response')));
  expect(fake.rpcCalls('payment_add')).toHaveLength(1);
  expect(fake.writes('subscriptions', 'upsert')).toHaveLength(1);
  expect(fake.rpcCalls('payment_add')[0].d).toBe(today());
  if (mode === 'day') expect(screen.getByText(/Ответ по скидке не получен/)).toBeVisible();
  else expect(screen.queryByText(/Ответ по скидке не получен/)).toBeNull();
  expect(Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!)).some(v => v?.includes(key))).toBe(true);
});

it.each(['B', 'B→A'])('equipment retry key belongs to verified actor lifetime, not prior account (%s)', async mode => {
  fake.db.equipment_orders = [{ id: 'synthetic-order', player_id: player, ordered_on: '2020-01-01', total: 100, paid: 0, status: 'new', equipment_order_lines: [{kit:'Synthetic Kit'}] }];
  let release!: (value: unknown) => void;
  const held = new Promise<unknown>(resolve => { release = resolve; });
  const actors: string[] = [];
  fake.rpc.eq_add_payment = () => {
    actors.push(fake.user!.id);
    return actors.length === 1 ? held : 100;
  };
  async function submit() {
    const nav = await screen.findByRole('navigation', { name: 'Разделы' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Оплаты' }));
    fireEvent.change(await screen.findByLabelText(/^Игрок/), { target: { value: 'Synthetic Cash' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Synthetic Cash Player.*U9-A/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевод' }));
    const c = (await screen.findByText('Synthetic Kit')).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(c).getByLabelText(/Сумма/), { target: { value: '25' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    return c;
  }
  render(<App />);
  const old = await submit();
  await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toHaveLength(1));
  await auth.change('SIGNED_IN', adminB);
  await waitFor(() => expect(old.isConnected).toBe(false));
  if (mode === 'B→A') await auth.change('SIGNED_IN', adminA);
  await submit();
  await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toHaveLength(2));
  expect(actors).toEqual([adminA, mode === 'B→A' ? adminA : adminB]);
  expect(fake.rpcCalls('eq_add_payment')[0].req).not.toBe(fake.rpcCalls('eq_add_payment')[1].req);
  await act(async () => release({ error: { message: 'network' } }));
  expect(fake.rpcCalls('eq_add_payment')).toHaveLength(2);
});
