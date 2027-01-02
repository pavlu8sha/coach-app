import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import Group from './screens/Group';
import { plural } from './lib/coach';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { setLangForTests, tr, type Lang } from './i18n';

// This test never performs Telegram auth or username sync. Even unexpected
// direct fetches are rejected in-memory rather than reaching a network.
vi.mock('./lib/tgUsername', () => ({
  resetTgUsernameSync: () => {},
  syncTelegramUsername: async () => {},
  launchedInSharedBot: async () => false,
}));
const network = vi.fn(async () => { throw new Error('Unexpected network'); });
beforeEach(() => { network.mockClear(); vi.stubGlobal('fetch', network); });
afterEach(() => setLangForTests(null));

const club = 'synthetic-club-a';
const group = { id: 'synthetic-group-a', name: 'U9-A' };
const foreignGroup = { id: 'synthetic-group-b', name: 'U11-B' };
const a = { id: 'synthetic-a', full_name: 'Synthetic Player A', club_id: club, group_id: group.id, status: 'active',
  player_profiles: { primary_position: 'Synthetic winger' } };
const b = { ...a, id: 'synthetic-b', full_name: 'Synthetic Player B', player_profiles: { primary_position: null } };
const other = { ...a, id: 'synthetic-other', full_name: 'Synthetic Foreign', club_id: 'synthetic-club-b', group_id: foreignGroup.id,
  player_profiles: { primary_position: 'Synthetic defender' } };
const coach = 'synthetic-coach-a';
const otherCoach = 'synthetic-coach-b';
const position = (p: string) => tr('Позиция: {primary_position}', { primary_position: p });
const positionError = () => tr('Не удалось загрузить позицию');
const expectedColumns = 'id, group_id, status, player_profiles!inner(primary_position)';

function seed() {
  fake.user = { id: coach };
  fake.db.users = [
    { id: coach, club_id: club, is_admin: false, chosen_role: 'coach' },
    { id: otherCoach, club_id: other.club_id, is_admin: false, chosen_role: 'coach' },
  ];
  fake.db.clubs = [{ id: club }, { id: other.club_id }];
  fake.db.groups = [group, foreignGroup];
  fake.db.coach_groups = [{ user_id: coach, groups: group }, { user_id: otherCoach, groups: foreignGroup }];
  fake.db.players = [a, b, other];
  fake.db.points_ledger = [{ id: 'synthetic-points', player_id: a.id, points: 3, status: 'active', event_date: '2026-12-01', source_type: 'group_session', reason_code: 'attended', components: { class: 'regular' }, created_at: '2026-12-01T12:00:00Z' }];
  fake.rpc.group_parents = () => [];
  fake.rpc.points_manual_status = () => ({ active: false });
  fake.rpc.my_children = () => [];
}
type Read = { actor: string | undefined; columns: string; filters: [string, unknown][]; single: boolean; signal?: AbortSignal };
type Reply = { data: unknown; error: unknown };
function profileReads(reply?: (read: Read) => Reply | Promise<Reply> | undefined) {
  const reads: Read[] = [];
  const original = supabase.from.bind(supabase);
  vi.spyOn(supabase, 'from').mockImplementation(((table: string) => {
    const q = original(table);
    if (table !== 'players') return q;
    const select = q.select.bind(q);
    q.select = (columns: string, options?: unknown) => {
      const result = select(columns, options);
      if (!columns.includes('player_profiles')) return result;
      const read: Read = { actor: fake.user?.id, columns, filters: [], single: false };
      const eq = q.eq.bind(q), single = q.maybeSingle.bind(q), abort = q.abortSignal.bind(q), then = q.then.bind(q);
      q.eq = (name: string, value: unknown) => { read.filters.push([name, value]); return eq(name, value); };
      q.abortSignal = (signal: AbortSignal) => { read.signal = signal; return abort(signal); };
      q.maybeSingle = () => { read.single = true; return single(); };
      q.then = (resolve: (r: Reply) => unknown, reject: (e: unknown) => unknown) => {
        reads.push(read);
        const supplied = reply?.(read);
        return supplied === undefined ? then(resolve, reject) : Promise.resolve(supplied).then(resolve, reject);
      };
      return result;
    };
    return q;
  }) as never);
  return reads;
}
function assertRead(read: Read, player: typeof a | typeof b, actor = coach) {
  expect(read.actor).toBe(actor);
  expect(read.columns).toBe(expectedColumns);
  expect(read.filters).toEqual([['id', player.id], ['group_id', player.group_id], ['status', 'active'], ['club_id', player.club_id]]);
  expect(read.single).toBe(true);
  expect(read.signal).toBeInstanceOf(AbortSignal);
}
const noWrites = () => {
  expect(network).not.toHaveBeenCalled();
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && /player_save|player_profile|points_manual_(award|cancel)|mark_attendance|payment|notify|broadcast|auth\.verifyOtp/.test(c.name) && c.name !== 'notify_prefs_get')).toEqual([]);
};
// COACH_BAR titles are initialized on import; changing the forced test locale
// does not reinitialize those titles, but the actual opened card uses tr().
const tab = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: /^Группа$/ }));
const open = async (p: typeof a | typeof b) => {
  fireEvent.click(await screen.findByText(p.full_name, { exact: true }));
  await screen.findByRole('heading', { name: p.full_name });
};
const back = () => fireEvent.click(screen.getByRole('button', { name: tr('Назад') }));

it.each(['ru', 'en', 'ka'] as Lang[])('#992 coach detail: narrow lazy position and independent error retry (%s)', async lang => {
  setLangForTests(lang);
  seed();
  let first = true;
  const reads = profileReads(() => first ? (first = false, { error: { code: '42501', message: 'SYNTHETIC_PRIVATE_ERROR' }, data: null }) : undefined);
  const auth = mockShellAuth();
  try {
    render(<App />);
    await tab();
    await screen.findByText(a.full_name, { exact: true });
    expect(reads).toHaveLength(0);
    expect(screen.queryByText(other.full_name)).toBeNull();
    await open(a);
    const alert = await screen.findByRole('alert', { name: '' });
    expect(alert).toHaveTextContent(positionError());
    expect(screen.queryByText('SYNTHETIC_PRIVATE_ERROR')).toBeNull();
    expect(screen.queryByText(position(tr('Не указана')))).toBeNull();
    expect(await screen.findByRole('button', { name: tr('Прогресс') })).toBeVisible();
    expect(await screen.findByText(tr('Всего: {total} {word}', { total: 3, word: plural(3) }), { exact: false })).toBeVisible();
    expect(reads).toHaveLength(1);
    assertRead(reads[0], a);
    fireEvent.click(within(alert).getByRole('button', { name: tr('Повторить') }));
    expect(await screen.findByText(position(a.player_profiles.primary_position))).toBeVisible();
    expect(reads).toHaveLength(2);
    assertRead(reads[1], a);
    back();
    await open(b);
    expect(await screen.findByText(position(tr('Не указана')))).toBeVisible();
    expect(screen.queryByText(position(a.player_profiles.primary_position))).toBeNull();
    expect(reads).toHaveLength(3);
    assertRead(reads[2], b);
    noWrites();
  } finally { auth.restore(); }
});

const scope = () => ({ actorId: coach, clubId: club, current: () => fake.user?.id === coach, signal: new AbortController().signal });
it.each([
  { label: 'RLS hid player', data: null },
  { label: 'hidden profile', data: { ...a, player_profiles: null } },
  { label: 'wrong player ID', data: { ...a, id: other.id } },
  { label: 'wrong group', data: { ...a, group_id: foreignGroup.id } },
  { label: 'inactive', data: { ...a, status: 'inactive' } },
  { label: 'invalid position', data: { ...a, player_profiles: { primary_position: 7 } } },
  { label: 'malformed profile', data: { ...a, player_profiles: {} } },
])('#992 refuses $label instead of inventing a position', async ({ data }) => {
  seed();
  const reads = profileReads(() => ({ data, error: null }));
  render(<Group groups={[group]} coach profileScope={scope()} />);
  await open(a);
  expect(await screen.findByText(positionError(), { exact: false })).toBeVisible();
  expect(screen.queryByText(position(tr('Не указана')))).toBeNull();
  expect(screen.queryByText(position(a.player_profiles.primary_position))).toBeNull();
  expect(reads).toHaveLength(1);
  assertRead(reads[0], a);
  noWrites();
});

it('#992 rejected position promise is retryable without losing the card', async () => {
  seed();
  let first = true;
  const reads = profileReads(() => first ? (first = false, Promise.reject(new Error('SYNTHETIC_PRIVATE_FAILURE'))) : undefined);
  render(<Group groups={[group]} coach profileScope={scope()} />);
  await open(a);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(positionError());
  expect(screen.queryByText('SYNTHETIC_PRIVATE_FAILURE')).toBeNull();
  fireEvent.click(within(alert).getByRole('button', { name: tr('Повторить') }));
  expect(await screen.findByText(position(a.player_profiles.primary_position))).toBeVisible();
  expect(reads).toHaveLength(2);
  noWrites();
});

it('#992 admin manual-points route does not acquire the coach-only profile projection', async () => {
  seed();
  const reads = profileReads();
  render(<Group groups={[group]} />);
  await open(a);
  expect(await screen.findByRole('button', { name: tr('Прогресс') })).toBeVisible();
  expect(reads).toHaveLength(0);
  expect(screen.queryByText(position(a.player_profiles.primary_position))).toBeNull();
  noWrites();
});

it('#992 late result after native Back to another player and actor change is inert', async () => {
  seed();
  let nativeHandler: (() => void) | undefined;
  const native = { show: vi.fn(), hide: vi.fn(), onClick: (cb: () => void) => { nativeHandler = cb; }, offClick: vi.fn() };
  vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic', ready() {}, expand() {}, themeParams: {}, BackButton: native } });
  let finishA!: (r: Reply) => void;
  let finishB!: (r: Reply) => void;
  const heldA = new Promise<Reply>(r => { finishA = r; });
  const heldB = new Promise<Reply>(r => { finishB = r; });
  const reads = profileReads(read => read.filters[0]?.[1] === a.id ? heldA : read.filters[0]?.[1] === b.id ? heldB : undefined);
  const auth = mockShellAuth();
  try {
    render(<App />);
    await tab();
    await open(a);
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(screen.getByText(position('…'))).toBeVisible();
    expect(screen.queryByRole('button', { name: tr('Назад') })).toBeNull();
    expect(nativeHandler).toBeTypeOf('function');
    expect(native.show).toHaveBeenCalled();
    act(() => nativeHandler!());
    await open(b);
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => finishA({ data: a, error: null }));
    expect(screen.getByRole('heading', { name: b.full_name })).toBeVisible();
    expect(screen.getByText(position('…'))).toBeVisible();
    expect(screen.queryByText(position(a.player_profiles.primary_position))).toBeNull();

    await auth.change('SIGNED_IN', otherCoach);
    await tab();
    await open(other);
    expect(await screen.findByText(position(other.player_profiles.primary_position))).toBeVisible();
    await act(async () => finishB({ data: { ...b, player_profiles: { primary_position: 'Synthetic B late value' } }, error: null }));
    expect(screen.getByText(position(other.player_profiles.primary_position))).toBeVisible();
    expect(screen.queryByText(position('Synthetic B late value'))).toBeNull();
    expect(reads).toHaveLength(3);
    assertRead(reads[0], a);
    assertRead(reads[1], b);
    assertRead(reads[2], other, otherCoach);
    expect(reads[1].signal?.aborted).toBe(true);
    noWrites();
  } finally { auth.restore(); }
});

it('#992 verified legacy group still relies on the restrictive server scope; a missing row is unavailable', async () => {
  seed();
  const reads = profileReads(() => ({ data: null, error: null }));
  render(<Group groups={[group]} coach profileScope={{ ...scope(), clubId: null }} />);
  await open(a);
  expect(await screen.findByText(positionError(), { exact: false })).toBeVisible();
  expect(screen.queryByText(position(tr('Не указана')))).toBeNull();
  expect(reads).toHaveLength(1);
  expect(reads[0].filters).toEqual([['id', a.id], ['group_id', group.id], ['status', 'active']]);
  noWrites();
});

it('#992 refuses a position read while the authenticated scope is no longer current', async () => {
  seed();
  const reads = profileReads();
  render(<Group groups={[group]} coach profileScope={{ ...scope(), current: () => false }} />);
  await open(a);
  expect(await screen.findByRole('button', { name: tr('Прогресс') })).toBeVisible();
  expect(reads).toHaveLength(0);
  expect(screen.queryByText(position(a.player_profiles.primary_position))).toBeNull();
  noWrites();
});

it('#992 never carries an old position read across a transfer and reopened group', async () => {
  seed();
  const second = { id: 'synthetic-next-group', name: 'U10-A' };
  let finish!: (r: Reply) => void;
  const held = new Promise<Reply>(r => { finish = r; });
  const moved = { ...a, group_id: second.id, player_profiles: { primary_position: 'Synthetic midfield' } };
  const reads = profileReads(read => read.filters[1]?.[1] === group.id ? held : undefined);
  render(<Group groups={[group, second]} coach profileScope={scope()} />);
  await open(a);
  await waitFor(() => expect(reads).toHaveLength(1));
  expect(screen.getByText(position('…'))).toBeVisible();
  back();
  fake.db.players = [moved, b, other];
  fireEvent.change(screen.getByRole('combobox', { name: tr('Группа') }), { target: { value: second.id } });
  await open(moved);
  expect(await screen.findByText(position(moved.player_profiles.primary_position))).toBeVisible();
  await act(async () => finish({ data: a, error: null }));
  expect(screen.getByText(position(moved.player_profiles.primary_position))).toBeVisible();
  expect(screen.queryByText(position(a.player_profiles.primary_position))).toBeNull();
  expect(reads).toHaveLength(2);
  assertRead(reads[0], a);
  assertRead(reads[1], moved);
  noWrites();
});
