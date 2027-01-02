import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import More from './screens/More';
import { DirtyGuardHost, NavProvider, NavRoot, backStack } from './nav';
import { setLangForTests, tr, type Lang } from './i18n';
import { birthdayPeriod, readUpcomingBirthdays, type BirthdayScope } from './lib/upcomingBirthdays';

const a = 'synthetic-birthday-a', b = 'synthetic-birthday-b';
const clubA = '11111111-1111-4111-8111-111111111111', clubB = '22222222-2222-4222-8222-222222222222';
const fixed = new Date('2026-12-31T20:30:00Z'); // 1 January in Tbilisi
const player = (id: string, birth_date: string | null, extra: Record<string, unknown> = {}) => ({
  id, club_id: clubA, full_name: 'Synthetic ' + id, birth_date, group_id: 'g1', status: 'active', ...extra,
});
const roster = () => [
  player('Today', '2014-01-01'), player('End', '2015-01-07'), player('Before', '2015-12-31'),
  player('After', '2015-01-08'), player('Paused', '2014-01-01', { status: 'paused' }),
  player('Foreign', '2014-01-01', { club_id: clubB }), player('Unknown', null), player('Future', '2027-01-02'),
  player('Leap', '2012-02-29'),
];
const seed = () => {
  fake.user = { id: a };
  fake.db.users = [{ id: a, club_id: clubA, is_admin: true, chosen_role: 'parent' }, { id: b, club_id: clubB, is_admin: true, chosen_role: 'parent' }];
  fake.db.clubs = [{ id: clubA }, { id: clubB }];
  fake.db.groups = [{ id: 'g1', name: 'U10', club_id: clubA, has_subscription: true }];
  fake.db.players = roster();
  fake.rpc.club_currency = () => ({ currency: 'GEL', time_zone: 'Asia/Tbilisi' });
  fake.rpc.my_children = () => [];
  fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
  fake.rpc.notifications_failed_recent = () => 1;
  fake.rpc.attention_debt_summary = () => [{ debtor_count: 0, debt_total: 0 }];
  fake.rpc.missed_trainings_list = () => [];
};
const scope = (): BirthdayScope => ({ uid: a, clubId: clubA, current: () => true, signal: new AbortController().signal });
const title = () => tr('Дни рождения на неделю');
const label = (n: number) => tr('Игроков с днем рождения: {n}', { n });
const periodLabel = () => tr('С {from} по {to} · 7 дней', { from: '01.01.2027', to: '07.01.2027' });
const nav = () => screen.findByRole('navigation', { name: tr('Разделы') });
const more = async () => fireEvent.click(within(await nav()).getByRole('button', { name: tr('Еще') }));
const signal = async () => (await screen.findByText(title(), { exact: true })).closest('button')!;
const count = async (n: number) => expect(await within(await signal()).findByText(String(n), { exact: true })).toBeVisible();
const noWrites = () => {
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && /^(send|enqueue|notify_|payment_add|mark_attendance|auth\.verifyOtp)/.test(c.name) && c.name !== 'notify_prefs_get')).toEqual([]);
};
type Result = { data: unknown; count: number | null; error: unknown };
type Read = { table: string; actor?: string; columns?: string; filters: unknown[][]; order: unknown[][]; range?: number[]; count?: string };
function observe(override?: (r: Read) => Result | Promise<Result> | undefined) {
  const actual = supabase.from;
  const reads: Read[] = [];
  const spy = vi.spyOn(supabase, 'from').mockImplementation((table: unknown) => {
    const real = actual(table);
    if (typeof table !== 'string') return real;
    const read: Read = { table, actor: fake.user?.id, filters: [], order: [] };
    const proxy: any = new Proxy(real, { get(target, prop) {
      if (prop === 'then') return (resolve: any, reject: any) => {
        reads.push(read);
        const result = override?.(read);
        return result === undefined ? target.then(resolve, reject) : Promise.resolve(result).then(resolve, reject);
      };
      const value = target[prop];
      if (typeof value !== 'function') return value;
      return (...args: any[]) => {
        if (prop === 'select') { read.columns = args[0]; read.count = args[1]?.count; }
        if (prop === 'eq' || prop === 'not') read.filters.push([prop, ...args]);
        if (prop === 'order') read.order.push(args);
        if (prop === 'range') read.range = args;
        const next = value.apply(target, args);
        return next === target ? proxy : next;
      };
    } });
    return proxy;
  });
  return { reads, restore: () => spy.mockRestore() };
}
const birthdayRead = (r: Read) => r.table === 'players' && (r.columns === 'id, birth_date' || r.columns === 'id, full_name, birth_date, group_id');
const detailsRead = (r: Read) => birthdayRead(r) && r.columns === 'id, full_name, birth_date, group_id';
const fixedNow = () => new Date(fixed);
afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

it('calendar period follows explicit club zone, year rollover, literal leap day and DST', () => {
  expect(birthdayPeriod(fixed, 'Asia/Tbilisi')).toMatchObject({ start: '2027-01-01', end: '2027-01-07' });
  expect(birthdayPeriod(fixed, 'America/Los_Angeles')).toMatchObject({ start: '2026-12-31', end: '2027-01-06' });
  expect(birthdayPeriod(new Date('2028-02-26T00:00:00Z'), 'Asia/Tbilisi').days.get('02-29')).toBe('2028-02-29');
  expect(birthdayPeriod(new Date('2027-02-26T00:00:00Z'), 'Asia/Tbilisi').days.has('02-29')).toBe(false);
  const dst = birthdayPeriod(new Date('2027-03-27T12:00:00Z'), 'Europe/London');
  expect([dst.start, dst.end, dst.days.size]).toEqual(['2027-03-27', '2027-04-02', 7]);
  expect(() => birthdayPeriod(fixed, 'Invalid/Zone')).toThrow();
  expect(() => birthdayPeriod(new Date('invalid'), 'Asia/Tbilisi')).toThrow();
});

it.each(['ru','en','ka'] as Lang[])('actual App birthday count/list, period, same-club scope and Back (%s)', async lang => {
  setLangForTests(lang);
  vi.setSystemTime(fixed);
  seed();
  const auth = mockShellAuth();
  const obs = observe();
  try {
    render(<App />);
    await more();
    await count(2);
    expect(within(await signal()).getByText(periodLabel())).toBeVisible();
    fireEvent.click(await signal());
    expect(await screen.findByText(label(2))).toBeVisible();
    expect(screen.getByRole('heading', { name: title() })).toBeVisible();
    expect(screen.getByText(periodLabel())).toBeVisible();
    const view = screen.getByRole('main');
    const names = within(view).getAllByText(/^Synthetic /).map(n => n.textContent);
    expect(names).toEqual(['Synthetic Today', 'Synthetic End']);
    expect(within(view).getByText('01.01.2027')).toBeVisible();
    expect(within(view).getByText('07.01.2027')).toBeVisible();
    expect(within(view).queryByText('Synthetic Foreign')).toBeNull();
    expect(obs.reads.filter(birthdayRead).map(r => r.columns)).toContain('id, birth_date');
    expect(obs.reads.filter(detailsRead)).toHaveLength(1);
    expect(obs.reads.filter(birthdayRead).every(r => r.count === 'exact' &&
      JSON.stringify(r.filters) === JSON.stringify([['eq','club_id',clubA],['eq','status','active'],['not','birth_date','is',null]]) &&
      JSON.stringify(r.order) === JSON.stringify([['id']]))).toBe(true);
    expect(obs.reads.filter(r => r.table === 'payments' || r.table === 'subscriptions' || r.table === 'prices')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: tr('Назад') }));
    await screen.findByRole('heading', { name: tr('Еще') });
    await count(2);
    expect(obs.reads.filter(r => birthdayRead(r) && !detailsRead(r)).length).toBeGreaterThanOrEqual(2);
    if (lang === 'ru') {
      fireEvent.click(within(await nav()).getByRole('button', { name: tr('Игроки') }));
      expect(await screen.findByLabelText(tr('Поиск игроков'))).toBeVisible();
      expect(screen.getByRole('heading', { name: tr('Игроки'), level: 1 })).toBeVisible();
      expect(screen.queryByRole('heading', { name: title() })).toBeNull();
      expect(screen.queryByText(label(2))).toBeNull();
    }
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it('count/list beyond 1000 page cap with minimum columns; no null, inactive, future or other-club birthdays', async () => {
  seed();
  fake.db.players = [
    ...Array.from({ length: 1200 }, (_, i) => player('A' + String(i).padStart(4,'0'), '2015-07-10')),
    player('ZZ eligible', '2012-01-05'), player('ZZ eligible2', '2012-01-07'), player('ZNull', null),
    player('ZForeign', '2012-01-05', { club_id: clubB }), player('ZInactive', '2012-01-01', { status: 'inactive' }),
  ];
  const obs = observe();
  try {
    const first = await readUpcomingBirthdays(scope(), false, () => true, fixedNow);
    const second = await readUpcomingBirthdays(scope(), true, () => true, fixedNow);
    expect(first?.rows).toEqual([{ id: 'ZZ eligible', day: '2027-01-05' },{ id: 'ZZ eligible2', day: '2027-01-07' }]);
    expect(second?.rows.map(({ id, day }) => ({ id, day }))).toEqual(first?.rows);
    expect(second?.rows.map(r => r.name)).toEqual(['Synthetic ZZ eligible', 'Synthetic ZZ eligible2']);
    const pages = [[0,199],[200,399],[400,599],[600,799],[800,999],[1000,1199],[1200,1399]];
    expect(obs.reads.filter(r => birthdayRead(r) && !detailsRead(r)).map(r => r.range)).toEqual(pages);
    expect(obs.reads.filter(detailsRead).map(r => r.range)).toEqual(pages);
    noWrites();
  } finally { obs.restore(); }
});

it('Feb29 only on leap year; DST-independent date matching', async () => {
  seed();
  fake.db.players = [player('Leap', '2012-02-29'), player('Ordinary', '2014-03-01')];
  const leap = await readUpcomingBirthdays(scope(), false, () => true, () => new Date('2028-02-26T12:00:00Z'));
  expect(leap?.rows.map(r => r.id)).toEqual(['Leap','Ordinary']);
  const plain = await readUpcomingBirthdays(scope(), false, () => true, () => new Date('2027-02-26T12:00:00Z'));
  expect(plain?.rows.map(r => r.id)).toEqual(['Ordinary']);
});

it.each([undefined, null, 'Invalid/Zone', 'UTC'])('unverified timezone %s cannot read birthdays', async zone => {
  seed();
  fake.rpc.club_currency = () => ({ currency: 'GEL', time_zone: zone });
  const obs = observe();
  try {
    await expect(readUpcomingBirthdays(scope(), false, () => true, fixedNow)).rejects.toThrow();
    expect(obs.reads.filter(birthdayRead)).toEqual([]);
  } finally { obs.restore(); }
});

it('actual App birthday signal error isolated; list page error never shows partial rows and retry rechecks', async () => {
  vi.setSystemTime(fixed);
  seed();
  const auth = mockShellAuth();
  let failList = false;
  const obs = observe(r => detailsRead(r) && failList ? { data: null, count: null, error: { message: 'Synthetic private birthday marker' } } : undefined);
  try {
    render(<App />);
    await nav();
    fake.rpc.club_currency = () => ({ error: { message: 'Synthetic unavailable zone' } });
    await more();
    expect(within(await signal()).getByText(tr('Ошибка'))).toBeVisible();
    expect(await screen.findByText(tr('Уведомления не дошли'))).toBeVisible();
    expect(obs.reads.filter(birthdayRead)).toEqual([]);
    fake.rpc.club_currency = () => ({ currency: 'GEL', time_zone: 'Asia/Tbilisi' });
    fireEvent.click(await signal());
    await waitFor(() => expect(within(screen.getByText(title()).closest('button')!).getByText('2')).toBeVisible());
    failList = true;
    fireEvent.click(await signal());
    expect(await screen.findByText(tr('Не удалось загрузить данные'))).toBeVisible();
    expect(screen.queryByText('Synthetic Today')).toBeNull();
    expect(screen.queryByText('Synthetic private birthday marker')).toBeNull();
    failList = false;
    fireEvent.click(await screen.findByRole('button', { name: tr('Повторить') }));
    expect(await screen.findByText(label(2))).toBeVisible();
    expect(await screen.findByText('Synthetic Today')).toBeVisible();
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it.each(['page-error','duplicate','count-shift','missing-page','bad-date'])('failed/inconsistent roster %s is never a partial result', async kind => {
  seed();
  const first = [player('A','2012-01-01')];
  const obs = observe(r => {
    if (!birthdayRead(r)) return;
    if (r.range?.[0] === 0) return { data: first, count: 2, error: null };
    if (kind === 'page-error') return { data: null, count: null, error: { message: 'Synthetic error' } };
    if (kind === 'duplicate') return { data: first, count: 2, error: null };
    if (kind === 'count-shift') return { data: [player('B','2012-01-02')], count: 3, error: null };
    if (kind === 'missing-page') return { data: [], count: 2, error: null };
    return { data: [player('B','2012-02-30')], count: 2, error: null };
  });
  try {
    await expect(readUpcomingBirthdays(scope(), true, () => true, fixedNow)).rejects.toThrow();
    expect(obs.reads.filter(birthdayRead)).toHaveLength(2);
  } finally { obs.restore(); }
});

it.each(['club','role','zone','midnight'])('authority/period changed during read (%s) fails closed', async kind => {
  seed();
  let changed = false;
  const obs = observe(r => {
    if (!birthdayRead(r)) return;
    changed = true;
    if (kind === 'club') fake.db.users[0].club_id = clubB;
    if (kind === 'role') fake.db.users[0].is_admin = false;
    if (kind === 'zone') fake.rpc.club_currency = () => ({ currency: 'GEL', time_zone: 'America/Los_Angeles' });
    return { data: [player('A','2012-01-01')], count: 1, error: null };
  });
  try {
    await expect(readUpcomingBirthdays(scope(), true, () => true,
      () => kind === 'midnight' && changed ? new Date('2027-01-01T20:30:00Z') : fixedNow())).rejects.toThrow();
  } finally { obs.restore(); }
});

it.each(['count','detail'])('held previous actor %s response cannot leak into new club or reopen a stale route', async mode => {
  vi.setSystemTime(fixed);
  seed();
  const auth = mockShellAuth();
  let release!: (r: Result) => void;
  let held = false;
  const obs = observe(r => {
    if (birthdayRead(r) && r.actor === a && (mode === 'detail' ? detailsRead(r) : !detailsRead(r))) {
      held = true;
      return new Promise<Result>(resolve => { release = resolve; });
    }
  });
  try {
    render(<App />);
    await more();
    if (mode === 'detail') { await count(2); fireEvent.click(await signal()); }
    await waitFor(() => expect(held).toBe(true));
    fake.db.players = [player('Current B','2014-01-02',{ club_id: clubB, group_id: null })];
    await auth.change('SIGNED_IN', b);
    await more();
    await count(1);
    fireEvent.click(await signal());
    expect(await screen.findByText('Synthetic Current B')).toBeVisible();
    await act(async () => release({ data: [player('Previous A','2014-01-01')], count: 1, error: null }));
    expect(screen.queryByText('Synthetic Previous A')).toBeNull();
    expect(screen.getByText(label(1))).toBeVisible();
    expect(screen.getByText('Synthetic Current B')).toBeVisible();
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it.each(['actor','club','role','empty-club'])('unverified staff %s stops before reading players', async kind => {
  seed();
  const s = scope();
  if (kind === 'actor') fake.user = { id: b };
  if (kind === 'club') fake.db.users[0].club_id = clubB;
  if (kind === 'role') fake.db.users[0].is_admin = false;
  if (kind === 'empty-club') s.clubId = null;
  const obs = observe();
  try {
    await expect(readUpcomingBirthdays(s, true, () => true, fixedNow)).rejects.toThrow();
    expect(obs.reads.filter(birthdayRead)).toEqual([]);
  } finally { obs.restore(); }
});

it('fresh list can legitimately become empty after a positive count without borrowing the prior count', async () => {
  vi.setSystemTime(fixed);
  seed();
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    await count(2);
    fake.db.players = [player('Outside','2014-07-02')];
    fireEvent.click(await signal());
    expect(await screen.findByText(label(0))).toBeVisible();
    expect(await screen.findByText(tr('В этот период нет дней рождения'))).toBeVisible();
    expect(screen.queryByText('Synthetic Today')).toBeNull();
    noWrites();
  } finally { auth.restore(); }
});

// Exercise the actual More navigation without App boot or real Telegram network.
// No username sync is involved; reject/record any unexpected fetch before it can go out.
it.each([false, true])('shared managed Back in a synthetic Telegram shell (BackButton=%s)', async native => {
  vi.setSystemTime(fixed);
  seed();
  const handlers = new Set<() => void>();
  const back = { show: vi.fn(), hide: vi.fn(), onClick: (cb: () => void) => { handlers.add(cb); }, offClick: (cb: () => void) => { handlers.delete(cb); } };
  vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic', ready() {}, expand() {}, themeParams: {}, ...(native ? { BackButton: back } : {}) } });
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('Unexpected synthetic fetch')));
  const user = scope();
  const app = render(<NavProvider initial="more"><NavRoot root="more">
    <More groups={[]} bar={[]} onMenuChanged={() => {}} previewClubId={clubA}
      clubEventActor={{ id: user.uid, current: user.current, signal: user.signal }} />
  </NavRoot><DirtyGuardHost /></NavProvider>);
  try {
    const base = backStack().size();
    await count(2);
    fireEvent.click(await signal());
    await screen.findByText(label(2));
    await waitFor(() => expect(backStack().size()).toBe(base + 1));
    if (native) {
      expect(screen.queryByRole('button', { name: tr('Назад') })).toBeNull();
      expect(handlers.size).toBe(1);
      await act(async () => { [...handlers][0](); });
    } else {
      fireEvent.click(screen.getByRole('button', { name: tr('Назад') }));
    }
    await screen.findByRole('heading', { name: tr('Еще') });
    await count(2);
    expect(backStack().size()).toBe(base);
    expect(fetch).not.toHaveBeenCalled();
    noWrites();
  } finally {
    app.unmount();
    fetch.mockRestore();
    vi.unstubAllGlobals();
  }
});
