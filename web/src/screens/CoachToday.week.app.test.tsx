import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { fake, supabase } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { saveThemePref } from '../lib/theme';
import { applyTelegramTheme } from '../ui/telegram-theme';

const coach = 'coach-week';
const day = '2026-03-11';
const club = 'week-club-a';
const group = { id: 'week-group', name: 'U10', club_id: club };
const mine = [
  { id: 'week-1', team: group.name, opponent: 'Первый свой', day, time: '17:00', venue: null },
  { id: 'week-2', team: group.name, opponent: 'Второй свой', day, time: '19:00', venue: null },
];
const other = { team: 'U12', opponent: 'Матч клуба', day, time: '18:00', venue: 'Тестовый стадион' };
const report = (items: unknown[], clubId = club) => ({ club_id: clubId, day, week_start: '2026-03-09', week_end: '2026-03-15', assigned: true, items });
const filterButton = (name: string) => screen.getByRole('button', { name });
let auth: ReturnType<typeof mockShellAuth>;

beforeEach(() => {
  fake.user = { id: coach };
  fake.db.users = [{ id: coach, is_admin: false, chosen_role: 'coach', club_id: club }];
  fake.db.clubs = [{ id: club, name: 'Synthetic club A' }, { id: 'week-club-b', name: 'Synthetic club B' }];
  fake.db.groups = [group];
  fake.db.coach_groups = [{ user_id: coach, groups: group }];
  fake.db.matches = mine.map(m => ({ ...m, club_id: club, lifecycle_status: 'published', played_on: day, starts_at: '2099-03-11T15:00:00Z' }));
  fake.rpc.coach_today_schedule = () => report([]);
  fake.rpc.coach_today_week_matches = ({ p_scope }) => report(p_scope === 'mine' ? mine : [mine[0], other, mine[1]]);
  auth = mockShellAuth();
});
afterEach(() => {
  auth.restore();
  saveThemePref('auto');
  applyTelegramTheme();
});

it('shows every personal and club match, opens the second personal row, and restores club filter and focus', async () => {
  render(<App />);
  await screen.findByRole('heading', { name: 'Ближайшие матчи недели' });
  const first = await screen.findByRole('button', { name: /Первый свой/ });
  const second = screen.getByRole('button', { name: /Второй свой/ });
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(/Матч клуба/)).toBeNull();

  fireEvent.click(filterButton('Весь клуб'));
  const summary = await screen.findByText('U12 — Матч клуба');
  expect(summary.closest('button')).toBeNull();
  expect(screen.queryByRole('button', { name: /Матч клуба/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Первый свой/ }).compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Второй свой/ }));
  await screen.findByRole('heading', { name: /Второй свой/ });
  expect(fake.rpcCalls('coach_today_week_matches').at(-1)).toEqual({ p_scope: 'mine' });
  expect(fake.rpcCalls('match_tournaments')).toEqual([{ p_match_ids: ['week-2'] }]);

  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(await screen.findByRole('button', { name: 'Весь клуб', pressed: true })).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: /Второй свой/ })).toHaveFocus());
});

it('does not show a successful empty week for an error, retries the match block alone', async () => {
  fake.rpc.coach_today_week_matches = ({ p_scope }) => p_scope === 'mine' ? report(mine) : { error: { code: 'NETWORK', message: 'offline' } };
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  fireEvent.click(filterButton('Весь клуб'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить этот раздел');
  expect(screen.queryByText('До конца недели матчей нет')).toBeNull();
  expect(fake.rpcCalls('coach_today_club_match')).toEqual([]);
  fake.rpc.coach_today_week_matches = () => report([]);
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByText('До конца недели матчей нет');
  expect(fake.rpcCalls('coach_today_schedule')).toHaveLength(2);
  expect(fake.rpcCalls('coach_today')).toEqual([]);
});

it('discards a late club response after switching back to the personal list', async () => {
  let release!: (value: ReturnType<typeof report>) => void;
  const late = new Promise<ReturnType<typeof report>>(resolve => { release = resolve; });
  fake.rpc.coach_today_week_matches = ({ p_scope }) => p_scope === 'mine' ? report(mine) : late;
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  fireEvent.click(filterButton('Весь клуб'));
  await waitFor(() => expect(fake.rpcCalls('coach_today_week_matches').at(-1)).toEqual({ p_scope: 'club' }));
  fireEvent.click(filterButton('Мои'));
  await screen.findByRole('button', { name: /Второй свой/ });
  await act(async () => release(report([other])));
  expect(screen.queryByText('U12 — Матч клуба')).toBeNull();
  expect(screen.getByRole('button', { name: /Второй свой/ })).toBeVisible();
});

it('requires a fresh personal permission when a previously listed match no longer belongs to this coach', async () => {
  let visible = true;
  fake.rpc.coach_today_week_matches = () => report(visible ? mine : [mine[0]]);
  render(<App />);
  const second = await screen.findByRole('button', { name: /Второй свой/ });
  visible = false;
  fireEvent.click(second);
  await screen.findByText('Матч больше недоступен');
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
  expect(screen.queryByRole('tab', { name: 'Состав и ответы' })).toBeNull();
});

it('keeps the existing daily schedule separate from the weekly match report', async () => {
  fake.rpc.coach_today_schedule = ({ p_block }) => report(p_block === 'day' ? [{
    day, time: '15:00', original: '15:00', location: 'Тестовый зал', name: group.name,
    gid: group.id, mine: true, cancelled: false, ambiguous: false, missing: 1, total: 1,
  }] : []);
  render(<App />);
  expect(await screen.findByRole('button', { name: /^15:00 · U10/ })).toBeVisible();
  expect(await screen.findByRole('button', { name: /Второй свой/ })).toBeVisible();
  fireEvent.click(filterButton('Весь клуб'));
  await screen.findByText('U12 — Матч клуба');
  expect(screen.getByRole('button', { name: /^15:00 · U10/ })).toBeVisible();
  expect(fake.rpcCalls('coach_today_schedule')).toEqual([{ p_block: 'pending' }, { p_block: 'day' }]);
  expect(fake.rpcCalls('coach_today')).toEqual([]);
});

it('does not continue a pending weekly own-match confirmation after verified account change', async () => {
  let release!: (value: ReturnType<typeof report>) => void;
  const late = new Promise<ReturnType<typeof report>>(resolve => { release = resolve; });
  let reads = 0;
  fake.rpc.coach_today_week_matches = () => ++reads === 1 ? report(mine) : late;
  fake.db.users.push({ id: 'parent-week', chosen_role: 'parent', is_admin: false });
  fake.db.player_guardians = [{ user_id: 'parent-week', players: { id: 'child-week', full_name: 'Ученик Б' } }];
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /Второй свой/ }));
  await waitFor(() => expect(reads).toBe(2));
  await auth.change('SIGNED_IN', 'parent-week');
  await within(await screen.findByRole('navigation', { name: 'Разделы' })).findByRole('button', { name: 'Оплата' });
  await act(async () => release(report(mine)));
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
  expect(screen.queryByText(/Первый свой|Второй свой|Матч клуба/)).toBeNull();
});

it('verifies the current club before a new match report, not a cached assignment', async () => {
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  const calls = fake.rpcCalls('coach_today_week_matches').length;
  fake.db.users[0].club_id = 'week-club-b';
  fireEvent.click(filterButton('Весь клуб'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить этот раздел');
  expect(fake.rpcCalls('coach_today_week_matches')).toHaveLength(calls);
  expect(screen.queryByText(/Первый свой|Второй свой|Матч клуба/)).toBeNull();
});

it('same team name in a different club does not authorize a foreign match detail from a stale list', async () => {
  const foreign = { ...mine[0], id: 'week-foreign', opponent: 'Чужой матч' };
  fake.db.groups.push({ id: 'foreign-group', name: group.name, club_id: 'week-club-b' });
  fake.db.matches.push({ ...foreign, club_id: 'week-club-b', lifecycle_status: 'published', played_on: day, starts_at: '2099-03-11T15:00:00Z' });
  // A wrong/stale summary must not authorize the route; the fresh mine
  // endpoint is the only source of permitted match IDs.
  fake.rpc.coach_today_week_matches = ({ p_scope }) => report(p_scope === 'mine' ? mine : [...mine, other, foreign]);
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  fireEvent.click(filterButton('Весь клуб'));
  const summary = await screen.findByText('U12 — Матч клуба');
  expect(summary.closest('button')).toBeNull();
  const from = vi.spyOn(supabase, 'from');
  const count = () => from.mock.calls.filter(([table]) => table === 'matches').length;
  const before = count();
  fireEvent.click(await screen.findByRole('button', { name: /Чужой матч/ }));
  await screen.findByText('Матч больше недоступен');
  expect(count()).toBe(before);
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
  from.mockRestore();
});

it('a held weekly response cannot return across same-role club A to B to A', async () => {
  let release!: (value: ReturnType<typeof report>) => void;
  let aReads = 0;
  const old = new Promise<ReturnType<typeof report>>(resolve => { release = resolve; });
  const bActor = 'coach-week-b';
  const bGroup = { id: 'week-group-b', name: group.name, club_id: 'week-club-b' };
  fake.db.users.push({ id: bActor, is_admin: false, chosen_role: 'coach', club_id: 'week-club-b' });
  fake.db.groups.push(bGroup);
  fake.db.coach_groups.push({ user_id: bActor, groups: bGroup });
  fake.rpc.coach_today_week_matches = () => fake.user?.id === bActor
    ? report([{ ...mine[0], id: 'b-only', opponent: 'Матч клуба Б' }], 'week-club-b')
    : ++aReads === 1 ? old : report(mine);
  render(<App />);
  await waitFor(() => expect(aReads).toBe(1));
  await auth.change('SIGNED_IN', bActor);
  await screen.findByRole('button', { name: /Матч клуба Б/ });
  await auth.change('SIGNED_IN', coach);
  await screen.findByRole('button', { name: /Первый свой/ });
  await act(async () => release(report([{ ...mine[0], opponent: 'Старый ответ А' }])));
  expect(screen.queryByText(/Старый ответ А|Матч клуба Б/)).toBeNull();
  expect(screen.getByRole('button', { name: /Первый свой/ })).toBeVisible();
});

it('even an incorrect mine report cannot open a same-name match in another explicitly selected club', async () => {
  const foreign = { ...mine[0], id: 'week-foreign', opponent: 'Ошибочный чужой матч' };
  fake.db.matches.push({ ...foreign, club_id: 'week-club-b', lifecycle_status: 'published', played_on: day, starts_at: '2099-03-11T15:00:00Z' });
  fake.rpc.coach_today_week_matches = () => report([...mine, foreign]);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /Ошибочный чужой матч/ }));
  await screen.findByText('Матч больше недоступен');
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
});


it('rejects a same-UID A to B to A report even when both separate club reads see A', async () => {
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  fake.rpc.coach_today_week_matches = () => {
    fake.db.users[0].club_id = 'week-club-b';
    const foreign = report([{ ...mine[0], id: 'foreign-attested', opponent: 'Чужой клуб Б' }], 'week-club-b');
    fake.db.users[0].club_id = club;
    return foreign;
  };
  fireEvent.click(filterButton('Весь клуб'));
  await screen.findByRole('alert');
  expect(screen.queryByText(/Чужой клуб Б|Первый свой/)).toBeNull();
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
});

it('does not render a non-attested legacy list or invoke legacy RPCs on missing API', async () => {
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  fake.rpc.coach_today_week_matches = () => ({ error: { code: 'PGRST202' } });
  fireEvent.click(filterButton('Весь клуб'));
  await screen.findByText('Список матчей недели пока недоступен');
  expect(fake.rpcCalls('coach_today_club_match')).toEqual([]);
  expect(fake.rpcCalls('coach_today').filter(a => a.p_block === 'match')).toEqual([]);
  fake.rpc.coach_today_week_matches = () => ({ day, assigned: true, items: mine });
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByText('Не удалось загрузить этот раздел');
  expect(screen.queryByText(/Первый свой|Второй свой/)).toBeNull();
});

it('rechecks personal permission after a held tournament-label read before rendering detail', async () => {
  let release!: (value: unknown[]) => void;
  fake.rpc.match_tournaments = () => new Promise<unknown[]>(resolve => { release = resolve; });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /Второй свой/ }));
  await waitFor(() => expect(fake.rpcCalls('match_tournaments')).toHaveLength(1));
  fake.rpc.coach_today_week_matches = () => report([mine[0]]);
  await act(async () => release([]));
  await screen.findByText('Матч больше недоступен');
  expect(screen.queryByRole('heading', { name: /Второй свой/ })).toBeNull();
});


it('does not dispatch a weekly request without a confirmed club, while daily blocks still load', async () => {
  fake.db.users[0].club_id = null;
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить этот раздел');
  expect(fake.rpcCalls('coach_today_week_matches')).toHaveLength(0);
  await waitFor(() => expect(fake.rpcCalls('coach_today_schedule')).toEqual([{ p_block: 'pending' }, { p_block: 'day' }]));
  expect(fake.rpcCalls('coach_today')).toEqual([]);
  expect(screen.queryByText(/Первый свой|Второй свой|Матч клуба/)).toBeNull();
});
