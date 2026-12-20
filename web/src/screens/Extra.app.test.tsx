import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from '../App';
import { fake, supabase } from '../test/fakeSupabase';

const A = { id: 'a', label: 'Зал А', date: '2020-01-02', player: 'p1', name: 'Синтетика Альфа' };
const B = { id: 'b', label: 'Зал Б', date: '2020-01-03', player: 'p2', name: 'Синтетика Бета' };
const C = { id: 'c', label: 'Пустой зал', date: '2020-01-04', player: 'p3', name: 'Синтетика Гамма' };
const booking = (s: typeof A, name = s.name) => ({
  session_id: s.id, player_id: s.player, paid: true, paid_amount: 20, method: 'Наличные', attended: true, players: { full_name: name },
});
function seed() {
  fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null }];
  fake.db.extra_bookings = [booking(A), booking(B)];
  fake.db.extra_sessions = [A, B, C].map(s => ({ id: s.id, starts_on: s.date, amount: 20, place: s.label, extra_bookings: fake.db.extra_bookings.filter(b => b.session_id === s.id) }));
}
const state = (ids: string[]) => ({
  readable: ids, manageable: ids, rows: [],
  payments: fake.db.extra_bookings.filter(b => ids.includes(b.session_id)).map(b => ({ session_id: b.session_id, player_id: b.player_id, paid: false, paid_amount: null, method: null })),
});
const deferred = () => {
  let release!: (x: unknown) => void;
  const promise = new Promise(resolve => { release = resolve; });
  return { release, promise };
};
const more = async () => within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Еще' });
async function openPast() {
  fireEvent.click(await more());
  fireEvent.click(await screen.findByRole('button', { name: /^Дополнительные/ }));
  fireEvent.click(await screen.findByRole('tab', { name: 'Прошедшие' }));
}
const open = async (s: typeof A) => fireEvent.click(await screen.findByRole('button', { name: new RegExp(s.label) }));
async function expectReadOnly() {
  expect(screen.queryByText('Не оплачено')).not.toBeInTheDocument();
  expect(screen.queryByText('20 ₾ · Наличные')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Отметить оплату|Отменить оплату|Закрыть без оплаты|Снять закрытие|Убрать/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Был(а)' })).not.toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Удалить тренировку' })).toBeDisabled();
}

describe('#1312: Еще → Дополнительные → Прошедшие', () => {
  it('cached names display first, fresh roster replaces them before the slow 0351 RPC; only RPC controls payment', async () => {
    seed();
    const payment = deferred();
    fake.rpc.service_waive_state = ({ p_include_details, p_session_ids }) => p_include_details ? payment.promise : state(p_session_ids);
    render(<App />);
    await openPast();
    const roster = fake.hold('extra_bookings');
    await open(A);
    expect(await screen.findByText(A.name)).toBeInTheDocument();
    expect(screen.getByText('Загружаем список участников…')).toBeInTheDocument();
    await expectReadOnly();
    fake.db.extra_bookings[0] = booking(A, 'Актуальное имя Альфа');
    await act(async () => roster.release());
    expect(await screen.findByText('Актуальное имя Альфа')).toBeInTheDocument();
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    expect(screen.getByText('Проверяем статусы оплаты…')).toBeInTheDocument();
    await expectReadOnly();
    await act(async () => payment.release(state(['a'])));
    expect(await screen.findByText('Не оплачено')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Был(а)', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Закрыть без оплаты' })).toBeEnabled();
  });

  it('a roster failure discards speculative names; payment failure retains confirmed names; retry reconciles both', async () => {
    seed();
    let failPayment = false;
    fake.rpc.service_waive_state = ({ p_include_details, p_session_ids }) =>
      p_include_details && failPayment ? Promise.reject(new Error('synthetic payment error')) : state(p_session_ids);
    render(<App />);
    await openPast();
    fake.rejectsNext.extra_bookings = 'synthetic roster error';
    await open(A);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось обновить список участников');
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    await expectReadOnly();
    failPayment = true;
    fake.db.extra_bookings[0] = booking(A, 'Имя после повтора');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Статус оплаты недоступен');
    expect(screen.getByText('Имя после повтора')).toBeInTheDocument();
    await expectReadOnly();
    failPayment = false;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: 'Закрыть без оплаты' })).toBeEnabled();
  });

  it.each([
    ['42501', false],
    ['PGRST301', false],
    ['PGRST302', true],
    ['PGRST303', true],
    ['session outside readable scope', false],
  ] as const)('scoped denial (%s, current roster already read: %s) hides names and rejects late results', async (denied, rosterFirst) => {
    seed();
    const payment = deferred();
    fake.rpc.service_waive_state = ({ p_include_details, p_session_ids }) =>
      p_include_details ? payment.promise : state(p_session_ids);
    render(<App />);
    await openPast();
    const roster = fake.hold('extra_bookings');
    await open(A);
    expect(await screen.findByText(A.name)).toBeInTheDocument();
    if (rosterFirst) {
      await act(async () => roster.release());
      expect(await screen.findByText('Проверяем статусы оплаты…')).toBeInTheDocument();
    }
    await act(async () => payment.release(denied === 'session outside readable scope'
      ? { readable: [], manageable: [], rows: [], payments: [] }
      : { error: { code: denied, message: 'synthetic authorization denial' } }));
    expect(await screen.findByText('Нет доступа к списку участников')).toBeInTheDocument();
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    if (!rosterFirst) await act(async () => roster.release());
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отметить оплату' })).not.toBeInTheDocument();
  });

  it.each([401, 403])('HTTP %s on the scoped RPC denies access even without a recognised error code', async status => {
    seed();
    const payment = deferred();
    const rpc = supabase.rpc;
    vi.spyOn(supabase, 'rpc').mockImplementation((name: unknown, args?: unknown) => {
      const details = typeof args === 'object' && args !== null && 'p_include_details' in args && args.p_include_details === true;
      return name === 'service_waive_state' && details ? payment.promise : rpc(name, args);
    });
    fake.rpc.service_waive_state = ({ p_session_ids }) => state(p_session_ids);
    render(<App />);
    await openPast();
    const roster = fake.hold('extra_bookings');
    await open(A);
    expect(await screen.findByText(A.name)).toBeInTheDocument();
    // Even a missing-function-looking payload isn't pre-0351 fallback under 401/403.
    await act(async () => payment.release({ status, data: null, error: {
      code: 'PGRST202', message: 'Could not find the function public.service_waive_state(p_kind, p_session_ids)',
    } }));
    expect(await screen.findByText('Нет доступа к списку участников')).toBeInTheDocument();
    await act(async () => roster.release());
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
  });

  it('a JWT denial from the roster stays denied even when payment succeeded', async () => {
    seed();
    fake.rpc.service_waive_state = ({ p_session_ids }) => state(p_session_ids);
    render(<App />);
    await openPast();
    const roster = fake.hold('extra_bookings');
    await open(A);
    expect(await screen.findByText(A.name)).toBeInTheDocument();
    const expired = { error: { code: 'PGRST301', message: 'JWT expired' } };
    await act(async () => roster.release(expired));
    expect(await screen.findByText('Нет доступа к списку участников')).toBeInTheDocument();
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отметить оплату' })).not.toBeInTheDocument();
  });

  it('an auth denial on the sessions list prevents any cached roster being reopened', async () => {
    seed();
    let denyList = false;
    fake.rpc.service_waive_state = ({ p_include_details, p_session_ids }) => !p_include_details && denyList
      ? { error: { code: 'PGRST301', message: 'JWT expired' } } : state(p_session_ids);
    render(<App />);
    await openPast();
    await open(A);
    expect(await screen.findByText(A.name)).toBeInTheDocument();
    denyList = true;
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByText('Не удалось загрузить тренировки')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Зал А/ })).not.toBeInTheDocument();
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
  });

  it('no premature empty message; pre-0351 legacy paid fields unlock only after both reads', async () => {
    seed();
    const emptyRoster = fake.hold('extra_bookings');
    render(<App />);
    await openPast();
    await open(C);
    expect(await screen.findByText('Загружаем список участников…')).toBeInTheDocument();
    expect(screen.queryByText('Пока никого.')).not.toBeInTheDocument();
    await act(async () => emptyRoster.release());
    expect(await screen.findByText('Пока никого.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    const oldServer = deferred();
    fake.rpc.service_waive_state = ({ p_include_details }) => p_include_details ? oldServer.promise : ({
      error: { code: 'PGRST202', message: 'Could not find the function public.service_waive_state(p_kind, p_session_ids)' },
    });
    await open(A);
    expect(await screen.findByText(A.name)).toBeInTheDocument();
    await expectReadOnly();
    await act(async () => oldServer.release({ error: { code: 'PGRST202', message: 'Could not find the function public.service_waive_state(p_kind, p_session_ids)' } }));
    expect(await screen.findByRole('button', { name: 'Отменить оплату' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Закрыть без оплаты' })).not.toBeInTheDocument();
  });

  it('a response after Back never puts the old roster or its actions in another session', async () => {
    seed();
    const oldPayment = deferred();
    fake.rpc.service_waive_state = ({ p_include_details, p_session_ids }) =>
      p_include_details && p_session_ids[0] === A.id ? oldPayment.promise : state(p_session_ids);
    render(<App />);
    await openPast();
    const oldRoster = fake.hold('extra_bookings');
    await open(A);
    expect(await screen.findByText(A.name)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await open(B);
    expect(await screen.findByText(B.name)).toBeInTheDocument();
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    await act(async () => { oldRoster.release(); oldPayment.release(state([A.id])); });
    expect(screen.getByText(B.name)).toBeInTheDocument();
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Закрыть без оплаты' })).toHaveLength(1);
  });

  it('an account change on the admin route unmounts all local names; stale reads never repopulate it', async () => {
    seed();
    type Callback = (event: string, session: { user: { id: string } } | null) => void;
    const callbacks = new Set<Callback>();
    const auth = supabase.auth as typeof supabase.auth & {
      onAuthStateChange?: (cb: Callback) => { data: { subscription: { unsubscribe: () => void } } };
    };
    auth.onAuthStateChange = (cb: Callback) => {
      callbacks.add(cb);
      queueMicrotask(() => { if (callbacks.has(cb)) cb('INITIAL_SESSION', fake.user ? { user: fake.user } : null); });
      return { data: { subscription: { unsubscribe: () => { callbacks.delete(cb); } } } };
    };
    try {
      const oldPayment = deferred();
      fake.rpc.service_waive_state = ({ p_include_details, p_session_ids }) => p_include_details ? oldPayment.promise : state(p_session_ids);
      render(<App />);
      await openPast();
      const oldRoster = fake.hold('extra_bookings');
      await open(A);
      expect(await screen.findByText(A.name)).toBeInTheDocument();
      fake.user = { id: 'second-account' };
      await act(async () => { for (const cb of callbacks) cb('SIGNED_IN', { user: fake.user! }); });
      expect(await screen.findByRole('heading', { name: 'Профиль недоступен' })).toBeInTheDocument();
      expect(screen.queryByText(A.name)).not.toBeInTheDocument();
      await act(async () => { oldRoster.release(); oldPayment.release(state([A.id])); });
      expect(screen.queryByText(A.name)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Отметить оплату' })).not.toBeInTheDocument();
      expect(fake.rpcCalls('extra_set_paid')).toHaveLength(0);
    } finally {
      delete auth.onAuthStateChange;
    }
  });

  it('non-admin preference does not mount the admin roster or request its statuses', async () => {
    seed();
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    render(<App />);
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Разделы' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Еще' })).not.toBeInTheDocument();
    expect(screen.queryByText(A.name)).not.toBeInTheDocument();
    expect(fake.rpcCalls('service_waive_state')).toHaveLength(0);
  });
});
