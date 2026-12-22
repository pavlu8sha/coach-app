import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';

const a = 'coach-a';
const b = 'parent-b';
const nav = () => screen.getByRole('navigation', { name: 'Разделы' });
const coachTab = async () => within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Группа' });
const expectParent = async () => {
  await waitFor(() => expect(within(nav()).getByRole('button', { name: 'Оплата' })).toBeInTheDocument());
  expect(within(nav()).queryByRole('button', { name: 'Группа' })).toBeNull();
};

let auth: ReturnType<typeof mockShellAuth>;
beforeEach(() => {
  fake.user = { id: a };
  fake.db.users = [
    { id: a, is_admin: false, chosen_role: 'coach' },
    { id: b, is_admin: false, chosen_role: 'parent' },
  ];
  fake.db.groups = [{ id: 'a-group', name: 'Учебная А' }];
  fake.db.coach_groups = [{ user_id: a, groups: fake.db.groups[0] }];
  fake.db.player_guardians = [{ user_id: b, players: { id: 'b-child', full_name: 'Ученик Б' } }];
  auth = mockShellAuth();
});
afterEach(() => auth.restore());

it('disposes the old coach menu and only mounts the verified new parent profile', async () => {
  render(<App />);
  fireEvent.click(await coachTab());
  expect((await coachTab()).getAttribute('aria-current')).toBe('page');
  await auth.change('SIGNED_IN', b);
  await expectParent();
  expect(screen.queryByText('Учебная А')).not.toBeInTheDocument();
  expect(fake.rpcCalls('auth.verifyOtp')).toHaveLength(0);
});

it('does not reopen the former profile when verification still reports the old account', async () => {
  const getUser = vi.spyOn(supabase.auth, 'getUser');
  render(<App />);
  await coachTab();
  getUser.mockResolvedValueOnce({ data: { user: { id: a } }, error: null });
  await auth.change('SIGNED_IN', b);
  expect(await screen.findByRole('heading', { name: 'Профиль недоступен' })).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await expectParent();
  expect(fake.rpcCalls('auth.verifyOtp')).toHaveLength(0);
});

it('discards the earlier role bootstrap if the account changes while its read is pending', async () => {
  const held = fake.hold('coach_groups');
  render(<App />);
  await waitFor(() => expect(fake.holds.coach_groups).toHaveLength(0));
  await auth.change('SIGNED_IN', b);
  await expectParent();
  await act(async () => held.release());
  await expectParent();
});

it('same-account refresh retains navigation; an explicit sign-out never retries a login by itself', async () => {
  const getUser = vi.spyOn(supabase.auth, 'getUser');
  render(<App />);
  fireEvent.click(await coachTab());
  const active = await coachTab();
  await act(async () => {}); // finish already mounted Group reads before checking the auth events
  const reads = getUser.mock.calls.length;
  for (const event of ['INITIAL_SESSION', 'TOKEN_REFRESHED', 'SIGNED_IN']) {
    await auth.change(event, a);
    expect(await coachTab()).toBe(active);
    expect(active.getAttribute('aria-current')).toBe('page');
  }
  expect(getUser).toHaveBeenCalledTimes(reads);
  await auth.change('SIGNED_OUT', null);
  expect(await screen.findByRole('heading', { name: 'Профиль недоступен' })).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
  expect(getUser).toHaveBeenCalledTimes(reads);
  expect(screen.getByRole('button', { name: 'Войти снова' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull();
  expect(fake.rpcCalls('auth.verifyOtp')).toHaveLength(0);
  await auth.change('SIGNED_IN', a);
  expect(await coachTab()).not.toBe(active);
  expect(getUser.mock.calls.length).toBeGreaterThan(reads);
});

it('an unavailable new-user verification fails closed and only retries reading the profile', async () => {
  const getUser = vi.spyOn(supabase.auth, 'getUser');
  render(<App />);
  await coachTab();
  getUser.mockResolvedValueOnce({ data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'Synthetic offline' } });
  await auth.change('SIGNED_IN', b);
  expect(await screen.findByRole('heading', { name: 'Профиль недоступен' })).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
  expect(fake.rpcCalls('auth.verifyOtp')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Войти снова' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await expectParent();
});

it('explicit re-entry in a browser returns to the existing welcome and login route', async () => {
  render(<App />);
  await coachTab();
  await auth.change('SIGNED_OUT', null);
  fireEvent.click(await screen.findByRole('button', { name: 'Войти снова' }));
  expect(await screen.findByRole('heading', { name: 'KicksApp' })).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
  expect(fake.rpcCalls('auth.verifyOtp')).toHaveLength(0);
});

it('explicit re-entry in Telegram uses the existing close-for-fresh-opening action only on click', async () => {
  render(<App />);
  await coachTab();
  const close = vi.fn();
  vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic-launch', close } });
  await auth.change('SIGNED_OUT', null);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Войти снова' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(fake.rpcCalls('auth.verifyOtp')).toHaveLength(0);
});

it('discards a pending monthly payment report when the admin changes account', async () => {
  fake.db.users[0].is_admin = true;
  fake.db.players = [{ id: 'old-player', full_name: 'Synthetic old payer', group_id: 'a-group', status: 'active' }];
  fake.db.prices = [{ id: 'price1', group_id: null, kind: 'subscription', amount: 165, valid_from: '2026-09-01', valid_to: null }];
  fake.db.payments = [{ id: 'payment1', player_id: 'old-player', amount: 150, paid_on: '2026-10-01' }];
  fake.db.subscriptions = [];
  render(<App />);
  fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Оплаты' }));
  await screen.findByRole('heading', { name: 'Прием оплат' });
  await act(async () => {});
  const held = fake.hold('payments');
  fireEvent.click(screen.getByRole('tab', { name: 'По месяцам' }));
  await screen.findByRole('heading', { name: 'Оплаты за месяц' });
  await waitFor(() => expect(fake.holds.payments).toHaveLength(0));
  await auth.change('SIGNED_IN', b);
  await expectParent();
  await act(async () => held.release());
  expect(screen.queryByRole('heading', { name: 'Оплаты за месяц' })).toBeNull();
  expect(screen.queryByText('Synthetic old payer')).toBeNull();
  expect(fake.rpcCalls('payment_add')).toHaveLength(0);
});

it('real admin More → club events pins identity and never displays the previous club cache', async () => {
  fake.db.users = [{ id: a, is_admin: true, chosen_role: 'admin' }, { id: b, is_admin: true, chosen_role: 'admin' }];
  fake.db.coach_groups = [];
  fake.db.player_guardians = [];
  const row = (name: string) => ({ id:name, name, starts_on:'2026-12-20', starts_time:null, place:null, base_price:100, signup_deadline:null, capacity:10, status:'active', active_count:0, free_places:10 });
  let release!: (v: unknown)=>void;
  fake.rpc.club_event_list = () => fake.user?.id===a ? [row('Old private club event')] : new Promise(r=>{release=r;});
  render(<App />);
  const openEvents=async()=>{
    fireEvent.click(within(await screen.findByRole('navigation',{name:'Разделы'})).getByRole('button',{name:'Еще'}));
    fireEvent.click(await screen.findByText('Мероприятия'));
  };
  await screen.findByRole('navigation',{name:'Разделы'});
  const sessionRead=vi.spyOn(supabase.auth,'getSession');
  await openEvents();
  await screen.findByText('Old private club event');
  expect(sessionRead).toHaveBeenCalled();
  await auth.change('SIGNED_IN',b);
  await openEvents();
  await waitFor(()=>expect(release).toBeDefined());
  expect(screen.queryByText('Old private club event')).toBeNull();
  await act(async()=>release([row('New public club event')]));
  expect(await screen.findByText('New public club event')).toBeVisible();
  expect(screen.queryByText('Old private club event')).toBeNull();
  sessionRead.mockRestore();
});
