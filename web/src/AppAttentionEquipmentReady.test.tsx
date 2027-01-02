import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { setLangForTests, tr, type Lang } from './i18n';
import { loadSignals } from './screens/Attention';
import { readReadyEquipment } from './lib/equipmentReady';

const adminA = 'synthetic-eq-admin-a', adminB = 'synthetic-eq-admin-b';
const clubA = '11111111-1111-4111-8111-111111111111', clubB = '22222222-2222-4222-8222-222222222222';
const name = 'Synthetic old ready';
const order = (id: string, status = 'ready', extra: Record<string, unknown> = {}) => ({
  id, club_id: clubA, player_id: 'player-' + id, ordered_on: '2026-12-14', total: 160, paid: 60,
  installment: false, number: null, inscription: null, location: 'Synthetic hall', status,
  equipment_order_status_history: [], equipment_order_lines: [{ id: 'line-' + id, kit: 'Synthetic shirt', size: '128', quantity: 1, unit_price: 160 }],
  equipment_issues: [], players: { full_name: 'Synthetic ' + id, groups: { name: 'U10' } }, ...extra,
});
const oldReady = order('old-ready', 'ready', { ordered_on: '2024-01-01', player_id: 'target-player', players: { full_name: name, groups: { name: 'U10' } } });
const hint = order('older-number', 'accepted', { player_id: 'target-player', number: '77', players: { full_name: name, groups: { name: 'U10' } } });
const other = order('Generic only', 'sewing', { number: '88' });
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
  fake.rpc.eq_kit_sizes = () => [{ kit: 'Synthetic shirt', size: '128', sort: 0 }];
  fake.rpc.eq_product_list = () => [];
  fake.db.equipment_catalog = [{ kit: 'Synthetic shirt', price: 160, valid_from: '2026-01-01' }];
  fake.db.equipment_orders = [oldReady, hint, other];
};
const title = () => tr('Экипировка готова к выдаче');
const counter = (n: number) => tr('Заказов к выдаче: {n}', { n });
const more = async () => fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Еще') }));
const row = async () => (await screen.findByText(title())).closest('button')!;
const backToMore = async () => {
  const back = screen.getAllByRole('button', { name: tr('Еще') }).find(e => e.classList.contains('ks-back'));
  expect(back).toBeDefined();
  fireEvent.click(back!);
  await screen.findByRole('heading', { name: tr('Еще') });
};
const generic = async () => fireEvent.click((await screen.findByText('Экипировка', { exact: true })).closest('button')!);
const query = () => screen.getByLabelText(tr('Найти игрока'));
const search = (s: string) => fireEvent.change(query(), { target: { value: s } });
const count = (n: number) => screen.findByText(counter(n));
const noWrites = () => {
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && /^eq_(set|parent_create|parent_edit|parent_cancel|add|edit|delete|issue|unissue|pay|cancel|restore|bundle_confirm)|enqueue|send_notification|auth.verifyOtp/.test(c.name))).toEqual([]);
};

type Read = { actor?: string; filters: [string, unknown][]; columns?: string; options?: { count?: string; head?: boolean }; page?: [number, number]; limit?: number; order: [string, unknown][] };
type Result = { data: unknown; count: number | null; error: { message: string } | null };
const ready = (r: Read) => r.filters.some(([k,v]) => k === 'status' && v === 'ready');
const head = (r: Read) => ready(r) && r.options?.head === true;
const hints = (r: Read) => r.columns === 'id, player_id, number, ordered_on';
const pages = (r: Read) => ready(r) && !!r.page;
function observe(override?: (r: Read) => Result | Promise<Result> | undefined) {
  const actual = supabase.from;
  const reads: Read[] = [];
  const spy = vi.spyOn(supabase, 'from').mockImplementation((table: unknown) => {
    const real = actual(table);
    if (table !== 'equipment_orders') return real;
    const read: Read = { actor: fake.user?.id, filters: [], order: [] };
    const proxy: any = new Proxy(real, { get(target, prop) {
      if (prop === 'then') return (resolve: any, reject: any) => {
        reads.push(read);
        const result = override?.(read);
        return result === undefined ? target.then(resolve, reject) : Promise.resolve(result).then(resolve, reject);
      };
      const value = target[prop];
      if (typeof value !== 'function') return value;
      return (...args: any[]) => {
        if (prop === 'select') { read.columns = args[0]; read.options = args[1]; }
        if (prop === 'eq') read.filters.push([args[0], args[1]]);
        if (prop === 'range') read.page = [args[0], args[1]];
        if (prop === 'limit') read.limit = args[0];
        if (prop === 'order') read.order.push([args[0], args[1]]);
        const next = value.apply(target, args);
        return next === target ? proxy : next;
      };
    } });
    return proxy;
  });
  return { reads, restore: () => spy.mockRestore() };
}
afterEach(() => setLangForTests(null));

it.each(['ru','en','ka'] as Lang[])('#1615 equipment focus: exact detail/hint, Back and ordinary filters (%s)', async lang => {
  setLangForTests(lang);
  seed();
  const obs = observe();
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    expect(within(await row()).getByText('1')).toBeVisible();
    await generic();
    await screen.findByRole('heading', { name: tr('Экипировка') });
    await waitFor(() => expect(screen.getByText(tr('игроков в списке'))).toBeVisible());
    fireEvent.change(screen.getByLabelText(tr('Статус')), { target: { value: 'sewing' } });
    search('Generic only');
    expect(await screen.findByText('Synthetic Generic only')).toBeVisible();
    await backToMore();
    fireEvent.click(await row());
    await count(1);
    expect(query()).toHaveValue('');
    expect(screen.queryByLabelText(tr('Статус'))).toBeNull();
    expect(screen.queryByRole('button', { name: tr('Новый заказ') })).toBeNull();
    expect(screen.queryByRole('button', { name: tr('Скачать CSV') })).toBeNull();
    expect(screen.queryByText('Synthetic Generic only')).toBeNull();
    expect(obs.reads.filter(head).every(r => r.columns === 'id' && r.options?.count === 'exact' && r.filters.length === 1)).toBe(true);
    expect(obs.reads.filter(pages)).toHaveLength(1);
    expect(obs.reads.filter(pages)[0]).toMatchObject({ filters: [['status','ready']], page: [0,199], options: { count:'exact' }, order: [['ordered_on',{ascending:false,nullsFirst:false}], ['id',undefined]] });
    expect(obs.reads.filter(hints)).toEqual([{ actor: adminA, filters: [], order: [['ordered_on',{ascending:false,nullsFirst:false}]], columns: 'id, player_id, number, ordered_on', options: undefined, limit: 500 }]);
    search('old ready');
    const item = screen.getAllByText(name).find(node => node.closest('button.ks-row')) ?? screen.getAllByText(name).find(node => node.closest('details'));
    expect(item).toBeDefined();
    expect(item).toBeVisible();
    fireEvent.click(item!);
    await screen.findByRole('heading', { name });
    expect(await screen.findByRole('button', { name: tr('Подставить номер {knownNumber} из другого заказа игрока', { knownNumber: '77' }) })).toBeVisible();
    expect(screen.getByText(tr('оплачено {x} из {x2}', { x: '60 ₾', x2: '160 ₾' }), { exact: false })).toBeVisible();
    // The existing detail only opens here; never submit or issue a real/synthetic order.
    fireEvent.click(screen.getByRole('button', { name: tr('Назад') }));
    await count(1);
    expect(query()).toHaveValue('old ready');
    await backToMore();
    await generic();
    await waitFor(() => expect(screen.getByLabelText(tr('Статус'))).toHaveValue('sewing'));
    expect(query()).toHaveValue('Generic only');
    expect(await screen.findByText('Synthetic Generic only')).toBeVisible();
    expect(screen.queryByText(counter(1))).toBeNull();
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it('#1615 equipment focus: 501 ready beyond generic 500, only ready details are paginated', async () => {
  setLangForTests('ru');
  seed();
  fake.db.equipment_orders = [
    ...Array.from({ length: 500 }, (_, i) => order('Ready' + String(i).padStart(3, '0'), 'ready', { number: '10' })),
    oldReady, hint, other, order('Cancelled', 'cancelled'), order('Issued', 'issued'),
  ];
  const obs = observe();
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    expect(within(await row()).getByText('501')).toBeVisible();
    fireEvent.click(await row());
    await count(501);
    expect(obs.reads.filter(pages).map(r => r.page)).toEqual([[0,199],[200,399],[400,599]]);
    expect(obs.reads.filter(hints)).toHaveLength(1);
    // Apart from the small hint projection, no ordinary all-orders payload.
    expect(obs.reads.filter(r => !head(r) && !pages(r) && !hints(r))).toEqual([]);
    search('old ready');
    await count(1);
    expect(screen.getAllByText(name).some(node => !!node.closest('details'))).toBe(true);
    expect(screen.queryByText('Synthetic Generic only')).toBeNull();
    expect(screen.queryByText('Synthetic Cancelled')).toBeNull();
    expect(screen.queryByText('Synthetic Issued')).toBeNull();
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it.each(['ru','en','ka'] as Lang[])('#1615: count failure isolated; ready page or hint failure shows no partial list, retry (%s)', async lang => {
  setLangForTests(lang);
  seed();
  let counterFailed = true, listFailed = true, hintsFailed = false;
  const raw = 'Synthetic private column equipment_orders.internal_marker (SQLSTATE 42P01)';
  const failure = { data: null, count: null, error: { message: raw } };
  const genericError = tr('Не удалось выполнить действие. Попробуйте еще раз.');
  const safeFailure = async () => {
    await screen.findByText(tr('Не удалось загрузить заказы'));
    expect(await screen.findByText(genericError)).toBeVisible();
    expect(document.body.textContent).not.toContain('internal_marker');
    expect(document.body.textContent).not.toContain('SQLSTATE');
    expect(screen.queryByText(name)).toBeNull();
  };
  const obs = observe(r => (head(r) && counterFailed) || (pages(r) && listFailed) || (hints(r) && hintsFailed) ? failure : undefined);
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    expect(within(await row()).getByText(tr('Ошибка'))).toBeVisible();
    expect(screen.getByText(tr('Уведомления не дошли'))).toBeVisible();
    counterFailed = false;
    fireEvent.click(await row());
    await waitFor(() => expect(within(screen.getByText(title()).closest('button')!).getByText('1')).toBeVisible());
    fireEvent.click(await row());
    await safeFailure();
    listFailed = false;
    hintsFailed = true;
    fireEvent.click(await screen.findByRole('button', { name: tr('Повторить') }));
    await safeFailure();
    hintsFailed = false;
    fireEvent.click(await screen.findByRole('button', { name: tr('Повторить') }));
    await count(1);
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it('#1615: held prior actor ready rows cannot appear in current club', async () => {
  setLangForTests('ru');
  seed();
  let pending = false;
  let release!: (r: Result) => void;
  const obs = observe(r => {
    if (pages(r) && r.actor === adminA) {
      pending = true;
      return new Promise<Result>(resolve => { release = resolve; });
    }
    return undefined;
  });
  const auth = mockShellAuth();
  try {
    render(<App />);
    await more();
    fireEvent.click(await row());
    await waitFor(() => expect(pending).toBe(true));
    fake.db.equipment_orders = [order('Current B', 'ready', { club_id: clubB, number: '12' })];
    await auth.change('SIGNED_IN', adminB);
    await more();
    fireEvent.click(await row());
    await count(1);
    search('Current B');
    expect(screen.getAllByText('Synthetic Current B').some(node => !!node.closest('details'))).toBe(true);
    await act(async () => { release({ data: [oldReady], count: 1, error: null }); });
    expect(screen.queryByText(name)).toBeNull();
    expect(screen.getAllByText('Synthetic Current B').some(node => !!node.closest('details'))).toBe(true);
    await backToMore();
    await generic();
    expect(screen.getByLabelText(tr('Статус'))).toHaveValue('');
    expect(query()).toHaveValue('');
    noWrites();
  } finally { obs.restore(); auth.restore(); }
});

it.each([null,-1,1.5])('#1615 ready counter malformed %s is not zero', async value => {
  seed();
  const obs = observe(r => head(r) ? { data: null, error: null, count: value } : undefined);
  try {
    const signals = await loadSignals();
    expect(signals.find(s => s.id === 'equipmentReady')).toMatchObject({ count: null, error: tr('Нет данных') });
    expect(signals.find(s => s.id === 'notify')).toMatchObject({ count: 7, error: null });
  } finally { obs.restore(); }
});

it.each(['duplicate','shifted-count','wrong-status','missing-page'] as const)('#1615 exact ready list rejects %s instead of partial rows', async failure => {
  seed();
  const obs = observe(r => {
    if (!pages(r)) return undefined;
    if (r.page?.[0] === 0) return { data: [oldReady], count: 2, error: null };
    return {
      data: failure === 'duplicate' ? [oldReady] : failure === 'wrong-status' ? [hint] : failure === 'missing-page' ? [] : [order('second')],
      count: failure === 'shifted-count' ? 3 : 2, error: null,
    };
  });
  try { await expect(readReadyEquipment(() => true)).rejects.toThrow(); }
  finally { obs.restore(); }
});
