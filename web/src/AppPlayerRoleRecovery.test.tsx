import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { tr, setLangForTests, type Lang } from './i18n';
import { ROLE_ERR_NETWORK } from './lib/role';

const a = { account: 'synthetic-player-account-a', id: 'synthetic-player-a', name: 'Synthetic Player A', group: 'U9-A' };
const b = { account: 'synthetic-player-account-b', id: 'synthetic-player-b', name: 'Synthetic Player B', group: 'U11-B' };
const bar = () => screen.getByRole('navigation', { name: tr('Разделы') });
const tab = async (name: string) => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr(name) }));
const role = async (name: string) => {
  // RoleSelect currently defines its two-line titles at module initialization.
  fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + name) }));
};
const noPrivate = () => {
  for (const child of [a, b]) {
    expect(screen.queryByText(child.name, { exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: tr('Карточка игрока: {name}', { name: child.name }) })).toBeNull();
    expect(screen.queryByRole('button', { name: tr('Профиль игрока: {name}', { name: child.name }) })).toBeNull();
  }
  expect(screen.queryByText(tr('Мой профиль игрока'))).toBeNull();
  expect(screen.queryByRole('button', { name: tr('Матчи') })).toBeNull();
  expect(screen.queryByRole('button', { name: tr('Оплата') })).toBeNull();
};
const expectGuest = async () => {
  await waitFor(() => expect(within(bar()).getAllByRole('button').map(x => x.textContent)).toEqual([tr('О клубе'), tr('Расписание')]));
  noPrivate();
};
const expectChild = async (child: typeof a, other: typeof a) => {
  expect(await screen.findByRole('button', { name: tr('Карточка игрока: {name}', { name: child.name }) })).toBeVisible();
  expect(screen.queryByText(other.name, { exact: true })).toBeNull();
  expect(within(bar()).getByRole('button', { name: tr('Матчи') })).toBeVisible();
};
const openProfile = async () => {
  await tab('Профиль');
  fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + tr('Мой профиль игрока')) }));
};

afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

it.each(['ru', 'en', 'ka'] as Lang[])('#1626E: player role recovery and re-entry never display another account (%s)', async lang => {
  setLangForTests(lang);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00Z'));
  fake.user = { id: a.account };
  fake.db.users = [a, b].map(x => ({ id: x.account, club_id: 'synthetic-club', is_admin: false, chosen_role: 'child' }));
  fake.db.clubs = [{ id: 'synthetic-club' }];
  fake.db.child_links = [a, b].map(x => ({ user_id: x.account, player_id: x.id, players: { id: x.id, full_name: x.name, groups: { name: x.group } } }));
  fake.db.players = [a, b].map(x => ({ id: x.id, full_name: x.name, groups: { name: x.group }, status: 'active', birth_date: '2017-01-01' }));
  fake.db.match_players = [];
  fake.rpc.my_children = () => [];
  fake.rpc.child_calendar = () => [];
  const photoReads: { account: string | undefined; player: string }[] = [];
  fake.rpc.player_photo_get = ({ p }) => {
    photoReads.push({ account: fake.user?.id, player: p });
    return null;
  };
  const roleWrites: { account: string; r: string }[] = [];
  let failFirst = true;
  fake.rpc.set_my_role = ({ r }) => {
    roleWrites.push({ account: fake.user!.id, r });
    if (failFirst) { failFirst = false; return { error: { message: 'Failed to fetch' } }; }
    const row = fake.db.users.find(x => x.id === fake.user!.id);
    if (row) row.chosen_role = r;
    return null;
  };
  const late = { title: 'Synthetic B late training', day: '2026-12-10', starts_at: '14:00:00', kind: 'group', group_name: b.group, status: 'present' };
  const fresh = { ...late, title: 'Synthetic A fresh training', group_name: a.group };
  let finishB!: (rows: unknown) => void;
  const pendingB = new Promise<unknown>(resolve => { finishB = resolve; });
  const privateReads: { account: string | undefined; player: string }[] = [];
  fake.rpc.player_training_history = ({ p }) => {
    privateReads.push({ account: fake.user?.id, player: p });
    return p === b.id ? pendingB : p === a.id ? [fresh] : { error: { message: 'forbidden' } };
  };
  const auth = mockShellAuth();
  try {
    render(<App />);
    await expectChild(a, b);
    await tab('Профиль');
    expect(await screen.findByText(tr('Привязан к игроку {name}. Отвязать может родитель.', { name: a.name }))).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + tr('Сменить роль')) }));
    await role('Гость');
    expect(await screen.findByRole('alert')).toHaveTextContent(tr(ROLE_ERR_NETWORK));
    expect(fake.db.users[0].chosen_role).toBe('child');
    await role('Гость');
    await expectGuest();
    expect(fake.db.users[0].chosen_role).toBe('guest');
    const guestReads = fake.rpcCalls('player_photo_get').length;

    // A verified sign-out and a different actor's entry, without any real login.
    await auth.change('SIGNED_OUT', null);
    expect(await screen.findByRole('button', { name: tr('Войти снова') })).toBeVisible();
    expect(screen.queryByRole('navigation')).toBeNull();
    noPrivate();
    const heldBLink = fake.hold('child_links');
    await auth.change('SIGNED_IN', b.account);
    await waitFor(() => expect(fake.holds.child_links).toHaveLength(0));
    expect(screen.queryByRole('navigation', { name: tr('Разделы') })).toBeNull();
    noPrivate();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(guestReads);
    await act(async () => heldBLink.release());
    await expectChild(b, a);
    await openProfile();
    expect(await screen.findByRole('heading', { name: b.name })).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: tr('Тренировки') }));
    await waitFor(() => expect(privateReads).toEqual([{ account: b.account, player: b.id }]));
    expect(screen.queryByText(late.title)).toBeNull();

    // A returns with the persisted guest role while B's private read is unresolved.
    await auth.change('SIGNED_OUT', null);
    expect(await screen.findByRole('button', { name: tr('Войти снова') })).toBeVisible();
    await auth.change('SIGNED_IN', a.account);
    await expectGuest();
    await act(async () => finishB([late]));
    await expectGuest();
    expect(screen.queryByText(late.title)).toBeNull();
    expect(privateReads).toHaveLength(1);
    const reentryPhotoReads = photoReads.length;

    fireEvent.click(await screen.findByRole('button', { name: tr('Выбрать роль') }));
    await role('Ребенок');
    await expectChild(a, b);
    await openProfile();
    expect(await screen.findByRole('heading', { name: a.name })).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: tr('Тренировки') }));
    expect(await screen.findByText(fresh.title)).toBeVisible();
    expect(screen.queryByText(late.title)).toBeNull();
    expect(screen.queryByText(b.name, { exact: true })).toBeNull();
    expect(privateReads).toEqual([{ account: b.account, player: b.id }, { account: a.account, player: a.id }]);
    expect(photoReads.length).toBeGreaterThan(reentryPhotoReads);
    expect(new Set(photoReads.map(x => x.account + ':' + x.player))).toEqual(new Set([a.account + ':' + a.id, b.account + ':' + b.id]));
    expect(roleWrites).toEqual([{ account: a.account, r: 'guest' }, { account: a.account, r: 'guest' }, { account: a.account, r: 'child' }]);
    expect(fake.rpcCalls('set_my_role')).toEqual([{ r: 'guest' }, { r: 'guest' }, { r: 'child' }]);
    expect(fake.db.users.map(x => x.chosen_role)).toEqual(['child', 'child']);
    expect(fake.rpcCalls('redeem_child_code')).toEqual([]);
    expect(fake.rpcCalls('auth.verifyOtp')).toEqual([]);
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
    expect(fake.calls.filter(c => c.kind === 'rpc' && c.name !== 'notify_prefs_get' && /notify|broadcast|send_message|payment_add/.test(c.name))).toEqual([]);
  } finally {
    auth.restore();
  }
});
