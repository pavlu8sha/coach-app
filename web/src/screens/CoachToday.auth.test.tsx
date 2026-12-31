import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { fake, supabase } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { backStack } from '../nav';

const coach = 'coach-a';
const club = 'club-a';
const parent = 'parent-b';
const day = '2026-03-11';
const lesson = { gid: 'a-group', mine: true, day, name: 'Учебная А', time: '15:00', original: '15:00', location: 'Стадион', missing: 2, total: 3 };
const match = { id: 'a-match', team: lesson.name, opponent: 'Соперник А', day, time: '19:00' };
const report = (items: unknown[]) => ({ day, assigned: true, items });
const attested = (r: ReturnType<typeof report>, block: string) => ({ ...r, club_id: club, time_zone: 'Asia/Tbilisi', week_start: '2026-03-09', week_end: '2026-03-15', items: block === 'matches' || block === 'club-matches' ? r.items.map(m => ({ opponent: null, venue: null, ...m as object })) : r.items });
const navigation = () => screen.getByRole('navigation', { name: 'Разделы' });
const marks = () => screen.getByRole('button', { name: 'Все отметки' });
// Вкладка тренера открывает список «Отметки» (К18); «Сегодня» — вторая вкладка сверху.
const openToday = async () => fireEvent.click(await screen.findByRole('tab', { name: 'Сегодня' }));

function deferred<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>(resolve => { release = resolve; });
  return { promise, release };
}

let auth: ReturnType<typeof mockShellAuth>;
let calls: string[];
beforeEach(() => {
  fake.user = { id: coach };
  fake.db.users = [
    { id: coach, club_id: club, is_admin: false, chosen_role: 'coach' },
    { id: parent, club_id: 'club-b', is_admin: false, chosen_role: 'parent' },
  ];
  fake.db.groups = [{ id: lesson.gid, name: lesson.name }];
  fake.db.coach_groups = [{ user_id: coach, groups: fake.db.groups[0] }];
  fake.db.player_guardians = [{ user_id: parent, players: { id: 'b-child', full_name: 'Ученик Б' } }];
  fake.db.matches = [{ ...match, club_id: club, lifecycle_status: 'published', played_on: day, starts_at: '2099-03-11T15:00:00Z' }];
  calls = [];
  fake.rpc.coach_today = ({ p_block }) => {
    calls.push(fake.user?.id ?? 'signed-out');
    return report(p_block === 'match' ? [match] : [lesson]);
  };
  // Test fixtures retain their block-specific data and deferred responses, but actual App calls only 0432.
  fake.rpc.coach_today_club = async ({ p_club, p_block }) => {
    if (p_club !== club) return { error: { code: 'KS432', message: 'club changed' } };
    if (p_block === 'context') return attested(report([]), p_block);
    let result;
    if (p_block === 'club-matches') result = await (fake.rpc.coach_today_club_match?.({}) ?? report([]));
    else if (p_block === 'matches') result = await fake.rpc.coach_today({ p_block: 'match' });
    else result = await (fake.rpc.coach_today_schedule?.({ p_block }) ?? fake.rpc.coach_today({ p_block }));
    return result?.error ? result : attested(result, p_block);
  };
  auth = mockShellAuth();
});
afterEach(() => auth.restore());

async function parentScreen() {
  await waitFor(() => expect(within(navigation()).getByRole('button', { name: 'Оплата' })).toBeInTheDocument());
  expect(within(navigation()).queryByRole('button', { name: 'Отметки' })).toBeNull();
  expect(within(navigation()).queryByRole('button', { name: 'Группа' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Сегодня', level: 1 })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Все отметки' })).toBeNull();
  expect(screen.queryByText(/Соперник А|Учебная А/)).toBeNull();
  expect(calls).not.toContain(parent);
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
}

it('removes the rendered coach report and its action buttons when a parent session is verified', async () => {
  render(<App />);
  await openToday();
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
  await openToday();
  await screen.findByRole('button', { name: /Соперник А/ });
  await auth.change('SIGNED_IN', parent);
  await parentScreen();
  await act(async () => pending.release(report([lesson])));
  await parentScreen();
});

it('drops the open journal and does not leave the former coach form mounted in the parent cabinet', async () => {
  render(<App />);
  await openToday();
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
  await openToday();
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
  await openToday();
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
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Сегодня' })).toHaveAttribute('aria-selected', 'false')); // новый вход открывает список
  await openToday();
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
  await openToday();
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
  await openToday();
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
  await openToday();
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
  await openToday();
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
  await openToday();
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
  await openToday();
  await screen.findByRole('button',{name:/Соперник А/});
  expect(screen.queryByText(/U12/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  expect((await screen.findByText('16:00 · U12 — Соперник клуба')).closest('button')).toBeNull();
  expect(screen.getByText('15:00 · U12').closest('button')).toBeNull();
  expect(screen.queryByText(/Соперник А/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Мои' }));
  await screen.findByRole('button',{name:/Соперник А/});
  expect(screen.queryByText(/U12/)).toBeNull();
  expect(fake.rpcCalls('match_tournaments')).toEqual([]);
});

it('never renders a delayed club summary into the incoming parent account', async () => {
  const old = deferred<ReturnType<typeof report>>();
  fake.rpc.coach_today_club_match = () => old.promise;
  render(<App />);
  await openToday();
  await screen.findByRole('button',{name:/Соперник А/});
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  await waitFor(() => expect(fake.rpcCalls('coach_today_club').filter(a => a.p_block === 'club-matches')).toHaveLength(1));
  await auth.change('SIGNED_IN', parent);
  await parentScreen();
  await act(async () => old.release(report([{team:'U12',opponent:'Поздний матч клуба',day,time:'17:00'}])));
  expect(screen.queryByText(/Поздний матч клуба/)).toBeNull();
  await parentScreen();
});

const movedFrom = '2026-03-08';
const moved = { ...lesson, time: '10:30', original: '10:30', slot_kind: 'moved', from_day: movedFrom, source_key: 'ATT|' + day + '|moved|1030|' + movedFrom };
const extra = { ...lesson, time: '11:30', original: '11:30', slot_kind: 'unscheduled', source_key: 'ATT|' + day + '|unscheduled|1130' };
const moveSource = { ...lesson, time: '09:00', original: '09:00', gid: null, missing: null, total: null, slot_kind: 'moved-source', to_day: '2026-03-13', to_time: '09:30' };
function seedSpecialToday() {
  seedTraining();
  fake.db.sessions = [
    { id: 'regular-for-same-date', group_id: lesson.gid, source_key: 'ATT|' + day },
    { id: 'moved-for-same-date', group_id: lesson.gid, source_key: moved.source_key },
    { id: 'extra-for-same-date', group_id: lesson.gid, source_key: extra.source_key },
  ];
  fake.db.attendance = [{ session_id: 'extra-for-same-date', player_id: playerA.id, status: 'absent' }];
  fake.rpc.coach_today_schedule = ({p_block}) => report(p_block === 'day' ? [
    moveSource, moved, extra, { ...extra, name: 'Соседняя группа', mine: false, gid: null, source_key: undefined, missing: null, total: null },
  ] : [moved]);
  fake.rpc.coach_today_club_match = () => report([{team:'U12',opponent:'Соперник клуба',day,time:'16:00',venue:'Парк'}]);
  fake.rpc.mark_attendance = () => null;
}

it.each([
  ['10:30','moved-for-same-date',false],
  ['11:30','extra-for-same-date',true],
])('opens existing %s journal, not the same-day regular slot, and saves only to %s', async (time, sid, preexisting) => {
  seedSpecialToday();
  render(<App />);
  await openToday();
  const title = new RegExp('^' + time + ' · Учебная А');
  fireEvent.click((await screen.findAllByRole('button', { name: title }))[0]);
  expect(await screen.findByRole('heading', { name: time === '10:30' ? /Перенос вместо/ : 'Внеплановая тренировка'})).toBeVisible();
  const roster = await screen.findByRole('group', {name:'Посещаемость: Игрок тренировки'});
  expect(within(roster).getByRole('button', { name: 'Не был' })).toHaveAttribute('aria-pressed', String(preexisting));
  fireEvent.click(within(roster).getByRole('button', { name: 'Был' }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить отметки' }));
  expect(await screen.findByText(/Отметки сохранены/)).toBeVisible();
  expect(fake.rpcCalls('open_session')).toEqual([]);
  expect(fake.rpcCalls('session_special_open')).toEqual([]);
  expect(fake.rpcCalls('mark_attendance')).toEqual([{ s: sid, marks: [{ player_id: playerA.id, status: 'present' }] }]);
  fireEvent.click(await screen.findByRole('button', { name: 'Назад' }));
  expect((await screen.findAllByRole('button', { name: title }))[0]).toBeVisible();
});

it('shows a moved source without controls and keeps the club special and match as summaries', async () => {
  seedSpecialToday();
  render(<App />);
  await openToday();
  expect((await screen.findAllByText(/Перенесено на.*09:30/))[0]).toBeVisible();
  expect(screen.queryByRole('button', { name: /09:00 · Учебная А/ })).toBeNull();
  expect(screen.queryByText('Соседняя группа')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  expect(await screen.findByText('11:30 · Соседняя группа')).toBeVisible();
  expect(await screen.findByText(/Соперник клуба/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Соперник клуба|Соседняя группа/ })).toBeNull();
  expect(fake.rpcCalls('coach_today')).toEqual([]);
});

it('does not recreate a moved session that was selected and then removed', async () => {
  seedSpecialToday();
  render(<App />);
  await openToday();
  fireEvent.click((await screen.findAllByRole('button', {name:/^10:30 · Учебная А/}))[0]);
  const roster = await screen.findByRole('group', {name:'Посещаемость: Игрок тренировки'});
  fireEvent.click(within(roster).getByRole('button', {name:'Был'}));
  fake.db.sessions = fake.db.sessions.filter(s => s.source_key !== moved.source_key);
  fireEvent.click(screen.getByRole('button', {name:'Сохранить отметки'}));
  expect(await screen.findByText('Занятие изменилось или больше недоступно')).toBeVisible();
  expect(fake.rpcCalls('session_special_open')).toEqual([]);
  expect(fake.rpcCalls('open_session')).toEqual([]);
  expect(fake.rpcCalls('mark_attendance')).toEqual([]);
});

it('does not use an old report to mask a real schedule error', async () => {
  seedSpecialToday();
  fake.rpc.coach_today_schedule = ({p_block}) => p_block === 'day'
    ? {error:{code:'42501',message:'forbidden'}} : report([]);
  render(<App />);
  await openToday();
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить этот раздел');
  expect(fake.rpcCalls('coach_today')).toEqual([]);
});

it('drops a selected special journal when the coach signs out while the existing target is checked', async () => {
  seedSpecialToday();
  render(<App />);
  await openToday();
  fireEvent.click((await screen.findAllByRole('button', {name:/^10:30 · Учебная А/}))[0]);
  const roster = await screen.findByRole('group', {name:'Посещаемость: Игрок тренировки'});
  fireEvent.click(within(roster).getByRole('button', {name:'Был'}));
  const check = fake.hold('sessions');
  fireEvent.click(screen.getByRole('button', {name:'Сохранить отметки'}));
  await waitFor(() => expect(fake.holds.sessions).toHaveLength(0));
  await auth.change('SIGNED_OUT', null);
  expect(roster.isConnected).toBe(false);
  await act(async () => check.release());
  expect(fake.rpcCalls('mark_attendance')).toEqual([]);
  expect(fake.rpcCalls('session_special_open')).toEqual([]);
});

// Touchline (#271): docs/COACH_TOUCHLINE_ACCEPTANCE.md
const openTouchline = async () => {
  fake.rpc.coach_today = ({ p_block }) => report(p_block === 'day' ? [lesson] : []);
  render(<App />);
  await openToday();
  fireEvent.click(await screen.findByRole('button', { name: 'План Touchline' }));
  return screen.findByRole('button', { name: 'Скачать файл занятия' });
};
it('Т9: состав изменился, пока список был открыт: экран плана открывается с новым составом', async () => {
  let row = lesson;
  fake.rpc.coach_today = ({ p_block }) => report(p_block === 'day' ? [row] : []);
  render(<App />);
  await openToday();
  const open = await screen.findByRole('button', { name: 'План Touchline' });
  row = { ...lesson, name: 'Учебная Б', total: 4 };
  fireEvent.click(open);
  expect(await screen.findByText(/Учебная Б · .* · 15:00 · Игроков: 4/)).toBeInTheDocument();
});
it('Т9: состав к открытию стал больше 100: экран плана не открывается', async () => {
  let row = lesson;
  fake.rpc.coach_today = ({ p_block }) => report(p_block === 'day' ? [row] : []);
  render(<App />);
  await openToday();
  const open = await screen.findByRole('button', { name: 'План Touchline' });
  row = { ...lesson, total: 101 };
  fireEvent.click(open);
  expect(await screen.findByText('Занятие изменилось или больше недоступно')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'План Touchline' })).toBeNull();
});
it('Т7: план Touchline закрывается системной «Назад»', async () => {
  const send = await openTouchline();
  act(() => { expect(backStack().invoke()).toBe(true); });
  expect(await screen.findByRole('button', { name: 'Все отметки' })).toBeInTheDocument();
  expect(send.isConnected).toBe(false);
});
it('Т7: смена аккаунта во время сверки убирает экран Touchline и не отдает файл', async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    const send = await openTouchline();
    const late = deferred<ReturnType<typeof report>>();
    fake.rpc.coach_today = () => late.promise;
    const before = fake.rpcCalls('coach_today_club').length;
    fireEvent.click(send);
    await waitFor(() => expect(fake.rpcCalls('coach_today_club').length).toBeGreaterThan(before));
    await auth.change('SIGNED_IN', parent);
    await parentScreen();
    await act(async () => late.release(report([lesson])));
    expect(send.isConnected).toBe(false);
    expect(click).not.toHaveBeenCalled();
  } finally { click.mockRestore(); }
});
