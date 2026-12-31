import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { NavProvider, NavRoot, backStack } from './nav';
import { VerifiedPlayers } from './screens/Players';
import { setLangForTests } from './i18n';
import { saveThemePref } from './lib/theme';
import { applyTelegramTheme } from './ui/telegram-theme';

const club = 'club-a';
const groups = [{ id: 'g1', name: 'U9' }, { id: 'g2', name: 'U12' }];
const players = [
  { id: 'p1', name: 'Synthetic Linked', group_id: 'g1', linked: true, child_active: false },
  { id: 'p2', name: 'Synthetic Missing U9', group_id: 'g1', linked: false, child_active: false },
  { id: 'p3', name: 'Synthetic Missing U12', group_id: 'g2', linked: false, child_active: false },
  { id: 'p4', name: 'Synthetic Ungrouped', group_id: null, linked: false, child_active: false },
];
const snapshot = { groups, players };
let auth: ReturnType<typeof mockShellAuth>;

beforeEach(() => {
  fake.user = { id: 'u' };
  fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: club }];
  fake.db.clubs = [{ id: club, name: 'Synthetic club' }];
  fake.db.groups = groups.map(g => ({ ...g, club_id: club }));
  fake.db.players = players.map(p => ({ id: p.id, full_name: p.name, group_id: p.group_id, club_id: club, status: 'active' }));
  fake.rpc.player_access_coverage = () => snapshot;
  fake.rpc.parents_roster_snapshot = () => ({
    actor_id: 'u', club_id: club, users: [], unknown_users: [], guards: [], reqs: [], players: [], groups: [], covered_players: [],
  });
  auth = mockShellAuth();
});
afterEach(() => {
  auth.restore();
  setLangForTests('ru');
  saveThemePref('auto');
  applyTelegramTheme();
});

const nav = async () => within(await screen.findByRole('navigation', { name: 'Разделы' }));
async function openRequestsFromMore() {
  fireEvent.click((await nav()).getByRole('button', { name: 'Еще' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Запросы/ }));
  await screen.findByRole('heading', { name: 'Запросы родителей' });
}
const shortcut = () => screen.findByRole('button', { name: /Дети без привязки/ });
async function openMissing() {
  fireEvent.click(await shortcut());
  await screen.findByRole('heading', { name: 'Игроки · Привязки родителей' });
  await screen.findByText('Synthetic Missing U9');
}

it('opens the existing missing filter from More, returns to the Parents tab, preserves the ordinary Players filters', async () => {
  render(<App />);
  fireEvent.click((await nav()).getByRole('button', { name: 'Игроки' }));
  fireEvent.change(await screen.findByLabelText('Поиск игроков'), { target: { value: 'saved search' } });
  await openRequestsFromMore();
  fireEvent.click(screen.getByRole('tab', { name: 'Родители' }));
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(0);
  await openMissing();
  expect(screen.getByRole('button', { name: 'Без привязки', pressed: true })).toBeVisible();
  expect(screen.getByLabelText('Группа')).toHaveValue('');
  expect(screen.getByText('Synthetic Missing U12')).toBeVisible();
  expect(screen.getByText('Synthetic Ungrouped')).toBeVisible();
  expect(screen.queryByText('Synthetic Linked')).toBeNull();
  fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'g2' } });
  expect(screen.getByText('Synthetic Missing U12')).toBeVisible();
  expect(screen.queryByText('Synthetic Missing U9')).toBeNull();
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(await screen.findByRole('tab', { name: 'Родители', selected: true })).toBeVisible();
  fireEvent.click((await nav()).getByRole('button', { name: 'Игроки' }));
  expect(await screen.findByLabelText('Поиск игроков')).toHaveValue('saved search');
  fireEvent.click(screen.getByRole('button', { name: 'Привязки родителей' }));
  await screen.findByRole('heading', { name: 'Привязки родителей' });
  expect(await screen.findByRole('button', { name: 'Все', pressed: true })).toBeVisible();
  expect(screen.getByLabelText('Группа')).toHaveValue('');
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(2);
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
});

it('works when Requests itself is configured on the bottom bar, and Back keeps Requests selected', async () => {
  fake.db.club_settings = [{ club_id: club, key: 'admin_menu', value: JSON.stringify({ bar: ['sessions', 'players', 'requests', 'money'] }) }];
  render(<App />);
  fireEvent.click(await (await nav()).findByRole('button', { name: 'Запросы' }));
  await openMissing();
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  await screen.findByRole('heading', { name: 'Запросы родителей' });
  expect((await nav()).getByRole('button', { name: 'Запросы' })).toHaveAttribute('aria-current', 'page');
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1);
});

it.each(['coach', 'parent', 'guest', 'local'])('%s has no shortcut or coverage request', async role => {
  fake.db.users = [{ id: 'u', is_admin: false, chosen_role: role === 'local' ? 'coach' : role, club_id: club }];
  if (role === 'coach') fake.db.coach_groups = [{ user_id: 'u', groups: groups[0] }];
  if (role === 'local') fake.rpc.my_locations = () => ['Isani'];
  render(<App />);
  await nav();
  expect(screen.queryByRole('button', { name: /Дети без привязки/ })).toBeNull();
  expect(fake.rpcCalls('player_access_coverage')).toEqual([]);
});

it.each([{ is_admin: false, club_id: club }, { is_admin: true, club_id: null }])('direct coverage destination refuses invalid admin scope %#', async user => {
  fake.db.users = [{ id: 'u', ...user }];
  render(<NavProvider initial="requests"><NavRoot root="requests"><VerifiedPlayers coverageBack={() => undefined} /></NavRoot></NavProvider>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Нет прав на это действие.');
  expect(screen.getByRole('button', { name: 'Назад' })).toBeVisible();
  expect(fake.rpcCalls('player_access_coverage')).toEqual([]);
});

it('global admin without explicit club sees no shortcut in Requests', async () => {
  fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: null }];
  render(<App />);
  await openRequestsFromMore();
  expect(screen.queryByRole('button', { name: /Дети без привязки/ })).toBeNull();
  expect(fake.rpcCalls('player_access_coverage')).toEqual([]);
});

it('does not render a held previous-admin coverage response after switching to a parent', async () => {
  let release!: (value: typeof snapshot) => void;
  fake.rpc.player_access_coverage = () => new Promise(resolve => { release = resolve; });
  fake.db.users.push({ id: 'new-parent', is_admin: false, chosen_role: 'parent', club_id: club });
  render(<App />);
  await openRequestsFromMore();
  fireEvent.click(await shortcut());
  await waitFor(() => expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1));
  await auth.change('SIGNED_IN', 'new-parent');
  await (await nav()).findByRole('button', { name: 'Оплата' });
  await act(async () => release(snapshot));
  expect(screen.queryByText('Synthetic Missing U9')).toBeNull();
  expect(screen.queryByRole('button', { name: /Дети без привязки/ })).toBeNull();
});

it.each(['light', 'dark'] as const)('renders English shortcut and missing state in %s theme', async theme => {
  setLangForTests('en');
  saveThemePref(theme);
  applyTelegramTheme();
  render(<App />);
  const menu = within(await screen.findByRole('navigation', { name: /Sections/i }));
  fireEvent.click(menu.getByRole('button', { name: /More/i }));
  fireEvent.click(await screen.findByRole('button', { name: /^(Requests|Запросы)/i }));
  fireEvent.click(await screen.findByRole('button', { name: /Children without parent links/i }));
  expect(await screen.findByText('Synthetic Missing U9')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Players · Parent links' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Not linked', pressed: true })).toBeVisible();
  expect(document.documentElement).toHaveAttribute('data-theme', theme);
  expect(screen.queryByText('Synthetic Linked')).toBeNull();
});

it('the direct verified shortcut loads only shared coverage, not another Players list', async () => {
  const from = vi.spyOn(supabase, 'from');
  render(<NavProvider initial="requests"><NavRoot root="requests"><VerifiedPlayers coverageBack={() => undefined} /></NavRoot></NavProvider>);
  await screen.findByText('Synthetic Missing U9');
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1);
  expect(from.mock.calls.filter(([name]) => ['players', 'prices', 'payments', 'subscriptions'].includes(String(name)))).toEqual([]);
});

it('coverage filter and group remain on the same nested entry when switching tabs and returning', async () => {
  render(<App />);
  await openRequestsFromMore();
  await openMissing();
  fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'g2' } });
  fireEvent.change(screen.getByLabelText('Поиск игроков'), { target: { value: 'U12' } });
  fireEvent.click((await nav()).getByRole('button', { name: 'Игроки' }));
  await screen.findByRole('heading', { name: 'Игроки' });
  fireEvent.click((await nav()).getByRole('button', { name: 'Еще' }));
  await screen.findByRole('heading', { name: 'Игроки · Привязки родителей' });
  expect(await screen.findByText('Synthetic Missing U12')).toBeVisible();
  expect(screen.getByLabelText('Группа')).toHaveValue('g2');
  expect(screen.getByLabelText('Поиск игроков')).toHaveValue('U12');
  expect(screen.getByRole('button', { name: 'Без привязки', pressed: true })).toBeVisible();
  expect(screen.queryByText('Synthetic Missing U9')).toBeNull();
});

it('double tap pushes one entry and Back reopens defaults', async () => {
  render(<App />);
  await openRequestsFromMore();
  const button = await shortcut();
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  await screen.findByText('Synthetic Missing U9');
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'g2' } });
  fireEvent.change(screen.getByLabelText('Поиск игроков'), { target: { value: 'U12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Все', pressed: false }));
  act(() => { expect(backStack().invoke()).toBe(true); });
  await shortcut();
  await openMissing();
  expect(screen.getByLabelText('Группа')).toHaveValue('');
  expect(screen.getByLabelText('Поиск игроков')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Без привязки', pressed: true })).toBeVisible();
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(2);
});

it.each(['auth', 'staff-error', 'staff-reject'])('failed %s read exposes retry/back but never coverage', async which => {
  if (which === 'auth') vi.spyOn(supabase.auth, 'getUser').mockRejectedValueOnce(new Error('synthetic auth failure'));
  else if (which === 'staff-error') fake.errors.users = 'synthetic staff read failure';
  else fake.rejects.users = 'synthetic staff read failure';
  render(<NavProvider initial="requests"><NavRoot root="requests"><VerifiedPlayers coverageBack={() => undefined} /></NavRoot></NavProvider>);
  expect(await screen.findByText('Не удалось загрузить игроков')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Повторить' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Назад' })).toBeVisible();
  expect(fake.rpcCalls('player_access_coverage')).toEqual([]);
});

it('drops a held previous-generation response even after A to B to A', async () => {
  let release!: (value: typeof snapshot) => void;
  let calls = 0;
  fake.rpc.player_access_coverage = () => ++calls === 1 ? new Promise(resolve => { release = resolve; }) : snapshot;
  fake.db.users.push({ id: 'new-parent', is_admin: false, chosen_role: 'parent', club_id: club });
  render(<App />);
  await openRequestsFromMore();
  fireEvent.click(await shortcut());
  await waitFor(() => expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1));
  await auth.change('SIGNED_IN', 'new-parent');
  await (await nav()).findByRole('button', { name: 'Оплата' });
  await auth.change('SIGNED_IN', 'u');
  await (await nav()).findByRole('button', { name: 'Игроки' });
  await openRequestsFromMore();
  await openMissing();
  await act(async () => release({groups, players: players.map(p => p.id === 'p2' ? {...p, name: 'Old actor response'} : p)}));
  expect(screen.queryByText('Old actor response')).toBeNull();
  expect(screen.getByText('Synthetic Missing U9')).toBeVisible();
  expect(fake.rpcCalls('player_access_coverage')).toHaveLength(2);
});
