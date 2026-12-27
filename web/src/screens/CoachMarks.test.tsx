import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { dirtyGuard } from '../nav';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';

// Условия: docs/acceptance/coach-cabinet-finish-911.md, К18–К22. Данные вымышленные.
const day = '2026-03-11';
const lesson = { gid: 'a-group', mine: true, day, name: 'Учебная А', time: '15:00', original: '15:00', location: null, missing: 2, total: 3 };
const report = (items: unknown[]) => ({ club_id: 'club-a', time_zone: 'Asia/Tbilisi', week_start: '2026-03-09', week_end: '2026-03-15', day, assigned: true, items });
const nav = () => screen.getByRole('navigation', { name: 'Разделы' });

let auth: ReturnType<typeof mockShellAuth>;
beforeEach(() => {
  fake.user = { id: 'coach-a' };
  fake.db.users = [{ id: 'coach-a', club_id: 'club-a', is_admin: false, chosen_role: 'coach' }];
  fake.db.groups = [{ id: lesson.gid, name: lesson.name }];
  fake.db.coach_groups = [{ user_id: 'coach-a', groups: fake.db.groups[0] }];
  fake.rpc.coach_today_club = ({ p_block }) => report(p_block === 'day' ? [lesson] : []);
  auth = mockShellAuth();
});
afterEach(() => { auth.restore(); vi.useRealTimers(); });

it.each([
  ['Asia/Tbilisi', '2026-12-23T19:59:00Z', '2026-12-23'],
  ['Asia/Tbilisi', '2026-12-23T20:01:00Z', '2026-12-24'],
  ['America/New_York', '2026-12-24T00:01:00Z', '2026-12-23'],
])('К18, К20: вкладка «Отметки» сразу показывает дату клуба %s (%s)', async (zone, instant, expected) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
  fake.rpc.club_currency = () => ({ currency: 'GEL', can_change: false, time_zone: zone, can_change_zone: false });
  fake.rpc.coach_today_club = () => new Promise(() => {});
  render(<App />);
  expect(await screen.findByLabelText('Дата')).toHaveValue(expected);
  expect(screen.getByRole('heading', { name: 'Отметки', level: 1 })).toBeVisible();
  expect(within(nav()).getByRole('button', { name: 'Отметки' })).toHaveAttribute('aria-current', 'page');
  expect(within(nav()).queryByRole('button', { name: 'Сегодня' })).toBeNull();
});

it('К19, К21: «Сегодня» рядом; занятие из него не меняет дату, выбранную в «Отметках»', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-23T20:01:00Z'));
  render(<App />);
  const date = await screen.findByLabelText('Дата');
  expect(date).toHaveValue('2026-12-24');
  fireEvent.change(date, { target: { value: '2026-12-19' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Сегодня' }));
  fireEvent.click(await screen.findByRole('button', { name: /15:00 · Учебная А/ }));
  expect(await screen.findByLabelText('Дата')).toHaveValue(day);
  expect(screen.queryByRole('tab', { name: 'Сегодня' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  await screen.findByRole('heading', { name: 'Сегодня', level: 1 });
  fireEvent.click(screen.getByRole('tab', { name: 'Отметки' }));
  expect(await screen.findByLabelText('Дата')).toHaveValue('2026-12-19');
});

it('К20: смена клуба на списке открывает приложение заново', async () => {
  let club = 'club-a';
  fake.rpc.coach_today_club = ({ p_club }) => p_club === club ? { ...report([]), club_id: club } : { error: { code: 'KS432', message: 'club changed' } };
  render(<App />);
  await screen.findByLabelText('Дата');
  club = 'club-b';
  fake.db.users = [{ ...fake.db.users[0], club_id: club }];
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => expect(fake.rpcCalls('coach_today_club')).toContainEqual({ p_club: 'club-b', p_block: 'context' }));
  expect(await screen.findByLabelText('Дата')).toBeVisible();
});

it('К22: у администратора «Отметки» без переключателя', async () => {
  fake.db.users = [{ id: 'coach-a', club_id: 'club-a', is_admin: true, chosen_role: 'coach' }];
  render(<App />);
  await screen.findByLabelText('Дата');
  expect(screen.queryByRole('tab', { name: 'Сегодня' })).toBeNull();
  expect(fake.rpcCalls('coach_today_club')).toHaveLength(0);
});

it('К21: несохраненные отметки при переключении сначала спрашивают', async () => {
  render(<App />);
  await screen.findByLabelText('Дата');
  const token = Symbol('правка');
  act(() => dirtyGuard.set(token, true));
  try {
    fireEvent.click(screen.getByRole('tab', { name: 'Сегодня' }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Отметки' })).toHaveAttribute('aria-selected', 'true');
  } finally { act(() => dirtyGuard.set(token, false)); }
});
