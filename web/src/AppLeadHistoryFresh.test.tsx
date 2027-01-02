import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import LeadHistory, { type HistoryScope } from './screens/LeadHistory';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { setLangForTests, tr, type Lang } from './i18n';

// A synthetic Telegram BackButton may be used, but auth/username sync is
// stubbed and all direct fetch attempts are rejected before any network.
vi.mock('./lib/tgUsername', () => ({
  resetTgUsernameSync: () => {},
  syncTelegramUsername: async () => {},
  launchedInSharedBot: async () => false,
}));
const network = vi.fn(async () => { throw new Error('Unexpected network'); });
beforeEach(() => { network.mockClear(); vi.stubGlobal('fetch', network); });
afterEach(() => setLangForTests(null));

const adminA = 'synthetic-admin-a';
const adminB = 'synthetic-admin-b';
const parent = 'synthetic-parent';
const clubA = 'synthetic-club-a';
const clubB = 'synthetic-club-b';
const trial = (id: string, club_id: string) => ({
  id, club_id, status: 'contacted', stage: 'initial', revision: 0, full_name: 'Synthetic ' + id,
  birth_year: null, phone: null, username: null, parent_name: null, created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z', note: null, source: 'app', telegram_id: null,
});
const a = trial('trial-a', clubA);
const b = trial('trial-b', clubB);
const event = (marker: string) => ({
  at: '2026-12-02T11:00:00Z', action: 'contact', by_family: false, actor_name: marker,
  starts_at: null, group_name: null, reason: null, from_status: 'new', to_status: 'contacted',
});
const initial = 'SYNTHETIC_OLD_EVENT';
const fresh = 'SYNTHETIC_NEW_EVENT';
const newest = 'SYNTHETIC_FINAL_EVENT';
const denied = { data: null, error: { code: '42501', message: 'forbidden SYNTHETIC_RAW_PRIVATE' } };
const empty = () => tr('Записей пока нет. История ведется с момента обновления.');
const noRights = () => tr('Нет прав на это действие.');
const calls = () => fake.rpcCalls('trial_history');
const seed = () => {
  fake.user = { id: adminA };
  fake.db.users = [
    { id: adminA, club_id: clubA, is_admin: true, chosen_role: 'parent' },
    { id: adminB, club_id: clubB, is_admin: true, chosen_role: 'parent' },
    { id: parent, club_id: clubA, is_admin: false, chosen_role: 'parent' },
  ];
  fake.db.clubs = [{ id: clubA }, { id: clubB }];
  fake.db.groups = [];
  fake.db.trials = [a];
  fake.rpc.my_children = () => [];
  fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
  fake.rpc.notifications_failed_recent = () => 0;
  fake.rpc.attention_debt_summary = () => [{ debtor_count: 0, debt_total: 0 }];
  fake.rpc.missed_trainings_list = () => [];
};
const noWrites = () => {
  expect(network).not.toHaveBeenCalled();
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.rpcCalls('trial_move')).toEqual([]);
  expect(fake.rpcCalls('lead_set_status')).toEqual([]);
  expect(fake.rpcCalls('auth.verifyOtp')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && /enqueue|broadcast|send_notification/.test(c.name))).toEqual([]);
};
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};
const scope = (uid = adminA, clubId: string | null = clubA): HistoryScope => ({
  uid, clubId, current: () => fake.user?.id === uid, signal: new AbortController().signal,
});
const summary = () => screen.getByText(tr('История'), { selector: 'summary' });
const toggle = () => fireEvent.click(summary());
const more = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Еще') }));
const leads = async (l: typeof a) => {
  await more();
  // Static SECTIONS names are initialized before the forced test locale.
  fireEvent.click(await screen.findByRole('button', { name: /^Заявки / }));
  const child = await screen.findByText(l.full_name, { exact: true });
  expect(within(child.closest('article')!).getByText(tr('История'), { selector: 'summary' })).toBeVisible();
};

it.each(['ru', 'en', 'ka'] as Lang[])('#1621 actual admin App: close/reopen refresh, denial, retry (%s)', async lang => {
  setLangForTests(lang);
  seed();
  const next = deferred<unknown>();
  let number = 0;
  fake.rpc.trial_history = () => ++number === 1 ? [event(initial)] : number === 2 ? next.promise : number === 3 ? denied : [event(newest)];
  const auth = mockShellAuth();
  try {
    render(<App />);
    await leads(a);
    expect(calls()).toEqual([]);
    toggle();
    expect(await screen.findByText(initial, { exact: false })).toBeVisible();
    expect(calls()).toEqual([{ p_trial: a.id }]);

    toggle();
    expect(summary().closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByText(initial, { exact: false })).toBeNull();
    toggle();
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(screen.getByText(tr('Загрузка…'))).toBeVisible();
    expect(screen.queryByText(initial, { exact: false })).toBeNull();
    await act(async () => next.resolve([event(fresh)]));
    expect(await screen.findByText(fresh, { exact: false })).toBeVisible();

    toggle();
    toggle();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(noRights());
    expect(screen.queryByText(fresh, { exact: false })).toBeNull();
    expect(screen.queryByText(empty())).toBeNull();
    expect(screen.queryByText('SYNTHETIC_RAW_PRIVATE', { exact: false })).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: tr('Повторить') }));
    expect(await screen.findByText(newest, { exact: false })).toBeVisible();
    expect(calls()).toEqual(Array(4).fill({ p_trial: a.id }));
    noWrites();
  } finally { auth.restore(); }
});

it('#1621 coalesced close and reopen cannot revive the previous pending response', async () => {
  seed();
  const first = deferred<unknown>();
  const second = deferred<unknown>();
  let n = 0;
  fake.rpc.trial_history = () => ++n === 1 ? first.promise : second.promise;
  render(<LeadHistory id={a.id} trialClubId={clubA} scope={scope()} />);
  toggle();
  await waitFor(() => expect(calls()).toHaveLength(1));
  const el = summary();
  act(() => { el.click(); el.click(); });
  await waitFor(() => expect(calls()).toHaveLength(2));
  await act(async () => first.resolve([event(initial)]));
  expect(screen.queryByText(initial, { exact: false })).toBeNull();
  expect(screen.getByText(tr('Загрузка…'))).toBeVisible();
  await act(async () => second.resolve([event(fresh)]));
  expect(await screen.findByText(fresh, { exact: false })).toBeVisible();
  toggle();
  expect(screen.queryByText(fresh, { exact: false })).toBeNull();
  noWrites();
});

it('#1621 changing row ID A to B and back A invalidates earlier open reads', async () => {
  seed();
  const oldA = deferred<unknown>(), oldB = deferred<unknown>();
  let n = 0;
  fake.rpc.trial_history = () => ++n === 1 ? oldA.promise : n === 2 ? oldB.promise : [event(newest)];
  const s = scope();
  const { rerender } = render(<LeadHistory id={a.id} trialClubId={clubA} scope={s} />);
  toggle();
  await waitFor(() => expect(calls()).toHaveLength(1));
  // Same authorized club, two separate application IDs.
  rerender(<LeadHistory id="synthetic-second-application" trialClubId={clubA} scope={s} />);
  await waitFor(() => expect(calls()).toHaveLength(2));
  rerender(<LeadHistory id={a.id} trialClubId={clubA} scope={s} />);
  expect(await screen.findByText(newest, { exact: false })).toBeVisible();
  await act(async () => { oldA.resolve([event(initial)]); oldB.resolve([event(fresh)]); });
  expect(screen.getByText(newest, { exact: false })).toBeVisible();
  expect(screen.queryByText(initial, { exact: false })).toBeNull();
  expect(screen.queryByText(fresh, { exact: false })).toBeNull();
  expect(calls()).toEqual([{ p_trial: a.id }, { p_trial: 'synthetic-second-application' }, { p_trial: a.id }]);
  noWrites();
});

it.each(['missing', 'foreign-club', 'missing-row-club', 'missing-actor', 'not-current', 'aborted'] as const)(
  '#1621 refuses %s scope before any history read', async kind => {
    seed();
    const controller = new AbortController();
    if (kind === 'aborted') controller.abort();
    const s: HistoryScope | undefined = kind === 'missing' ? undefined : {
      uid: kind === 'missing-actor' ? null : adminA,
      clubId: kind === 'foreign-club' ? clubB : clubA,
      signal: controller.signal, current: () => kind !== 'not-current',
    };
    render(<LeadHistory id={a.id} trialClubId={kind === 'missing-row-club' ? null : clubA} scope={s} />);
    toggle();
    expect(await screen.findByRole('alert')).toHaveTextContent(noRights());
    expect(screen.queryByRole('button', { name: tr('Повторить') })).toBeNull();
    expect(calls()).toEqual([]);
    noWrites();
  },
);

it('#1621 known club mismatch clears loaded history and never reads the foreign row', async () => {
  seed();
  fake.rpc.trial_history = () => [event(initial)];
  const s = scope();
  const { rerender } = render(<LeadHistory id={a.id} trialClubId={clubA} scope={s} />);
  toggle();
  expect(await screen.findByText(initial, { exact: false })).toBeVisible();
  rerender(<LeadHistory id={a.id} trialClubId={clubB} scope={s} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(noRights());
  expect(screen.queryByText(initial, { exact: false })).toBeNull();
  expect(calls()).toEqual([{ p_trial: a.id }]);
  noWrites();
});

it('#1621 same actor renewed scope/aborted signal clears already rendered history', async () => {
  seed();
  const controller = new AbortController();
  const s = { ...scope(), signal: controller.signal };
  fake.rpc.trial_history = () => [event(initial)];
  const { rerender } = render(<LeadHistory id={a.id} trialClubId={clubA} scope={s} />);
  toggle();
  expect(await screen.findByText(initial, { exact: false })).toBeVisible();
  act(() => controller.abort());
  expect(await screen.findByRole('alert')).toHaveTextContent(noRights());
  expect(screen.queryByText(initial, { exact: false })).toBeNull();
  expect(screen.queryByRole('button', { name: tr('Повторить') })).toBeNull();
  fake.rpc.trial_history = () => [event(fresh)];
  rerender(<LeadHistory id={a.id} trialClubId={clubA} scope={scope()} />);
  expect(await screen.findByText(fresh, { exact: false })).toBeVisible();
  expect(screen.queryByText(initial, { exact: false })).toBeNull();
  expect(calls()).toHaveLength(2);
  noWrites();
});

it('#1621 legacy verified queue row still requires server authorization on every open', async () => {
  seed();
  const s = scope(adminA, null);
  fake.rpc.trial_history = () => denied;
  render(<LeadHistory id={a.id} trialClubId={clubA} scope={s} />);
  toggle();
  expect(await screen.findByRole('alert')).toHaveTextContent(noRights());
  expect(screen.queryByText(empty())).toBeNull();
  expect(calls()).toEqual([{ p_trial: a.id }]);
  noWrites();
});

it('#1621 rejected promise is distinct from a confirmed empty history and retry is scoped', async () => {
  seed();
  let first = true;
  fake.rpc.trial_history = () => first ? (first = false, Promise.reject(new Error('SYNTHETIC_NETWORK_FAILURE'))) : [];
  render(<LeadHistory id={a.id} trialClubId={clubA} scope={scope()} />);
  toggle();
  const alert = await screen.findByRole('alert');
  expect(alert).not.toHaveTextContent('SYNTHETIC_NETWORK_FAILURE');
  expect(screen.queryByText(empty())).toBeNull();
  fireEvent.click(within(alert).getByRole('button', { name: tr('Повторить') }));
  expect(await screen.findByText(empty())).toBeVisible();
  expect(calls()).toHaveLength(2);
  noWrites();
});

it('#1621 native Back and authenticated A→B→A leave earlier private responses inert', async () => {
  seed();
  let nativeHandler: (() => void) | undefined;
  const native = { show: vi.fn(), hide: vi.fn(), onClick: (cb: () => void) => { nativeHandler = cb; }, offClick: vi.fn() };
  vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic', ready() {}, expand() {}, themeParams: {}, BackButton: native } });
  const older = deferred<unknown>(), oldA = deferred<unknown>(), oldB = deferred<unknown>();
  const reads: { actor: string | undefined; id: string }[] = [];
  fake.rpc.trial_history = ({ p_trial }) => {
    reads.push({ actor: fake.user?.id, id: p_trial });
    return reads.length === 1 ? older.promise : reads.length === 2 ? oldA.promise : reads.length === 3 ? oldB.promise : [event(newest)];
  };
  const auth = mockShellAuth();
  try {
    render(<App />);
    await leads(a);
    toggle();
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(nativeHandler).toBeTypeOf('function');
    expect(native.show).toHaveBeenCalled();
    act(() => nativeHandler!());
    await screen.findByRole('heading', { name: tr('Еще') });
    await act(async () => older.resolve([event(initial)]));
    expect(screen.queryByText(initial, { exact: false })).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: /^Заявки / }));
    await screen.findByText(a.full_name, { exact: true });
    toggle();
    await waitFor(() => expect(reads).toHaveLength(2));
    fake.db.trials = [b];
    await auth.change('SIGNED_IN', adminB);
    await leads(b);
    toggle();
    await waitFor(() => expect(reads).toHaveLength(3));
    // Non-admin actor must not gain access to the staff history at all.
    fake.db.trials = [];
    await auth.change('SIGNED_IN', parent);
    await waitFor(() => expect(screen.queryByRole('button', { name: tr('Еще') })).toBeNull());
    expect(screen.queryByText(tr('История'), { selector: 'summary' })).toBeNull();
    expect(reads).toHaveLength(3);

    fake.db.trials = [a];
    await auth.change('SIGNED_IN', adminA);
    await leads(a);
    toggle();
    expect(await screen.findByText(newest, { exact: false })).toBeVisible();
    await act(async () => { oldA.resolve([event(initial)]); oldB.resolve([event(fresh)]); });
    expect(screen.getByText(newest, { exact: false })).toBeVisible();
    expect(screen.queryByText(initial, { exact: false })).toBeNull();
    expect(screen.queryByText(fresh, { exact: false })).toBeNull();
    expect(reads).toEqual([
      { actor: adminA, id: a.id }, { actor: adminA, id: a.id },
      { actor: adminB, id: b.id }, { actor: adminA, id: a.id },
    ]);
    noWrites();
  } finally { auth.restore(); }
});
