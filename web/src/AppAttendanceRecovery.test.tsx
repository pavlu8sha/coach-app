import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { dirtyGuard } from './nav';
import { ATTENDANCE_SAVED } from './screens/OwnVisits';
import { tr, setLangForTests, type Lang } from './i18n';
import { ERR_NETWORK } from './lib/userError';

const coach = 'synthetic-coach';
const club = 'synthetic-club';
const group = { id: 'synthetic-group', name: 'Synthetic U9' };
const day = '2026-03-11';
const players = ['Alice', 'Bob'].map(name => ({
  id: 'synthetic-' + name, full_name: 'Synthetic ' + name, status: 'active', group_id: group.id, joined_on: '2020-01-01',
}));
const lesson = { gid: group.id, mine: true, day, name: group.name, time: '15:00', original: '15:00', location: 'Synthetic pitch', missing: 2, total: 2 };
const report = (items: unknown[]) => ({ club_id: club, time_zone: 'Asia/Tbilisi', week_start: '2026-03-09', week_end: '2026-03-15', day, assigned: true, items });
const oldSession = { id: 'synthetic-old-session', group_id: group.id, source_key: 'ATT|2026-03-09' };
const foreignSession = { id: 'synthetic-foreign-session', group_id: 'synthetic-other-group', source_key: 'ATT|' + day };
const oldMark = { session_id: oldSession.id, player_id: players[0].id, status: 'absent' };
const foreignMark = { session_id: foreignSession.id, player_id: 'synthetic-foreign-player', status: 'present' };
const session = { id: 'synthetic-current-session', group_id: group.id, source_key: 'ATT|' + day };
const expectedMarks = [{ player_id: players[0].id, status: 'present' }, { player_id: players[1].id, status: 'absent' }];
const call = { s: session.id, marks: expectedMarks };
const button = (name: string) => screen.getByRole('button', { name: tr(name) });
const row = (name: string) => screen.findByRole('group', { name: tr('Посещаемость: {full_name}', { full_name: name }) });
const openJournal = async () => fireEvent.click((await screen.findAllByRole('button', { name: /^15:00 · Synthetic U9/ }))[0]);
const success = 'Отметки сохранены. Баллы за посещаемость начислены автоматически.';
const network = { error: { message: 'Failed to fetch' } };

afterEach(() => setLangForTests(null));

// Real App entry point, mocked server; no actual marks, points or notifications.
// A lost reply may mean a server operation already committed. The fixture models
// opening a session by group/day and upserting marks by session/player, not real DB guarantees.
it.each((['ru', 'en', 'ka'] as Lang[]).flatMap(lang =>
  (['open_session', 'mark_attendance'] as const).map(phase => ({ lang, phase })),
))('#1626B: coach journal preserves draft and retries a lost $phase reply ($lang)', async ({ lang, phase }) => {
  setLangForTests(lang);
  fake.user = { id: coach };
  fake.db.users = [{ id: coach, club_id: club, is_admin: false, chosen_role: 'coach' }];
  fake.db.groups = [group];
  fake.db.coach_groups = [{ user_id: coach, groups: group }];
  fake.db.players = [...players, { id: 'synthetic-foreign-player', full_name: 'Synthetic Foreign', group_id: foreignSession.group_id, status: 'active' }];
  fake.db.weekly_schedule = Array.from({ length: 7 }, (_, i) => ({ id: 'synthetic-slot-' + i, group_id: group.id, weekday: i + 1, kind: 'Групповая', starts_at: '15:00' }));
  fake.db.sessions = [oldSession, foreignSession];
  fake.db.attendance = [oldMark, foreignMark];
  fake.rpc.coach_today_club = ({ p_club, p_block }) => p_club === club
    ? report(p_block === 'day' ? [lesson] : []) : { error: { message: 'forbidden' } };
  fake.rpc.group_roster_on_date = ({ g, d }) => g === group.id && d === day ? players : [];
  fake.rpc.group_absences_on_date = () => [];

  let attempts = 0;
  const writers: string[] = [];
  fake.rpc.open_session = ({ g, d }) => {
    writers.push(fake.user?.id ?? '');
    if (g !== group.id || d !== day) return { error: { message: 'forbidden' } };
    const existing = fake.db.sessions.find(s => s.group_id === g && s.source_key === 'ATT|' + d);
    if (!existing) fake.db.sessions.push(session);
    if (phase === 'open_session' && attempts++ === 0) return network; // committed, response lost
    return existing?.id ?? session.id;
  };
  fake.rpc.mark_attendance = ({ s, marks }) => {
    writers.push(fake.user?.id ?? '');
    if (s !== session.id || marks.some((m: { player_id: string }) => !players.some(p => p.id === m.player_id))) return { error: { message: 'forbidden' } };
    for (const mark of marks) {
      fake.db.attendance = fake.db.attendance.filter(a => a.session_id !== s || a.player_id !== mark.player_id);
      fake.db.attendance.push({ ...mark, session_id: s });
    }
    if (phase === 'mark_attendance' && attempts++ === 0) return network;
    return null;
  };

  const auth = mockShellAuth();
  const savedEvent = vi.fn();
  window.addEventListener(ATTENDANCE_SAVED, savedEvent);
  try {
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: tr('Сегодня') }));
    await openJournal();
    const first = within(await row(players[0].full_name));
    const second = within(await row(players[1].full_name));
    const save = button('Сохранить отметки');
    expect(screen.queryByText('Synthetic Foreign')).toBeNull();
    expect(save).toBeDisabled();
    fireEvent.click(first.getByRole('button', { name: tr('Был') }));
    expect(save).toBeDisabled(); // all players must be marked
    fireEvent.click(second.getByRole('button', { name: tr('Не был') }));
    expect(save).toBeEnabled();
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(true));
    const checkDraft = () => {
      expect(first.getByRole('button', { name: tr('Был') })).toHaveAttribute('aria-pressed', 'true');
      expect(second.getByRole('button', { name: tr('Не был') })).toHaveAttribute('aria-pressed', 'true');
    };

    fireEvent.click(save);
    // ERR_NETWORK is localized at module load before the test sets the language.
    expect(await screen.findByText(ERR_NETWORK, { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(tr(success), { exact: true })).toBeNull();
    expect(screen.queryByText('Failed to fetch')).toBeNull();
    expect(savedEvent).not.toHaveBeenCalled();
    expect(dirtyGuard.isDirty()).toBe(true);
    expect(save).toBeEnabled();
    checkDraft();
    expect(fake.rpcCalls('open_session')).toEqual([{ g: group.id, d: day }]);
    expect(fake.rpcCalls('mark_attendance')).toEqual(phase === 'open_session' ? [] : [call]);
    expect(fake.db.sessions).toEqual([oldSession, foreignSession, session]);
    expect(fake.db.attendance.filter(a => a.session_id === session.id)).toHaveLength(phase === 'open_session' ? 0 : 2);

    fireEvent.click(save); // explicit retry; no background queue or second action
    expect(await screen.findByText(tr(success), { exact: true })).toBeInTheDocument();
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
    expect(save).toBeDisabled();
    checkDraft();
    expect(savedEvent).toHaveBeenCalledTimes(1);
    expect(fake.rpcCalls('open_session')).toEqual([{ g: group.id, d: day }, { g: group.id, d: day }]);
    expect(fake.rpcCalls('mark_attendance')).toEqual(phase === 'open_session' ? [call] : [call, call]);
    expect(writers).toEqual(Array(phase === 'open_session' ? 3 : 4).fill(coach));
    expect(fake.db.sessions).toEqual([oldSession, foreignSession, session]);
    expect(fake.db.attendance).toEqual([oldMark, foreignMark, ...expectedMarks.map(m => ({ ...m, session_id: session.id }))]);

    fireEvent.click(button('Назад'));
    await openJournal();
    // Reopen reads authoritative fake attendance, not just the draft.
    const reopenedFirst = within(await row(players[0].full_name));
    const reopenedSecond = within(await row(players[1].full_name));
    expect(reopenedFirst.getByRole('button', { name: tr('Был') })).toHaveAttribute('aria-pressed', 'true');
    expect(reopenedSecond.getByRole('button', { name: tr('Не был') })).toHaveAttribute('aria-pressed', 'true');
    expect(button('Сохранить отметки')).toBeDisabled();
    expect(screen.queryByText('Synthetic Foreign')).toBeNull();
    expect(fake.rpcCalls('open_session')).toHaveLength(2);
    expect(fake.rpcCalls('mark_attendance')).toHaveLength(phase === 'open_session' ? 1 : 2);
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
    expect(fake.calls.filter(c => c.kind === 'rpc' && /notify|broadcast|send_message|payment_add|award_bonus/.test(c.name))).toEqual([]);
  } finally {
    window.removeEventListener(ATTENDANCE_SAVED, savedEvent);
    auth.restore();
  }
});
