import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { loadSignals } from './screens/Attention';
import { setLangForTests, tr, type Lang } from './i18n';

const adminA = 'synthetic-trial-admin-a';
const adminB = 'synthetic-trial-admin-b';
const clubA = '11111111-1111-4111-8111-111111111111';
const clubB = '22222222-2222-4222-8222-222222222222';
const title = () => tr('После пробной ждут решения');
const lead = (id: string, status = 'trial', stage = 'present', club_id = clubA) => ({
  id, club_id, status, stage, revision: 0, full_name: 'Synthetic ' + id, birth_year: null,
  phone: null, username: null, parent_name: null, created_at: '2026-12-01T12:00:00Z',
  updated_at: '2026-12-01T12:00:00Z', starts_at: '2026-12-10T12:00:00Z',
  note: null, source: 'app', instructions: null,
});
const seed = () => {
  fake.user = { id: adminA };
  fake.db.users = [
    { id: adminA, club_id: clubA, is_admin: true, chosen_role: 'parent' },
    { id: adminB, club_id: clubB, is_admin: true, chosen_role: 'parent' },
  ];
  fake.db.clubs = [{ id: clubA }, { id: clubB }];
  fake.db.groups = [];
  fake.rpc.my_children = () => [];
  fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
  fake.rpc.notifications_failed_recent = () => 7;
  fake.rpc.attention_debt_summary = () => [{ debtor_count: 0, debt_total: 0 }];
  fake.rpc.missed_trainings_list = () => [];
};
const more = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Еще') }));
const row = async () => (await screen.findByText(title())).closest('button')!;
const back = async () => {
  const button = screen.getAllByRole('button', { name: tr('Еще') }).find(e => e.classList.contains('ks-back'));
  expect(button).toBeDefined();
  fireEvent.click(button!);
  await screen.findByRole('heading', { name: tr('Еще') });
};
const stage = () => screen.getByLabelText(tr('Этап заявки'));
const count = (n: number) => screen.findByText(tr('Найдено заявок: {n}', { n }));
const noWrites = () => {
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.rpcCalls('trial_move')).toEqual([]);
  expect(fake.rpcCalls('lead_set_status')).toEqual([]);
  expect(fake.rpcCalls('auth.verifyOtp')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && /enqueue|broadcast|send_notification/.test(c.name))).toEqual([]);
};

// Test-only observation/response seam: data comes from fakeSupabase, not a real RLS test.
// Observe exact predicates and pagination; override only specified synthetic responses.
type Read = { actor?: string; filters: [string, unknown][]; options?: { count?: string; head?: boolean }; page?: [number, number] };
type Result = { data: unknown; count: number | null; error: { message: string } | null };
const decision = (r: Read) => r.options?.head === true &&
  r.filters.some(([k,v]) => k === 'status' && v === 'trial') &&
  r.filters.some(([k,v]) => k === 'stage' && v === 'present');
function observe(override?: (r: Read) => Result | Promise<Result> | undefined) {
  const actual = supabase.from;
  const reads: Read[] = [];
  const spy = vi.spyOn(supabase, 'from').mockImplementation((table: unknown) => {
    const query = actual(table);
    if (table !== 'trials') return query;
    const read: Read = { actor: fake.user?.id, filters: [] };
    const proxy: any = new Proxy(query, { get(target, prop) {
      if (prop === 'then') return (resolve: any, reject: any) => {
        reads.push(read);
        const result = override?.(read);
        return result === undefined ? target.then(resolve, reject) : Promise.resolve(result).then(resolve, reject);
      };
      const value = target[prop];
      if (typeof value !== 'function') return value;
      return (...args: any[]) => {
        if (prop === 'select') read.options = args[1];
        if (prop === 'eq') read.filters.push([args[0], args[1]]);
        if (prop === 'range') read.page = [args[0], args[1]];
        const next = value.apply(target, args);
        return next === target ? proxy : next;
      };
    } });
    return proxy;
  });
  return { reads, restore: () => spy.mockRestore() };
}
afterEach(() => setLangForTests(null));

it.each([null, -1, 1.5])('#1615: invalid exact count %s is an error, not zero', async value => {
  setLangForTests('ru');
  seed();
  const obs = observe(r => decision(r) ? { data: null, count: value, error: null } : undefined);
  try {
    const signals = await loadSignals();
    expect(signals.find(s => s.id === 'trialDecision')).toMatchObject({ count: null, error: tr('Нет данных') });
    expect(signals.find(s => s.id === 'notify')).toMatchObject({ count: 7, error: null });
    noWrites();
  } finally { obs.restore(); }
});


it.each(['ru', 'en', 'ka'] as Lang[])('#1615: decision counter and exact paginated list; generic entry resets stage (%s)', async lang => {
  setLangForTests(lang);
  seed();
  fake.db.trials = [
    ...Array.from({ length: 205 }, (_, i) => lead('P' + String(i).padStart(3, '0'))),
    lead('Accepted', 'trial', 'accepted'), lead('Absent', 'trial', 'absent'),
    lead('Future', 'trial', 'confirmed'), lead('Legacy', 'trial', 'initial'),
    lead('Inconsistent', 'contacted', 'present'), lead('Joined', 'joined', 'present'),
    lead('New', 'new', 'initial'),
  ];
  const obs = observe();
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    const target = await row();
    expect(within(target).getByText('205')).toBeVisible();
    expect(within(target).getByText(tr('Пробная состоялась. Решите, что дальше.'))).toBeVisible();
    expect(obs.reads.filter(decision)).toEqual([{
      actor: adminA, filters: [['status', 'trial'], ['stage', 'present']], options: { count: 'exact', head: true },
    }]);
    fireEvent.click(target);
    await count(205);
    expect(stage()).toHaveValue('present');
    expect(within(stage()).getByRole('option', { name: title() + ' · 205' })).toBeInTheDocument();
    expect(obs.reads.filter(r => r.page).map(r => r.page)).toEqual([[0,199], [200,399]]);
    expect(screen.getByText('Synthetic P000')).toBeVisible();
    expect(screen.queryByText('Synthetic Accepted')).toBeNull();
    expect(screen.queryByText('Synthetic Inconsistent')).toBeNull();
    fireEvent.change(screen.getByLabelText(tr('Найти заявку')), { target: { value: 'P204' } });
    await count(1);
    expect(screen.getByText('Synthetic P204')).toBeVisible();
    await back();
    // Static SECTIONS labels are initialized before the per-test language.
    fireEvent.click(await screen.findByRole('button', { name: /^Заявки / }));
    await count(211);
    expect(stage()).toHaveValue('');
    expect(screen.getByText('Synthetic Accepted')).toBeVisible();
    expect(screen.getByText('Synthetic Inconsistent')).toBeVisible();
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it.each(['ru','en','ka'] as Lang[])('#1615: one failed source preserves other signals; retry and list failure preserve exact route (%s)', async lang => {
  setLangForTests(lang);
  seed();
  fake.db.trials = [lead('Awaiting'), lead('New', 'new', 'initial')];
  let counterFailure = true, pageFailure = true;
  const failure = { data: null, count: null, error: { message: 'Synthetic read failure' } };
  const obs = observe(r => decision(r) && counterFailure ? failure : r.page && pageFailure ? failure : undefined);
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    const target = await row();
    expect(within(target).getByText(tr('Ошибка'))).toBeVisible();
    expect(screen.getByText(tr('Новые заявки'))).toBeVisible();
    expect(screen.getByText(tr('Уведомления не дошли'))).toBeVisible();
    counterFailure = false;
    fireEvent.click(target);
    await waitFor(() => expect(within(screen.getByText(title()).closest('button')!).getByText('1')).toBeVisible());
    fireEvent.click(await row());
    await screen.findByText(tr('Не удалось загрузить заявки'));
    expect(screen.queryByText('Synthetic Awaiting')).toBeNull();
    pageFailure = false;
    fireEvent.click(await screen.findByRole('button', { name: tr('Повторить') }));
    await count(1);
    expect(stage()).toHaveValue('present');
    expect(screen.getByText('Synthetic Awaiting')).toBeVisible();
    expect(screen.queryByText('Synthetic New')).toBeNull();
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it.each(['ru','en','ka'] as Lang[])('#1615: delayed old actor counter cannot reopen stale stage or rows (%s)', async lang => {
  setLangForTests(lang);
  seed();
  fake.db.trials = [lead('Old-A')];
  let release!: (res: Result) => void;
  let pending = false;
  const obs = observe(r => {
    if (!decision(r) || r.actor !== adminA) return undefined;
    pending = true;
    return new Promise<Result>(resolve => { release = resolve; });
  });
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    await waitFor(() => expect(pending).toBe(true));
    // Switch synthetic backend response scope with the actor. RLS already belongs to the server.
    fake.db.trials = [lead('Current-B', 'new', 'initial', clubB)];
    await auth.change('SIGNED_IN', adminB);
    await more();
    await screen.findByText(tr('Новые заявки'));
    expect(screen.queryByText(title())).toBeNull();
    await act(async () => { release({ data: null, count: 19, error: null }); });
    expect(screen.queryByText(title())).toBeNull();
    fireEvent.click(await screen.findByText(tr('Новые заявки')));
    await count(1);
    expect(stage()).toHaveValue('');
    expect(screen.getByText('Synthetic Current-B')).toBeVisible();
    expect(screen.queryByText('Synthetic Old-A')).toBeNull();
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});


it('#1615: stale filtered list after actor switch cannot display old rows or stage', async () => {
  setLangForTests('ru');
  seed();
  fake.db.trials = [lead('Old-only')];
  let release!: (res: Result) => void;
  let pending = false;
  const obs = observe(r => {
    if (!r.page || r.actor !== adminA) return undefined;
    pending = true;
    return new Promise<Result>(resolve => { release = resolve; });
  });
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    fireEvent.click(await row());
    await waitFor(() => expect(pending).toBe(true));
    fake.db.trials = [lead('Current-only', 'new', 'initial', clubB)];
    await auth.change('SIGNED_IN', adminB);
    await more();
    fireEvent.click(await screen.findByText(tr('Новые заявки')));
    await count(1);
    expect(stage()).toHaveValue('');
    await act(async () => { release({ data: [lead('Old-only')], count: 1, error: null }); });
    expect(screen.getByText('Synthetic Current-only')).toBeVisible();
    expect(screen.queryByText('Synthetic Old-only')).toBeNull();
    expect(stage()).toHaveValue('');
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});
