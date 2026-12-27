import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import CoachToday from './CoachToday';

// Условия: docs/acceptance/coach-cabinet-finish-911.md, К5–К14. Клубы и матчи вымышленные.
const groups = [{ id: 'a', name: 'U10' }];
const day = '2026-03-04';
const report = (items: unknown[], club = 'club-a') => ({ club_id: club, time_zone: 'Asia/Tbilisi', week_start: '2026-03-02', week_end: '2026-03-08', day, assigned: true, items });
const renderScoped = (props: React.ComponentProps<typeof CoachToday>) => render(<CoachToday {...props} actorId={fake.user?.id} actorSignal={new AbortController().signal} />);
const first = { id: 'm1', team: 'U10', opponent: 'Первый', day, time: '18:00', venue: null };
const second = { id: 'm2', team: 'U10', opponent: 'Второй', day, time: '19:00', venue: 'Парк' };
const foreign = { team: 'U12', opponent: 'Чужая группа', day, time: '18:00', venue: null };
const changed = { error: { code: 'KS432', message: 'club changed' } };

it('К23, К12: только матчи сегодняшнего дня, время в заголовке; у чужой группы нет перехода', async () => {
  const later = { id: 'm3', team: 'U10', opponent: 'Воскресный', day: '2026-03-08', time: '11:00', venue: null };
  fake.rpc.coach_today_club = ({ p_block }) => report(p_block === 'matches' ? [first, second, later] : p_block === 'club-matches' ? [first, foreign, second, later] : []);
  renderScoped({ groups, clubId: 'club-a' });
  await screen.findByRole('button', { name: /Первый/ });
  expect(screen.getByRole('button', { name: /Второй/ })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Матчи сегодня' })).toBeInTheDocument();
  expect(screen.getByText('18:00 · U10 — Первый')).toBeInTheDocument();
  expect(screen.queryByText(/Воскресный/)).toBeNull();
  expect(screen.queryByText(/Чужая группа/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  expect((await screen.findByText(/Чужая группа/)).closest('button')).toBeNull();
  expect(screen.queryByText(/Воскресный/)).toBeNull();
  const text = document.body.textContent!;
  expect(text.indexOf('Первый')).toBeLessThan(text.indexOf('Чужая группа'));
  expect(text.indexOf('Чужая группа')).toBeLessThan(text.indexOf('Второй'));
  expect(fake.rpcCalls('coach_today_club').every(a => a.p_club === 'club-a')).toBe(true);
  expect(fake.rpcCalls('coach_today')).toHaveLength(0);
});

it('К13: второй матч открывается, «Назад» возвращает к фильтру и строке', async () => {
  fake.rpc.coach_today_club = ({ p_block }) => report(p_block === 'matches' || p_block === 'club-matches' ? [first, second] : []);
  fake.db.matches = [{ id: 'm2', club_id: 'club-a', team: 'U10', opponent: 'Второй', lifecycle_status: 'published', played_on: '2099-03-08', starts_at: '2099-03-08T07:00:00Z' }];
  renderScoped({ groups, clubId: 'club-a' });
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

it('К24: день без матчей и ошибка выглядят по-разному', async () => {
  let fail = true;
  fake.rpc.coach_today_club = ({ p_block }) => p_block === 'matches' && fail ? { error: { message: 'offline' } } : report([]);
  renderScoped({ groups, clubId: 'club-a' });
  await screen.findByRole('alert');
  expect(screen.queryByText('Предстоящих матчей сегодня нет')).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByText('Предстоящих матчей сегодня нет');
});

it('К9: actual scoped screen requires 0432 and never falls back to an unattested legacy report', async () => {
  fake.rpc.coach_today_club = () => ({ error: { code: 'PGRST202', message: 'missing' } });
  fake.rpc.coach_today = ({ p_block }) => report(p_block === 'match' ? [first] : []);
  renderScoped({ groups, clubId: 'club-a' });
  await screen.findByText('Список матчей недели пока недоступен');
  expect(screen.queryByRole('button', { name: /Первый/ })).toBeNull();
  expect(fake.rpcCalls('coach_today')).toHaveLength(0);
  expect(fake.rpcCalls('coach_today_schedule')).toHaveLength(0);
});

it('К7: открытый журнал сверяет клуб при открытии и при возврате в приложение', async () => {
  const onClubChanged = vi.fn();
  let moved = false;
  fake.rpc.coach_today_club = () => moved ? changed : report([]);
  renderScoped({ groups, clubId: 'club-a', onClubChanged });
  await screen.findByText('Предстоящих матчей сегодня нет');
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
  renderScoped({ groups, clubId: 'club-a', onClubChanged });
  await screen.findByText('Предстоящих матчей сегодня нет');
  fireEvent.click(screen.getByRole('button', { name: 'Все отметки' }));
  await waitFor(() => expect(fake.rpcCalls('coach_today_club')).toContainEqual({ p_club: 'club-a', p_block: 'context' }));
  await act(async () => {});
  expect(onClubChanged).not.toHaveBeenCalled();
});

let auth: ReturnType<typeof mockShellAuth>;
beforeEach(() => { fake.db.users = [{ id: fake.user?.id, club_id: 'club-a', chosen_role: 'coach', is_admin: false }]; auth = mockShellAuth(); });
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
    return report(p_block === 'matches' ? [{ ...first, opponent: club === 'club-a' ? 'Соперник А' : 'Соперник Б' }] : [], club);
  };
  render(<App />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Сегодня' }));
  await screen.findByRole('button', { name: /Соперник А/ });
  club = 'club-b';
  hold = true;
  fake.db.users = [{ id: 'coach', is_admin: false, chosen_role: 'coach', club_id: 'club-b' }];
  fake.db.groups = [{ id: 'b', name: 'Группа клуба Б' }];
  fake.db.coach_groups = [{ user_id: 'coach', groups: fake.db.groups[0] }];
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Сегодня' })).toHaveAttribute('aria-selected', 'false')); // открылось заново, на списке
  fireEvent.click(screen.getByRole('tab', { name: 'Сегодня' }));
  await screen.findByRole('button', { name: /Соперник Б/ });
  expect(screen.queryByText(/Соперник А/)).toBeNull();
  await act(async () => release(report([{ gid: 'a', mine: true, day, name: 'Группа клуба А', time: '10:00', original: '10:00', location: null, missing: 1, total: 1 }])));
  expect(screen.queryByText(/Группа клуба А/)).toBeNull();
  expect(within(screen.getByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Отметки' })).toBeInTheDocument();
});

it('rejects a report lacking the same-snapshot club metadata', async () => {
  fake.rpc.coach_today_club = ({ p_block }) => p_block === 'matches' ? { day, assigned: true, items: [first] } : report([]);
  renderScoped({ groups, clubId: 'club-a' });
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: /Первый/ })).toBeNull();
});

it('does not mount journal controls while the current club confirmation is pending', async () => {
  let release!: (v: unknown) => void;
  fake.rpc.coach_today_club = ({ p_block }) => p_block === 'context' ? new Promise(r => { release = r; }) : report([]);
  renderScoped({ groups, clubId: 'club-a' });
  await screen.findByText('Предстоящих матчей сегодня нет');
  fireEvent.click(screen.getByRole('button', { name: 'Все отметки' }));
  await waitFor(() => expect(release).toBeDefined());
  expect(screen.queryByLabelText('Дата')).toBeNull();
  await act(async () => release({ error: { message: 'offline' } }));
  expect(await screen.findByText('Не удалось загрузить этот раздел')).toBeVisible();
  expect(screen.queryByLabelText('Дата')).toBeNull();
});

it('does not open match detail after personal permission has changed during the detail load', async () => {
  let reads = 0;
  fake.rpc.coach_today_club = ({ p_block }) => report(p_block === 'matches' ? (++reads <= 2 ? [first] : []) : []);
  fake.db.matches = [{ id: first.id, club_id: 'club-a', team: first.team, opponent: first.opponent, lifecycle_status: 'published', played_on: day, starts_at: '2099-03-04T15:00:00Z' }];
  renderScoped({ groups, clubId: 'club-a' });
  fireEvent.click(await screen.findByRole('button', { name: /Первый/ }));
  expect(await screen.findByText('Матч больше недоступен')).toBeVisible();
  expect(screen.queryByRole('tab', { name: 'Состав и ответы' })).toBeNull();
});

it('requires a fresh exact journal row before entering the journal', async () => {
  const slot = { gid: 'a', mine: true, day, name: 'U10', time: '14:00', original: '14:00', location: null, missing: 1, total: 2 };
  let dayReads = 0;
  fake.rpc.coach_today_club = ({ p_block }) => report(p_block === 'day' && ++dayReads === 1 ? [slot] : []);
  renderScoped({ groups, clubId: 'club-a' });
  fireEvent.click(await screen.findByRole('button', { name: /14:00 · U10/ }));
  expect(await screen.findByText('Занятие изменилось или больше недоступно')).toBeVisible();
  expect(screen.queryByLabelText('Дата')).toBeNull();
  expect(fake.rpcCalls('open_session')).toHaveLength(0);
});

it('К7: повторная сверка идет тихо: открытый журнал не прячется ни на время проверки, ни при сбое сети', async () => {
  let answer: () => unknown = () => report([]);
  fake.rpc.coach_today_club = () => answer();
  renderScoped({ groups, clubId: 'club-a' });
  await screen.findByText('Предстоящих матчей сегодня нет');
  fireEvent.click(screen.getByRole('button', { name: 'Все отметки' }));
  expect(await screen.findByLabelText('Дата')).toBeVisible();
  let release!: (v: unknown) => void;
  answer = () => new Promise(r => { release = r; });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => expect(release).toBeDefined());
  expect(screen.getByLabelText('Дата')).toBeVisible();
  await act(async () => release({ error: { message: 'offline' } }));
  expect(screen.getByLabelText('Дата')).toBeVisible();
  expect(screen.queryByText('Не удалось загрузить этот раздел')).toBeNull();
});
