import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import CoachToday from './CoachToday';

// Условия: docs/acceptance/coach-cabinet-finish-911.md, К5–К14. Клубы и матчи вымышленные.
const groups = [{ id: 'a', name: 'U10' }];
const day = '2026-03-04';
const report = (items: unknown[]) => ({ day, assigned: true, items });
const first = { id: 'm1', team: 'U10', opponent: 'Первый', day, time: '18:00', venue: null };
const second = { id: 'm2', team: 'U10', opponent: 'Второй', day: '2026-03-08', time: '11:00', venue: 'Парк' };
const foreign = { team: 'U12', opponent: 'Чужая группа', day, time: '18:00', venue: null };
const changed = { error: { code: 'KS432', message: 'club changed' } };

it('К10–К12: показывает все матчи недели; у чужой группы нет перехода', async () => {
  fake.rpc.coach_today_club = ({ p_block }) => report(p_block === 'matches' ? [first, second] : p_block === 'club-matches' ? [first, foreign, second] : []);
  render(<CoachToday groups={groups} clubId="club-a" />);
  await screen.findByRole('button', { name: /Первый/ });
  expect(screen.getByRole('button', { name: /Второй/ })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Матчи до конца недели' })).toBeInTheDocument();
  expect(screen.queryByText(/Чужая группа/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  expect((await screen.findByText(/Чужая группа/)).closest('button')).toBeNull();
  const text = document.body.textContent!;
  expect(text.indexOf('Первый')).toBeLessThan(text.indexOf('Чужая группа'));
  expect(text.indexOf('Чужая группа')).toBeLessThan(text.indexOf('Второй'));
  expect(fake.rpcCalls('coach_today_club').every(a => a.p_club === 'club-a')).toBe(true);
  expect(fake.rpcCalls('coach_today')).toHaveLength(0);
});

it('К13: второй матч открывается, «Назад» возвращает к фильтру и строке', async () => {
  fake.rpc.coach_today_club = ({ p_block }) => report(p_block === 'matches' || p_block === 'club-matches' ? [first, second] : []);
  fake.db.matches = [{ id: 'm2', team: 'U10', opponent: 'Второй', lifecycle_status: 'published', played_on: '2099-03-08', starts_at: '2099-03-08T07:00:00Z' }];
  render(<CoachToday groups={groups} clubId="club-a" />);
  await screen.findByRole('button', { name: /Второй/ });
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  const origin = await screen.findByRole('button', { name: /Второй/ });
  origin.focus();
  fireEvent.click(origin);
  await screen.findByRole('heading', { name: /Второй/ });
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  await waitFor(() => expect(screen.getByRole('button', { name: /Второй/ })).toHaveFocus());
  expect(screen.getByRole('button', { name: 'Весь клуб' })).toHaveAttribute('aria-pressed', 'true');
});

it('К14: пустая неделя и ошибка выглядят по-разному', async () => {
  let fail = true;
  fake.rpc.coach_today_club = ({ p_block }) => p_block === 'matches' && fail ? { error: { message: 'offline' } } : report([]);
  render(<CoachToday groups={groups} clubId="club-a" />);
  await screen.findByRole('alert');
  expect(screen.queryByText('До конца недели матчей нет')).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByText('До конца недели матчей нет');
});

it('К9: без 0432 работает прежний один ближайший матч', async () => {
  fake.rpc.coach_today = ({ p_block }) => report(p_block === 'match' ? [first] : []);
  render(<CoachToday groups={groups} clubId="club-a" />);
  await screen.findByRole('button', { name: /Первый/ });
  expect(screen.getByRole('heading', { name: 'Ближайший матч' })).toBeInTheDocument();
});

it('К7: открытый журнал сверяет клуб при открытии и при возврате в приложение', async () => {
  const onClubChanged = vi.fn();
  let moved = false;
  fake.rpc.coach_today_club = () => moved ? changed : report([]);
  render(<CoachToday groups={groups} clubId="club-a" onClubChanged={onClubChanged} />);
  await screen.findByText('До конца недели матчей нет');
  fireEvent.click(screen.getByRole('button', { name: 'Все отметки' }));
  await waitFor(() => expect(fake.rpcCalls('coach_today_club')).toContainEqual({ p_club: 'club-a', p_block: 'context' }));
  expect(onClubChanged).not.toHaveBeenCalled();
  moved = true;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => expect(onClubChanged).toHaveBeenCalled());
});

it('К7: сбой сети при сверке не считается сменой клуба', async () => {
  const onClubChanged = vi.fn();
  fake.rpc.coach_today_club = ({ p_block }) => p_block === 'context' ? { error: { message: 'offline' } } : report([]);
  render(<CoachToday groups={groups} clubId="club-a" onClubChanged={onClubChanged} />);
  await screen.findByText('До конца недели матчей нет');
  fireEvent.click(screen.getByRole('button', { name: 'Все отметки' }));
  await waitFor(() => expect(fake.rpcCalls('coach_today_club')).toContainEqual({ p_club: 'club-a', p_block: 'context' }));
  await act(async () => {});
  expect(onClubChanged).not.toHaveBeenCalled();
});

let auth: ReturnType<typeof mockShellAuth>;
beforeEach(() => { auth = mockShellAuth(); });
afterEach(() => auth.restore());

it('К6, К8: после смены клуба приложение открывается заново, данных прежнего клуба нет', async () => {
  fake.user = { id: 'coach' };
  fake.db.users = [{ id: 'coach', is_admin: false, chosen_role: 'coach', club_id: 'club-a' }];
  fake.db.groups = [{ id: 'a', name: 'Группа клуба А' }];
  fake.db.coach_groups = [{ user_id: 'coach', groups: fake.db.groups[0] }];
  let release!: (v: unknown) => void;
  const late = new Promise(r => { release = r; });
  let club = 'club-a';
  let hold = false;
  fake.rpc.coach_today_club = ({ p_club, p_block }) => {
    if (hold && p_club === 'club-a' && p_block === 'pending') return late;
    if (p_club !== club) return changed;
    return report(p_block === 'matches' ? [{ ...first, opponent: club === 'club-a' ? 'Соперник А' : 'Соперник Б' }] : []);
  };
  render(<App />);
  await screen.findByRole('button', { name: /Соперник А/ });
  club = 'club-b';
  hold = true;
  fake.db.users = [{ id: 'coach', is_admin: false, chosen_role: 'coach', club_id: 'club-b' }];
  fake.db.groups = [{ id: 'b', name: 'Группа клуба Б' }];
  fake.db.coach_groups = [{ user_id: 'coach', groups: fake.db.groups[0] }];
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await screen.findByRole('button', { name: /Соперник Б/ });
  expect(screen.queryByText(/Соперник А/)).toBeNull();
  await act(async () => release(report([{ gid: 'a', mine: true, day, name: 'Группа клуба А', time: '10:00', original: '10:00', location: null, missing: 1, total: 1 }])));
  expect(screen.queryByText(/Группа клуба А/)).toBeNull();
  expect(within(screen.getByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Сегодня' })).toBeInTheDocument();
});
