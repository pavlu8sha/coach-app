import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { setLangForTests, tr, type Lang } from './i18n';
import { clubDay } from './lib/clubTime';

const adminA = 'synthetic-journal-admin-a';
const adminB = 'synthetic-journal-admin-b';
const clubA = '11111111-1111-4111-8111-111111111111';
const clubB = '22222222-2222-4222-8222-222222222222';
const created = '2026-12-14T12:00:00Z';
const notice = (id: string, label: string) => ({ id, recipient: 'synthetic-' + id, name: 'Synthetic recipient ' + label, kind: 'rsvp_invite', state: 'failed', created, sent: null, attempts: 1, reason: 'blocked', hidden: false, preview: 'Synthetic preview ' + label, old: false, stalled: false });
const a = notice('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A');
const b = notice('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'B');
const bodyA = 'Synthetic detail A only';
const bodyB = 'Synthetic detail B only';
const page = (row: typeof a) => ({ updated: created, summary: { total: 1, failed: 1, pending: 0, sent: 0, skipped: 0, old: 0, stalled: 0, oldest: null }, rows: [row], kinds: ['rsvp_invite'], people: [], next_cursor: null });
const err = { error: { code: '500', message: 'Synthetic private diagnostic' } };
const denied = { error: { code: '42501', message: 'Synthetic forbidden diagnostic' } };
const filter = (day: string | null, state: string | null) => ({ from_day: day, to_day: day, p_state: state, p_kind: null, recipient_id: null, old_only: false, p_cursor: null });
const rolling = filter(null, 'failed');
const more = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Еще') }));
const backToMore = async () => {
  const button = screen.getAllByRole('button', { name: tr('Еще') }).find(el => el.classList.contains('ks-back'));
  expect(button).toBeDefined();
  fireEvent.click(button!);
  await screen.findByRole('heading', { name: tr('Еще') });
};
const openFailed = async () => {
  const row = (await screen.findByText(tr('Уведомления не дошли'))).closest('button')!;
  expect(row).toBeVisible();
  expect(within(row).getByText('1')).toBeVisible();
  fireEvent.click(row);
};
const retry = async () => fireEvent.click(await screen.findByRole('button', { name: tr('Повторить загрузку') }));
const detailBack = () => fireEvent.click(screen.getByRole('button', { name: tr('Назад') }));
const visible = async (label: string) => { await waitFor(() => expect(screen.getByText(label)).toBeVisible()); };
const seed = () => {
  fake.user = { id: adminA };
  fake.db.users = [{ id: adminA, club_id: clubA, is_admin: true, chosen_role: 'parent' }, { id: adminB, club_id: clubB, is_admin: true, chosen_role: 'parent' }];
  fake.db.clubs = [{ id: clubA }, { id: clubB }];
  fake.db.groups = [];
  fake.rpc.my_children = () => [];
  fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
  fake.rpc.notifications_failed_recent = () => 1;
  fake.rpc.attention_debt_summary = () => [{ debtor_count: 0, debt_total: 0 }];
  fake.rpc.missed_trainings_list = () => [];
};
const noWrites = () => {
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  const reads = new Set(['notifications_failed_recent', 'notification_journal_page', 'notification_journal_detail', 'notify_prefs_get']);
  expect(fake.calls.filter(c => c.kind === 'rpc' && /notification|notify|broadcast|send|enqueue/i.test(c.name) && !reads.has(c.name))).toEqual([]);
  expect(fake.rpcCalls('auth.verifyOtp')).toEqual([]);
};
afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

it.each(['ru', 'en', 'ka'] as Lang[])('#1626G: App failed counter, journal/detail retry, and direct menu reopen (%s)', async lang => {
  setLangForTests(lang);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00Z'));
  seed();
  let listError = true, detailError = true;
  fake.rpc.notification_journal_page = () => listError ? err : page(a);
  fake.rpc.notification_journal_detail = ({ notification_id }) => notification_id !== a.id ? null : detailError ? err : { ...a, body: bodyA };
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    await openFailed();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(tr('Не удалось загрузить журнал')));
    expect(fake.rpcCalls('notification_journal_page')).toEqual([rolling]);
    expect(screen.queryByText(/Synthetic private diagnostic/)).toBeNull();
    expect(screen.queryByText(a.preview)).toBeNull();
    listError = false;
    await retry();
    await visible(a.preview);
    expect(fake.rpcCalls('notification_journal_page')).toEqual([rolling, rolling]);
    expect(screen.getByText(new RegExp(tr('Последние 7 дней')))).toBeVisible();
    expect(screen.getByRole('button', { name: '1 ' + tr('Ошибка') })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByText(a.preview));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(tr('Не удалось загрузить журнал')));
    expect(screen.queryByText(bodyA)).toBeNull();
    detailError = false;
    await retry();
    await visible(bodyA);
    expect(fake.rpcCalls('notification_journal_detail')).toEqual([{ notification_id: a.id }, { notification_id: a.id }]);
    detailBack();
    await visible(a.preview);
    expect(screen.queryByText(bodyA)).toBeNull();
    expect(fake.rpcCalls('notification_journal_page')).toEqual([rolling, rolling]);
    await backToMore();
    // SECTIONS labels are initialized before per-test language; only this static catalogue row is selected by its original title.
    fireEvent.click(await screen.findByRole('button', { name: /^Журнал уведомлений / }));
    await visible(a.preview);
    expect(fake.rpcCalls('notification_journal_page')).toEqual([rolling, rolling, filter(clubDay(), null)]);
    expect(screen.getByRole('button', { name: '1 ' + tr('Все') })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(bodyA)).toBeNull();
    noWrites();
  } finally { auth.restore(); }
});

it.each(['ru', 'en', 'ka'] as Lang[])('#1626G: held previous-club detail cannot surface after actor switch (%s)', async lang => {
  setLangForTests(lang);
  seed();
  const held: ((data: unknown) => void)[] = [];
  const freshPage: ((data: unknown) => void)[] = [];
  let currentDenied = false;
  const calls: { actor: string | undefined; id: string }[] = [];
  const listCalls: { actor: string | undefined; args: unknown }[] = [];
  // These are synthetic server answers only: RLS authorization itself is covered by rls_notification_journal_test.sql.
  fake.rpc.notification_journal_page = args => {
    const actor = fake.user?.id;
    listCalls.push({ actor, args });
    return actor === adminA ? page(a) : new Promise(resolve => freshPage.push(resolve));
  };
  fake.rpc.notification_journal_detail = ({ notification_id }) => {
    const actor = fake.user?.id;
    calls.push({ actor, id: notification_id });
    if (actor === adminA && notification_id === a.id) return new Promise(resolve => held.push(resolve));
    if (actor !== adminB || notification_id !== b.id) return null;
    return currentDenied ? denied : { ...b, body: bodyB };
  };
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    await openFailed();
    await visible(a.preview);
    fireEvent.click(screen.getByText(a.preview));
    await waitFor(() => expect(held).toHaveLength(1));
    expect(screen.queryByText(bodyA)).toBeNull();
    await auth.change('SIGNED_IN', adminB);
    await more();
    await openFailed();
    await waitFor(() => expect(freshPage).toHaveLength(1));
    expect(screen.queryByText(a.preview)).toBeNull();
    expect(screen.queryByText(a.name)).toBeNull();
    expect(screen.queryByText(b.preview)).toBeNull();
    await act(async () => { held.shift()!({ ...a, body: bodyA }); });
    // Late A result arrives while the new club's authoritative list is still pending.
    expect(screen.queryByText(a.preview)).toBeNull();
    expect(screen.queryByText(a.name)).toBeNull();
    expect(screen.queryByText(bodyA)).toBeNull();
    expect(screen.queryByText(b.preview)).toBeNull();
    await act(async () => { freshPage.shift()!(page(b)); });
    await visible(b.preview);
    expect(screen.queryByText(bodyA)).toBeNull();
    fireEvent.click(screen.getByText(b.preview));
    await visible(bodyB);
    expect(screen.queryByText(bodyA)).toBeNull();
    detailBack();
    await visible(b.preview);
    // Existing row becomes unauthorized between list and detail; the server's 42501 must retire the snapshot.
    currentDenied = true;
    fireEvent.click(screen.getByText(b.preview));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(tr('Журнал недоступен')));
    expect(screen.queryByText(bodyB)).toBeNull();
    expect(screen.queryByText(/Synthetic forbidden diagnostic/)).toBeNull();
    detailBack();
    expect(screen.queryByText(b.preview)).toBeNull();
    expect(screen.queryByText(a.preview)).toBeNull();
    expect(calls).toEqual([{ actor: adminA, id: a.id }, { actor: adminB, id: b.id }, { actor: adminB, id: b.id }]);
    expect(listCalls).toEqual([{ actor: adminA, args: rolling }, { actor: adminB, args: rolling }]);
    noWrites();
  } finally {
    // No pending synthetic reply survives cleanup, even if an assertion fails early.
    await act(async () => {
      for (const resolve of held.splice(0)) resolve(null);
      for (const resolve of freshPage.splice(0)) resolve(page(b));
    });
    auth.restore();
  }
});
