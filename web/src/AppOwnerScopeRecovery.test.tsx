import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { setLangForTests, tr, type Lang } from './i18n';
import { formatGroupedClubAmount } from './lib/currency';

const owner = 'synthetic-owner';
const admin = 'synthetic-admin';
const club = '11111111-1111-4111-8111-111111111111';
const category = 'Synthetic expense category';
const reportButton = () => screen.queryByRole('button', { name: new RegExp('^' + tr('Итоги за период')) });
const accessButton = () => screen.queryByRole('button', { name: new RegExp('^' + tr('Доступ') + ' ') });
const ownerFlag = () => screen.queryByRole('region', { name: tr('Только для владельца') });
const more = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Еще') }));
const back = async () => {
  const button = screen.getAllByRole('button', { name: tr('Еще') }).find(b => b.classList.contains('ks-back'));
  expect(button).toBeDefined();
  fireEvent.click(button!);
  await screen.findByRole('heading', { name: tr('Еще') });
};
const openSettings = async () => {
  // Admin menu definitions are static at module initialization in these tests.
  fireEvent.click(await screen.findByRole('button', { name: /^Настройки клуба/ }));
  await screen.findByRole('region', { name: tr('Уведомления') });
};

afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

it.each(['ru', 'en', 'ka'] as Lang[])('#1626F: an unverified administrator must not inherit owner-only reports or settings (%s)', async lang => {
  setLangForTests(lang);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00Z'));
  fake.user = { id: owner };
  fake.db.users = [owner, admin].map(id => ({ id, club_id: club, is_admin: true, chosen_role: 'parent' }));
  fake.db.clubs = [{ id: club }];
  fake.db.groups = [];
  fake.db.club_settings = [{ club_id: club, key: 'equipment.parent_order', scope: '', value: 'on' }];
  fake.rpc.my_children = () => [];
  const waiting: ((reason: Error) => void)[] = [];
  let adminRejected = false;
  fake.rpc.owner_me = () => {
    if (fake.user?.id === owner) return { is_owner: true, club_ids: [club] };
    if (adminRejected) return Promise.reject(new Error('Synthetic offline'));
    return new Promise((_resolve, reject) => waiting.push(reject));
  };
  const summary = { received: 314, expenses: 92, salary_paid: 111, salary_accrued: 119, salary_balance_end: 8,
    received_by_method: [{ method: 'Наличные', total_sum: 314 }], expenses_by_category: [{ name: category, total_sum: 92 }],
    sources_complete: false, net: null };
  const reportCalls: { account?: string; params: unknown }[] = [];
  let ownerFirst = true;
  fake.rpc.owner_report_summary = (params) => {
    reportCalls.push({ account: fake.user?.id, params });
    if (fake.user?.id !== owner) return { error: { code: '42501', message: 'forbidden' } };
    if (ownerFirst) { ownerFirst = false; return { error: { message: 'network' } }; }
    return summary;
  };
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    await waitFor(() => expect(reportButton()).toBeVisible());
    expect(accessButton()).toBeVisible();
    fireEvent.click(reportButton()!);
    expect(await screen.findByRole('heading', { name: tr('Итоги за период') })).toBeVisible();
    await screen.findByRole('alert');
    expect(screen.queryByText(category)).toBeNull();
    await back();
    fireEvent.click(reportButton()!);
    expect(await screen.findByText(category)).toBeVisible();
    expect(screen.getAllByText(formatGroupedClubAmount(summary.received)).length).toBeGreaterThan(0);
    expect(screen.queryByText(tr('Чистое движение'))).toBeNull();
    const month = screen.getByLabelText(tr('Месяц')) as HTMLSelectElement;
    fireEvent.change(month, { target: { value: '2026-11-01' } });
    await waitFor(() => expect(reportCalls.map(x => x.params)).toEqual([
      { p_from: '2026-12-01', p_to: '2026-12-31' }, { p_from: '2026-12-01', p_to: '2026-12-31' }, { p_from: '2026-11-01', p_to: '2026-11-30' },
    ]));
    await screen.findByText(category);
    await back();
    await openSettings();
    expect(await screen.findByRole('region', { name: tr('Только для владельца') })).toBeVisible();
    await back();

    // Only fake auth events. The new administrator's server authority is not known.
    await auth.change('SIGNED_IN', admin);
    await more();
    await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    await screen.findByRole('heading', { name: tr('Еще') });
    const observed = { reportPending: !!reportButton(), accessPending: !!accessButton(), flagPending: false, reportAfterFailure: false, accessAfterFailure: false, flagAfterFailure: false };
    expect(screen.queryByText(category)).toBeNull();
    // Diagnostic only if a stale owner entry is actually exposed. Synthetic backend still denies.
    if (reportButton()) {
      fireEvent.click(reportButton()!);
      expect(await screen.findByText(tr('Нет доступа к этому разделу.'))).toBeVisible();
      expect(screen.queryByText(category)).toBeNull();
      await back();
    }
    await openSettings();
    observed.flagPending = !!ownerFlag();
    adminRejected = true;
    await act(async () => { for (const reject of waiting.splice(0)) reject(new Error('Synthetic offline')); });
    observed.flagAfterFailure = !!ownerFlag();
    await back();
    await act(async () => {});
    observed.reportAfterFailure = !!reportButton();
    observed.accessAfterFailure = !!accessButton();
    expect(screen.queryByText(category)).toBeNull();
    expect(fake.rpcCalls('owner_report_set_complete')).toEqual([]);
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
    expect(fake.rpcCalls('club_access_set')).toEqual([]);
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
    // No owner capabilities should be presented to an unverified actor, even though backend reads are denied.
    expect(observed).toEqual({ reportPending: false, accessPending: false, flagPending: false, reportAfterFailure: false, accessAfterFailure: false, flagAfterFailure: false });
    expect(reportCalls.every(x => x.account === owner)).toBe(true);
  } finally {
    auth.restore();
  }
});

it.each(['ru', 'en', 'ka'] as Lang[])('#1697: late owner grant cannot reopen owner controls for a different actor after retry (%s)', async lang => {
  setLangForTests(lang);
  fake.user = { id: owner };
  fake.db.users = [owner, admin].map(id => ({ id, club_id: club, is_admin: true, chosen_role: 'parent' }));
  fake.db.clubs = [{ id: club }];
  fake.db.groups = [];
  fake.rpc.my_children = () => [];
  type Grant = { is_owner: boolean; club_ids: string[] };
  const pendingOwner: ((value: Grant) => void)[] = [];
  const pendingAdmin: ((value: Grant) => void)[] = [];
  let ownerReady = false;
  let adminRetry = false;
  fake.rpc.owner_me = () => {
    if (fake.user?.id === owner) return ownerReady ? { is_owner: true, club_ids: [club] }
      : new Promise<Grant>(resolve => pendingOwner.push(resolve));
    if (!adminRetry) return Promise.reject(new Error('Synthetic offline'));
    return new Promise<Grant>(resolve => pendingAdmin.push(resolve));
  };
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    await waitFor(() => expect(pendingOwner.length).toBeGreaterThan(0));
    expect(reportButton()).toBeNull();
    await auth.change('SIGNED_IN', admin);
    await more();
    await act(async () => {});
    expect(reportButton()).toBeNull();
    expect(accessButton()).toBeNull();
    await act(async () => { for (const resolve of pendingOwner.splice(0)) resolve({ is_owner: true, club_ids: [club] }); });
    expect(reportButton()).toBeNull();
    // Retry by leaving and reopening the administration menu. The old owner's response was successful but stale.
    fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: 'Игроки' }));
    adminRetry = true;
    await more();
    await waitFor(() => expect(pendingAdmin.length).toBeGreaterThan(0));
    expect(reportButton()).toBeNull();
    expect(accessButton()).toBeNull();
    await act(async () => { for (const resolve of pendingAdmin.splice(0)) resolve({ is_owner: false, club_ids: [] }); });
    expect(reportButton()).toBeNull();
    expect(accessButton()).toBeNull();
    // Re-entry by a verified owner still works after the denial.
    ownerReady = true;
    await auth.change('SIGNED_IN', owner);
    await more();
    await waitFor(() => expect(reportButton()).toBeVisible());
    expect(accessButton()).toBeVisible();
    expect(fake.rpcCalls('owner_report_summary')).toEqual([]);
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
    expect(fake.rpcCalls('club_access_set')).toEqual([]);
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  } finally {
    auth.restore();
  }
});
