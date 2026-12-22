import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import App from '../App';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { saveThemePref } from '../lib/theme';
import { applyTelegramTheme } from '../ui/telegram-theme';

const coach = 'coach-week';
const day = '2026-03-11';
const group = { id: 'week-group', name: 'U10' };
const mine = [
  { id: 'week-1', team: group.name, opponent: 'Первый свой', day, time: '17:00', venue: null },
  { id: 'week-2', team: group.name, opponent: 'Второй свой', day, time: '19:00', venue: null },
];
const other = { team: 'U12', opponent: 'Матч клуба', day, time: '18:00', venue: 'Тестовый стадион' };
const report = (items: unknown[]) => ({ day, week_start: '2026-03-09', week_end: '2026-03-15', assigned: true, items });
const tab = (name: string) => screen.getByRole('tab', { name });
let auth: ReturnType<typeof mockShellAuth>;

beforeEach(() => {
  fake.user = { id: coach };
  fake.db.users = [{ id: coach, is_admin: false, chosen_role: 'coach' }];
  fake.db.groups = [group];
  fake.db.coach_groups = [{ user_id: coach, groups: group }];
  fake.db.matches = mine.map(m => ({ ...m, lifecycle_status: 'published', played_on: day, starts_at: '2099-03-11T15:00:00Z' }));
  fake.rpc.coach_today = () => report([]);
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

  fireEvent.click(tab('Весь клуб'));
  const summary = await screen.findByText('U12 — Матч клуба');
  expect(summary.closest('button')).toBeNull();
  expect(screen.queryByRole('button', { name: /Матч клуба/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Первый свой/ }).compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Второй свой/ }));
  await screen.findByRole('heading', { name: /Второй свой/ });
  expect(fake.rpcCalls('coach_today_week_matches').at(-1)).toEqual({ p_scope: 'mine' });
  expect(fake.rpcCalls('match_tournaments')).toEqual([{ p_match_ids: ['week-2'] }]);

  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(await screen.findByRole('tab', { name: 'Весь клуб', selected: true })).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: /Второй свой/ })).toHaveFocus());
});

it('does not show a successful empty week for an error, retries the match block alone', async () => {
  fake.rpc.coach_today_week_matches = ({ p_scope }) => p_scope === 'mine' ? report(mine) : { error: { code: 'NETWORK', message: 'offline' } };
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  fireEvent.click(tab('Весь клуб'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить этот раздел');
  expect(screen.queryByText('До конца недели матчей нет')).toBeNull();
  expect(fake.rpcCalls('coach_today_club_match')).toEqual([]);
  fake.rpc.coach_today_week_matches = () => report([]);
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByText('До конца недели матчей нет');
  expect(fake.rpcCalls('coach_today')).toHaveLength(2);
});

it('discards a late club response after switching back to the personal list', async () => {
  let release!: (value: ReturnType<typeof report>) => void;
  const late = new Promise<ReturnType<typeof report>>(resolve => { release = resolve; });
  fake.rpc.coach_today_week_matches = ({ p_scope }) => p_scope === 'mine' ? report(mine) : late;
  render(<App />);
  await screen.findByRole('button', { name: /Первый свой/ });
  fireEvent.click(tab('Весь клуб'));
  await waitFor(() => expect(fake.rpcCalls('coach_today_week_matches').at(-1)).toEqual({ p_scope: 'club' }));
  fireEvent.click(tab('Мои'));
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
  fake.rpc.coach_today = ({ p_block }) => report(p_block === 'day' ? [{
    day, time: '15:00', original: '15:00', location: 'Тестовый зал', name: group.name,
    gid: group.id, mine: true, cancelled: false, ambiguous: false, missing: 1, total: 1,
  }] : []);
  render(<App />);
  expect(await screen.findByRole('button', { name: /^15:00 · U10/ })).toBeVisible();
  expect(await screen.findByRole('button', { name: /Второй свой/ })).toBeVisible();
  fireEvent.click(tab('Весь клуб'));
  await screen.findByText('U12 — Матч клуба');
  expect(screen.getByRole('button', { name: /^15:00 · U10/ })).toBeVisible();
  expect(fake.rpcCalls('coach_today')).toEqual([{ p_block: 'pending' }, { p_block: 'day' }]);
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
  await screen.findByRole('button', { name: 'Оплата' });
  await act(async () => release(report(mine)));
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
  expect(screen.queryByText(/Первый свой|Второй свой|Матч клуба/)).toBeNull();
});
