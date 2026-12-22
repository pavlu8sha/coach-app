import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { fake, supabase } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';

const coach = 'coach-a';
const parent = 'parent-b';
const day = '2026-03-11';
const lesson = { gid: 'a-group', mine: true, day, name: 'Учебная А', time: '15:00', original: '15:00', location: 'Стадион', missing: 2, total: 3 };
const match = { id: 'a-match', team: lesson.name, opponent: 'Соперник А', day, time: '19:00' };
const club = 'synthetic-coach-club';
const report = (items: unknown[]) => ({ club_id: club, day, assigned: true, items });
const navigation = () => screen.getByRole('navigation', { name: 'Разделы' });
const marks = () => screen.getByRole('button', { name: 'Все отметки' });

function deferred<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>(resolve => { release = resolve; });
  return { promise, release };
}

let auth: ReturnType<typeof mockShellAuth>;
let calls: string[];
beforeEach(() => {
  fake.rpc.coach_today_week_matches = args => args.p_scope === 'club' ? fake.rpc.coach_today_club_match?.({}) ?? report([]) : fake.rpc.coach_today?.({ p_block: 'match' }) ?? report([]);
  fake.user = { id: coach };
  fake.db.users = [
    { id: coach, is_admin: false, chosen_role: 'coach', club_id: club },
    { id: parent, is_admin: false, chosen_role: 'parent' },
  ];
  fake.db.groups = [{ id: lesson.gid, name: lesson.name, club_id: club }];
  fake.db.coach_groups = [{ user_id: coach, groups: fake.db.groups[0] }];
  fake.db.player_guardians = [{ user_id: parent, players: { id: 'b-child', full_name: 'Ученик Б' } }];
  fake.db.matches = [{ ...match, club_id: club, lifecycle_status: 'published', played_on: day, starts_at: '2099-03-11T15:00:00Z' }];
  calls = [];
  fake.rpc.coach_today = ({ p_block }) => {
    calls.push(fake.user?.id ?? 'signed-out');
    return report(p_block === 'match' ? [match] : [lesson]);
  };
  auth = mockShellAuth();
});
afterEach(() => auth.restore());

async function parentScreen() {
  await waitFor(() => expect(within(navigation()).getByRole('button', { name: 'Оплата' })).toBeInTheDocument());
  expect(within(navigation()).queryByRole('button', { name: 'Сегодня' })).toBeNull();
  expect(within(navigation()).queryByRole('button', { name: 'Группа' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Сегодня', level: 1 })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Все отметки' })).toBeNull();
  expect(screen.queryByText(/Соперник А|Учебная А/)).toBeNull();
  expect(calls).not.toContain(parent);
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
}

it('removes the rendered coach report and its action buttons when a parent session is verified', async () => {
  render(<App />);
  await screen.findByRole('button', { name: /Соперник А/ });
  const oldMarks = marks();
  await auth.change('SIGNED_IN', parent);
  await parentScreen();
  expect(oldMarks.isConnected).toBe(false);
});

it('discards a delayed block from the prior verified account without issuing coach reads as parent', async () => {
  const pending = deferred<ReturnType<typeof report>>();
  fake.rpc.coach_today = ({ p_block }) => {
    calls.push(fake.user?.id ?? 'signed-out');
    return p_block === 'pending' ? pending.promise : report(p_block === 'match' ? [match] : []);
  };
  render(<App />);
  await screen.findByRole('button', { name: /Соперник А/ });
  await auth.change('SIGNED_IN', parent);
  await parentScreen();
  await act(async () => pending.release(report([lesson])));
  await parentScreen();
});

it('drops the open journal and does not leave the former coach form mounted in the parent cabinet', async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Все отметки' }));
  const date = await screen.findByLabelText('Дата');
  await auth.change('SIGNED_IN', parent);
  await parentScreen();
  expect(date.isConnected).toBe(false);
  expect(screen.queryByLabelText('Дата')).toBeNull();
  expect(fake.rpcCalls('open_session')).toEqual([]);
});

it('does not continue a pending match read after changing accounts', async () => {
  const matchConfirm = deferred<ReturnType<typeof report>>();
  let matchReads = 0;
  fake.rpc.coach_today = ({ p_block }) => {
    calls.push(fake.user?.id ?? 'signed-out');
    if (p_block === 'match' && ++matchReads > 1) return matchConfirm.promise;
    return report(p_block === 'match' ? [match] : [lesson]);
  };
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /Соперник А/ }));
  await waitFor(() => expect(matchReads).toBe(2));
  await auth.change('SIGNED_IN', parent);
  await parentScreen();
  await act(async () => matchConfirm.release(report([match])));
  await parentScreen();
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
});

it('retains the same-UID report on refresh but discards old reads even if that UID signs in again', async () => {
  const old = deferred<ReturnType<typeof report>>();
  let initial = true;
  fake.rpc.coach_today = ({ p_block }) => {
    calls.push(fake.user?.id ?? 'signed-out');
    return p_block === 'pending' && initial ? old.promise
      : report(p_block === 'match' ? (initial ? [match] : [{ ...match, opponent: 'Новый матч' }]) : []);
  };
  render(<App />);
  const original = await screen.findByRole('button', { name: /Соперник А/ });
  const started = calls.length;
  await auth.change('TOKEN_REFRESHED', coach);
  await auth.change('SIGNED_IN', coach);
  expect(await screen.findByRole('button', { name: /Соперник А/ })).toBe(original);
  expect(calls).toHaveLength(started);
  await auth.change('SIGNED_OUT', null);
  expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
  initial = false;
  await auth.change('SIGNED_IN', coach);
  await screen.findByRole('button', { name: /Новый матч/ });
  expect(original.isConnected).toBe(false);
  await act(async () => old.release(report([lesson])));
  expect(screen.queryByRole('button', { name: /Соперник А|^15:00 · Учебная А/ })).toBeNull();
  expect(fake.rpcCalls('auth.verifyOtp')).toEqual([]);
});

const adminB = 'admin-b';
const playerA = { id: 'practice-player', full_name: 'Игрок тренировки', status: 'active', group_id: lesson.gid, joined_on: '2020-01-01' };
function seedTraining() {
  fake.db.users.push({ id: adminB, is_admin: true, chosen_role: 'parent' });
  fake.db.players = [playerA, { id: 'guest-other', full_name: 'Гость тренировки', status: 'active', group_id: 'other' }];
  fake.db.weekly_schedule = Array.from({ length: 7 }, (_, i) => ({
    id: 'synthetic-' + i, group_id: lesson.gid, weekday: i + 1, kind: 'Групповая', starts_at: '15:00',
  }));
  fake.rpc.group_roster_on_date = () => [playerA];
}

async function selectAttendance() {
  fireEvent.click((await screen.findAllByRole('button', { name: /15:00 · Учебная А/ }))[0]);
  const row = await screen.findByRole('group', { name: 'Посещаемость: Игрок тренировки' });
  fireEvent.click(within(row).getByRole('button', { name: 'Был' }));
  return screen.getByRole('button', { name: 'Сохранить отметки' });
}

it('keeps both normal attendance mutations for the same verified coach', async () => {
  seedTraining();
  const writers: (string | undefined)[] = [];
  fake.rpc.open_session = () => { writers.push(fake.user?.id); return 'synthetic-session'; };
  fake.rpc.mark_attendance = () => { writers.push(fake.user?.id); return null; };
  render(<App />);
  fireEvent.click(await selectAttendance());
  expect(await screen.findByText(/Отметки сохранены/)).toBeInTheDocument();
  expect(writers).toEqual([coach, coach]);
  expect(fake.rpcCalls('mark_attendance')).toEqual([{ s: 'synthetic-session', marks: [{ player_id: playerA.id, status: 'present' }] }]);
});

it('does not start the second attendance mutation after the actor changes mid-save', async () => {
  seedTraining();
  const opened = deferred<string>();
  fake.rpc.open_session = () => opened.promise;
  render(<App />);
  fireEvent.click(await selectAttendance());
  await waitFor(() => expect(fake.rpcCalls('open_session')).toHaveLength(1));
  await auth.change('SIGNED_IN', adminB);
  await screen.findByRole('button', { name: 'Еще' });
  await act(async () => opened.release('synthetic-session'));
  expect(fake.rpcCalls('mark_attendance')).toEqual([]);
  expect(screen.queryByText(/Отметки сохранены/)).toBeNull();
});

it('does not send the first mutation when the SDK session no longer belongs to the verified actor', async () => {
  seedTraining();
  render(<App />);
  const save = await selectAttendance();
  const unauthorized = vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
    data: { session: { user: { id: adminB }, access_token: 'synthetic-other-session' } }, error: null,
  });
  fireEvent.click(save);
  await waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(save).toBeEnabled());
  expect(fake.rpcCalls('open_session')).toEqual([]);
  expect(fake.rpcCalls('mark_attendance')).toEqual([]);
});

it('does not carry a pending match save into a fee synchronization after switching accounts', async () => {
  seedTraining();
  fake.db.match_invitations = [{ match_id: match.id, player_id: playerA.id, status: 'invited' }];
  // Keep the fixture on the personal nearest-match route and use its past result view.
  fake.db.matches[0].starts_at = '2026-03-11T15:00:00Z';
  const save = deferred<string>();
  fake.rpc.save_match = () => save.promise;
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /Соперник А/ }));
  await screen.findByText('Игрок тренировки');
  const played = screen.getByRole('checkbox', { name: 'Игрок тренировки' });
  fireEvent.click(played);
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить матч' }));
  await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
  await auth.change('SIGNED_IN', adminB);
  await screen.findByRole('button', { name: 'Еще' });
  await act(async () => save.release(match.id));
  expect(fake.rpcCalls('match_fees_sync_played')).toEqual([]);
});

it('stops the guest addition when the preparatory attendance request returns in another account', async () => {
  seedTraining();
  const opened = deferred<string>();
  fake.rpc.open_session = () => opened.promise;
  render(<App />);
  fireEvent.click((await screen.findAllByRole('button', { name: /15:00 · Учебная А/ }))[0]);
  fireEvent.change(await screen.findByLabelText('Добавить гостя'), { target: { value: 'Гость' } });
  await screen.findByText('Гость тренировки');
  fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
  await waitFor(() => expect(fake.rpcCalls('open_session')).toHaveLength(1));
  await auth.change('SIGNED_IN', adminB);
  await screen.findByRole('button', { name: 'Еще' });
  await act(async () => opened.release('synthetic-session'));
  expect(fake.rpcCalls('session_guest_add')).toEqual([]);
});

it('applies the same filter to sessions and match from the Today tab; an unrelated match is a summary only', async () => {
  const other = {...lesson, name:'U12', gid:null, mine:false, missing:null, total:null};
  fake.rpc.coach_today = ({p_block}) => report(p_block==='match' ? [match] : p_block==='day' ? [lesson, other] : []);
  fake.rpc.coach_today_club_match = () => report([{team:'U12',opponent:'Соперник клуба',day,time:'16:00',venue:'Парк'}]);
  render(<App />);
  await screen.findByRole('button',{name:/Соперник А/});
  expect(screen.queryByText(/U12/)).toBeNull();
  fireEvent.click(screen.getByRole('tab',{name:'Весь клуб'}));
  expect((await screen.findByText('U12 — Соперник клуба')).closest('button')).toBeNull();
  expect(screen.getByText('15:00 · U12').closest('button')).toBeNull();
  expect(screen.queryByText(/Соперник А/)).toBeNull();
  fireEvent.click(screen.getByRole('tab',{name:'Мои'}));
  await screen.findByRole('button',{name:/Соперник А/});
  expect(screen.queryByText(/U12/)).toBeNull();
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
});

it('never renders a delayed club summary into the incoming parent account', async () => {
  const old = deferred<ReturnType<typeof report>>();
  fake.rpc.coach_today_club_match = () => old.promise;
  render(<App />);
  await screen.findByRole('button',{name:/Соперник А/});
  fireEvent.click(screen.getByRole('tab',{name:'Весь клуб'}));
  await waitFor(() => expect(fake.rpcCalls('coach_today_week_matches').filter(a => a.p_scope === 'club')).toHaveLength(1));
  await auth.change('SIGNED_IN', parent);
  await parentScreen();
  await act(async () => old.release(report([{team:'U12',opponent:'Поздний матч клуба',day,time:'17:00'}])));
  expect(screen.queryByText(/Поздний матч клуба/)).toBeNull();
  await parentScreen();
});
