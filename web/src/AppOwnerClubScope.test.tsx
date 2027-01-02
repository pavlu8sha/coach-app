import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { setLangForTests, tr, type Lang } from './i18n';
import { saveSnapshot, STORAGE_VERSION } from './nav/storage';

const clubA = '11111111-1111-4111-8111-111111111111';
const clubB = '22222222-2222-4222-8222-222222222222';
const account = 'synthetic-owner-a-admin-b';
const reportCategory = 'Synthetic owned A expense';
const menuRow = (text: string) => screen.queryByRole('button', { name: new RegExp('^' + tr(text) + ' ') });
const report = () => menuRow('Итоги за период');
const ownerFlag = () => screen.queryByRole('region', { name: tr('Только для владельца') });
const more = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Еще') }));
const backToMore = async () => {
  const button = screen.getAllByRole('button', { name: tr('Еще') }).find(b => b.classList.contains('ks-back'));
  expect(button).toBeDefined();
  fireEvent.click(button!);
  await screen.findByRole('heading', { name: tr('Еще') });
};
const back = () => fireEvent.click(screen.getByRole('button', { name: tr('Назад') }));
const openSettings = async () => {
  // SECTIONS is initialized before the per-test language setting.
  fireEvent.click(await screen.findByRole('button', { name: /^Настройки клуба/ }));
  await screen.findByRole('region', { name: tr('Уведомления') });
};
const seed = (club: string) => {
  fake.db.users = [{ id: account, club_id: club, is_admin: true, chosen_role: 'parent' }];
  fake.db.clubs = [{ id: clubA }, { id: clubB }];
  fake.db.groups = [];
  fake.db.club_settings = [{ club_id: clubA, key: 'equipment.parent_order', scope: '', value: 'on' }, { club_id: clubB, key: 'equipment.parent_order', scope: '', value: 'off' }];
  fake.rpc.my_children = () => [];
  fake.db.camps = [{ id: 'synthetic-camp-' + club, club_id: club, name: 'Synthetic camp ' + club, location: null, starts_on: '2027-01-02', ends_on: '2027-01-09', booking_fee: 0, active: true, capacity: null }];
  fake.db.camp_tariffs = []; fake.db.camp_participants = [];
  const ev = { id: 'synthetic-event-' + club, club_id: club, name: 'Synthetic event ' + club, starts_on: '2026-12-15', starts_time: null, place: null, base_price: 12, signup_deadline: null, capacity: null, status: 'active', finance: { counted: 0, debt: 0, overpay: 0 } };
  fake.rpc.club_event_list = () => [ev];
  fake.rpc.club_event_get = () => ev; // 0211: get explicitly returns club_id
  fake.rpc.club_event_participants_list = () => [];
};
const openCamp = async (club: string) => {
  fireEvent.click(await screen.findByRole('button', { name: /^Сборы / }));
  fireEvent.click(await screen.findByText('Synthetic camp ' + club));
  await screen.findByRole('tab', { name: tr('Участники') });
};
const openEventFinance = async (club: string) => {
  fireEvent.click(await screen.findByRole('button', { name: /^Мероприятия / }));
  fireEvent.click(await screen.findByText('Synthetic event ' + club));
  fireEvent.click(await screen.findByRole('tab', { name: tr('Финансы') }));
  expect(await screen.findByText(tr('Принято: {x}', { x: '0 ₾' }))).toBeVisible();
};
const noWrites = () => {
  for (const rpc of ['club_setting_write', 'club_access_set', 'club_export_begin', 'owner_budget_line_save', 'owner_budget_line_archive', 'owner_expense_link', 'owner_expense_unlink', 'owner_report_set_complete']) expect(fake.rpcCalls(rpc)).toEqual([]);
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
};

afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

it.each(['ru', 'en', 'ka'] as Lang[])('#1698: owner A can report on own grant but cannot operate owner controls for club B (%s)', async lang => {
  setLangForTests(lang);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00Z'));
  fake.user = { id: account };
  seed(clubB);
  fake.rpc.owner_me = () => ({ is_owner: true, club_ids: [clubA] });
  fake.rpc.owner_report_summary = () => ({ received: 314, expenses: 92, salary_paid: 111, salary_accrued: 119, salary_balance_end: 8, expenses_by_category: [{ name: reportCategory, total_sum: 92 }], sources_complete: false, net: null });
  fake.rpc.owner_event_budget = ({ p_id }) => p_id.endsWith(clubA) ? { has_budget: false, planned_income: 0, planned_expense: 0, fact_income: 0, fact_expense: 0, fact_expense_no_line: 0, result_plan: 0, result_fact: 0, lines: [], expenses: [] } : { error: { code: '42501', message: 'forbidden' } };
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    // Owner's grant report still uses the server's own-grant contract, not the currently administered club.
    await waitFor(() => expect(report()).toBeVisible());
    const observed = { access: !!menuRow('Доступ'), export: !!menuRow('Выгрузка данных'), flag: false, campBudget: false, eventBudgetRequest: false };
    fireEvent.click(report()!);
    expect(await screen.findByText(reportCategory)).toBeVisible();
    expect(fake.rpcCalls('owner_report_summary')).toEqual([{ p_from: '2026-12-01', p_to: '2026-12-31' }]);
    await backToMore();
    await openSettings();
    observed.flag = !!ownerFlag();
    // Other administrator settings remain available; this is visibility, not an attempted change.
    expect(screen.getByRole('region', { name: tr('Уведомления') })).toBeVisible();
    await backToMore();
    await openCamp(clubB);
    await act(async () => {});
    observed.campBudget = !!screen.queryByRole('tab', { name: tr('Бюджет') });
    back();
    await screen.findByRole('heading', { name: tr('Сборы') });
    await backToMore();
    await openEventFinance(clubB);
    await act(async () => {});
    observed.eventBudgetRequest = fake.rpcCalls('owner_event_budget').length !== 0;
    noWrites();
    expect(observed).toEqual({ access: false, export: false, flag: false, campBudget: false, eventBudgetRequest: false });

    // Same fake account, verified new entry to its actually owned club. No real auth or club mutation.
    await auth.change('SIGNED_OUT', null);
    seed(clubA);
    await auth.change('SIGNED_IN', account);
    await more();
    await waitFor(() => expect(report()).toBeVisible());
    expect(menuRow('Доступ')).toBeVisible();
    expect(menuRow('Выгрузка данных')).toBeVisible();
    await openSettings();
    const flag = await screen.findByRole('region', { name: tr('Только для владельца') });
    expect(within(flag).getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await backToMore();
    await openCamp(clubA);
    fireEvent.click(await screen.findByRole('tab', { name: tr('Бюджет') }));
    await waitFor(() => expect(fake.rpcCalls('owner_event_budget')).toEqual([{ p_kind: 'camp', p_id: 'synthetic-camp-' + clubA }]));
    back();
    await screen.findByRole('heading', { name: tr('Сборы') });
    await backToMore();
    await openEventFinance(clubA);
    await waitFor(() => expect(fake.rpcCalls('owner_event_budget')).toEqual([{ p_kind: 'camp', p_id: 'synthetic-camp-' + clubA }, { p_kind: 'event', p_id: 'synthetic-event-' + clubA }]));
    noWrites();
    expect(fake.rpcCalls('auth.verifyOtp')).toEqual([]);
  } finally { auth.restore(); }
});

const invalidClubLists: { label: string; value: unknown }[] = [
  { label: 'absent', value: undefined }, { label: 'scalar', value: clubA },
  { label: 'mixed number', value: [clubA, 17] }, { label: 'empty', value: [] },
  { label: 'mixed blank', value: [clubA, ''] }, { label: 'mixed garbage', value: [clubA, 'garbage'] },
];
it.each((['ru', 'en', 'ka'] as Lang[]).flatMap(lang => invalidClubLists.map(test => ({ lang, ...test }))))(
  '#1698: $label club_ids cannot retain current-club controls ($lang)', async ({ lang, value }) => {
    setLangForTests(lang);
    fake.user = { id: account };
    seed(clubA);
    let response: { is_owner: true; club_ids?: unknown } = { is_owner: true, club_ids: [clubA] };
    fake.rpc.owner_me = () => response;
    const auth = mockShellAuth();
    try {
      render(<App />);
      await more();
      await waitFor(() => expect(menuRow('Доступ')).toBeVisible());
      expect(menuRow('Выгрузка данных')).toBeVisible();
      await openSettings();
      expect(await screen.findByRole('region', { name: tr('Только для владельца') })).toBeVisible();

      // Every malformed response gets its own real App entry: even a previous
      // verified grant must not authorize current-club controls after reentry.
      response = value === undefined ? { is_owner: true } : { is_owner: true, club_ids: value };
      await auth.change('SIGNED_OUT', null);
      await auth.change('SIGNED_IN', account);
      await more();
      await waitFor(() => expect(report()).toBeVisible());
      expect(menuRow('Доступ')).toBeNull();
      expect(menuRow('Выгрузка данных')).toBeNull();
      await openSettings();
      expect(ownerFlag()).toBeNull();
      noWrites();
      expect(fake.rpcCalls('owner_report_summary')).toEqual([]);
    } finally { auth.restore(); }
  },
);

it.each(['ru', 'en', 'ka'] as Lang[])('#1698: sole-club fallback is verified and old fallback cannot authorize a new actor (%s)', async lang => {
  setLangForTests(lang);
  fake.user = { id: account };
  seed(clubA);
  const other = 'synthetic-ordinary-admin';
  fake.db.users = [{ id: account, club_id: null, is_admin: true, chosen_role: 'parent' }, { id: other, club_id: null, is_admin: true, chosen_role: 'parent' }];
  fake.db.clubs = [{ id: clubA }]; // my_club() permits this legacy sole-club case
  fake.rpc.owner_me = () => ({ is_owner: true, club_ids: [clubA] });
  const held: ((value: unknown) => void)[] = [];
  const heldOther: ((value: unknown) => void)[] = [];
  let resolved = false;
  fake.rpc.club_event_current_club = () => fake.user?.id === other
    ? new Promise(resolve => heldOther.push(resolve))
    : resolved ? clubA : new Promise(resolve => held.push(resolve));
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    await waitFor(() => expect(report()).toBeVisible());
    expect(held.length).toBeGreaterThan(0);
    expect(menuRow('Доступ')).toBeNull();
    expect(menuRow('Выгрузка данных')).toBeNull();
    resolved = true;
    await act(async () => { for (const resolve of held.splice(0)) resolve(clubA); });
    await waitFor(() => expect(menuRow('Доступ')).toBeVisible());
    expect(menuRow('Выгрузка данных')).toBeVisible();
    await openSettings();
    expect(await screen.findByRole('region', { name: tr('Только для владельца') })).toBeVisible();

    // A fresh unresolved legacy entry, followed by a different actor. No real auth or club change.
    await auth.change('SIGNED_OUT', null);
    resolved = false;
    await auth.change('SIGNED_IN', account);
    await more();
    await waitFor(() => expect(report()).toBeVisible());
    expect(held.length).toBeGreaterThan(0);
    expect(menuRow('Доступ')).toBeNull();
    fake.db.clubs = [{ id: clubA }, { id: clubB }]; // another actor has no verified current club
    await auth.change('SIGNED_IN', other);
    await more();
    await waitFor(() => expect(report()).toBeVisible());
    expect(heldOther.length).toBeGreaterThan(0);
    await act(async () => { for (const resolve of held.splice(0)) resolve(clubA); });
    expect(menuRow('Доступ')).toBeNull();
    expect(menuRow('Выгрузка данных')).toBeNull();
    await act(async () => { for (const resolve of heldOther.splice(0)) resolve({ error: { message: 'Synthetic network failure' } }); });
    expect(menuRow('Доступ')).toBeNull();
    expect(menuRow('Выгрузка данных')).toBeNull();
    expect(report()).toBeVisible();
    noWrites();
  } finally { auth.restore(); }
});

// An inaccessible restored section must not trap the owner in the catalogue.
it.each((['ru', 'en', 'ka'] as Lang[]).flatMap(lang => ['owner-access', 'owner-export'].map(id => ({ lang, id }))))(
  '#1698: restored denied $id does not block own report ($lang)', async ({ lang, id }) => {
    setLangForTests(lang);
    fake.user = { id: account };
    seed(clubB);
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: [clubA] });
    fake.rpc.owner_report_summary = () => ({ received: 314, expenses: 92, salary_paid: 111, salary_accrued: 119, salary_balance_end: 8, expenses_by_category: [{ name: reportCategory, total_sum: 92 }], sources_complete: false, net: null });
    saveSnapshot(account, 'real', { v: STORAGE_VERSION, day: '2027-01-01', active: 'more', stacks: { more: [{ screen: 'more', params: {}, ui: {}, scrollY: 0 }, { screen: 'section', params: { id }, ui: {}, scrollY: 0 }] } });
    render(<App />);
    await waitFor(() => expect(report()).toBeVisible());
    expect(menuRow('Доступ')).toBeNull();
    expect(menuRow('Выгрузка данных')).toBeNull();
    fireEvent.click(report()!);
    expect(await screen.findByText(reportCategory)).toBeVisible();
    expect(fake.rpcCalls('owner_report_summary')).toHaveLength(1);
    expect(fake.rpcCalls('club_access_list')).toEqual([]);
    await backToMore();
    expect(report()).toBeVisible();
    noWrites();
  },
);

it.each(['ru', 'en', 'ka'] as Lang[])('#1698: valid restored access survives pending owner authorization (%s)', async lang => {
  setLangForTests(lang);
  fake.user = { id: account };
  seed(clubA);
  const pending: ((value: unknown) => void)[] = [];
  let ready = false;
  fake.rpc.owner_me = () => ready ? { is_owner: true, club_ids: [clubA] } : new Promise(resolve => pending.push(resolve));
  const listPending: ((value: unknown) => void)[] = [];
  fake.rpc.club_access_list = () => new Promise(resolve => listPending.push(resolve));
  saveSnapshot(account, 'real', { v: STORAGE_VERSION, day: '2027-01-01', active: 'more', stacks: { more: [{ screen: 'more', params: {}, ui: {}, scrollY: 0 }, { screen: 'section', params: { id: 'owner-access' }, ui: {}, scrollY: 0 }] } });
  render(<App />);
  await screen.findByRole('heading', { name: tr('Еще') });
  await waitFor(() => expect(pending.length).toBeGreaterThan(0));
  expect(fake.rpcCalls('club_access_list')).toEqual([]);
  ready = true;
  await act(async () => { for (const resolve of pending.splice(0)) resolve({ is_owner: true, club_ids: [clubA] }); });
  await waitFor(() => expect(fake.rpcCalls('club_access_list')).toEqual([{ p_q: null }]));
  expect(listPending).toHaveLength(1);
  expect(screen.queryByRole('textbox', { name: tr('Найти человека') })).toBeNull();
  await act(async () => { listPending[0]({ people: [], locations: [] }); });
  // Loading and the finished page have the same title. Re-query until the
  // actual loaded screen and its unique search control are both rendered.
  await waitFor(() => {
    expect(screen.getByRole('heading', { name: tr('Доступ') })).toBeVisible();
    expect(screen.getByRole('textbox', { name: tr('Найти человека') })).toBeVisible();
    expect(screen.queryByRole('heading', { name: tr('Еще') })).toBeNull();
    expect(fake.rpcCalls('club_access_list')).toEqual([{ p_q: null }]);
  });
  await backToMore();
  expect(menuRow('Доступ')).toBeVisible();
  noWrites();
});
