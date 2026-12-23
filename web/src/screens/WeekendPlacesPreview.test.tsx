import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, it, expect, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import App from '../App';
import Individual from './Individual';
const sample = { club_id:'club-a', weekend_start:'2026-12-19', weekend_end:'2026-12-20', notify_enabled:true, enabled_count:3, unset_only_count:2, slots:[{starts_at:'2026-12-20T12:30:00',direction:'goalkeeper',free:1}] };
beforeEach(() => { fake.db.users = [{ id: 'u', is_admin: true, chosen_role: 'parent', club_id: 'club-a' }]; });
async function open() {
  fireEvent.click(await screen.findByRole('tab',{name:'Места на выходных'}));
  return screen.getByRole('button',{name:'Проверить свободные места'});
}
it('проверяет места вручную; без отправки или вызова первой волны, группы родителей показаны отдельно', async () => {
  fake.rpc.booking_weekend_preview=()=>sample;
  const pending = fake.hold('individual_sessions');
  render(<Individual previewClubId="club-a" />);
  expect(screen.getByRole('status', { name: 'Загрузка' })).toBeVisible();
  const btn=await open();
  expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
  fireEvent.click(btn);
  expect(await screen.findByText(/Вратарская · 20.12.2026 12:30 · Свободных мест: 1/)).toBeVisible();
  expect(screen.getByText('Родителей с включенной настройкой: 3')).toBeVisible();
  expect(screen.getByText('Родителей без сохраненного выбора: 2')).toBeVisible();
  expect(screen.queryByRole('button',{name:/отправить/i})).toBeNull();
  expect(fake.rpcCalls('first_wave_friday')).toHaveLength(0);
  expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
  await act(async () => pending.release({ error: { message: 'overdue list load' } }));
  expect(screen.queryByText('Не удалось загрузить занятия')).not.toBeInTheDocument();
  expect(screen.getByText('Родителей с включенной настройкой: 3')).toBeVisible();
});
it('обновление читает свежие места; ошибка не оставляет устаревших чисел',async()=>{
  let n=0; fake.rpc.booking_weekend_preview=()=>++n===1?sample:{error:{message:'forbidden'}};
  render(<Individual previewClubId="club-a" />);
  await screen.findByText('Занятий нет');
  const btn=await open();fireEvent.click(btn); await screen.findByText('Родителей с включенной настройкой: 3');
  expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
  expect(screen.queryByText('Занятий нет')).not.toBeInTheDocument();
  fireEvent.click(btn);expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/Свободных мест: 1/)).toBeNull();
});
it('явно показывает отсутствие мест и выключенный режим без получателей',async()=>{
  fake.rpc.booking_weekend_preview=()=>({...sample,notify_enabled:false,slots:[],enabled_count:0,unset_only_count:0});
  render(<Individual previewClubId="club-a" />);
  await screen.findByText('Занятий нет');
  const btn=await open();fireEvent.click(btn);expect(await screen.findByText('Нет мест для общей рассылки.')).toBeVisible();
  expect(screen.getByText('Уведомления о записи выключены в клубе.')).toBeVisible();
  expect(screen.queryByText(/Родителей без сохраненного выбора/)).toBeNull();
});

it('на прежней базе не показывает выдуманную сводку и не мешает открыть список', async () => {
  fake.rpc.booking_weekend_preview = () => ({ error: { code: 'PGRST202', message: 'missing RPC' } });
  render(<Individual previewClubId="club-a" />);
  const btn=await open(); fireEvent.click(btn);
  expect(await screen.findByRole('alert')).toHaveTextContent('Предпросмотр мест пока недоступен. Попробуйте позже.');
  expect(screen.queryByText(/Родителей с включенной настройкой/)).not.toBeInTheDocument();
  expect(fake.rpcCalls('first_wave_friday')).toHaveLength(0);
  fireEvent.click(screen.getByRole('tab', {name:'Предстоящие'}));
  expect(await screen.findByText('Занятий нет')).toBeVisible();
});

it('не принимает поврежденный ответ с невозможным числом родителей', async () => {
  fake.rpc.booking_weekend_preview=()=>({...sample,enabled_count:-1});
  render(<Individual previewClubId="club-a" />);
  const btn=await open(); fireEvent.click(btn);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
});
it('не показывает ответ прежнему пользователю после смены аккаунта', async () => {
  let finish!: (value: typeof sample) => void;
  fake.rpc.booking_weekend_preview=()=>new Promise<typeof sample>(resolve=>{finish=resolve;});
  render(<Individual previewClubId="club-a" />);
  const btn=await open(); fireEvent.click(btn);
  await waitFor(() => expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(1));
  fake.user={id:'other'};
  await act(async () => finish(sample));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
});

function deferred<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>(resolve => { release = resolve; });
  return { promise, release };
}

it('принимает оба дня выходных, правильные направления и граничную вместимость', async () => {
  fake.rpc.booking_weekend_preview = () => ({ ...sample, slots: [
    { direction: 'ind_sat', starts_at: '2026-12-19T00:00:00', free: 100 },
    { direction: 'ind_sun', starts_at: '2026-12-20T23:59:59.999999', free: 1 },
    sample.slots[0],
  ] });
  render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  expect(await screen.findByText(/Индивидуальная · 19.12.2026 00:00 · Свободных мест: 100/)).toBeVisible();
  expect(screen.getByText(/Индивидуальная · 20.12.2026 23:59 · Свободных мест: 1/)).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each([
  ['invalid Gregorian date', { ...sample, weekend_start: '2026-02-31', weekend_end: '2026-03-01' }],
  ['not Saturday/Sunday', { ...sample, weekend_start: '2026-12-18', weekend_end: '2026-12-19' }],
  ['not consecutive', { ...sample, weekend_end: '2026-12-27' }],
  ['invalid time', { ...sample, slots: [{ ...sample.slots[0], starts_at: '2026-12-20T24:99:00' }] }],
  ['wrong weekday', { ...sample, slots: [{ ...sample.slots[0], direction: 'ind_sat' }] }],
  ['invalid direction type', { ...sample, slots: [{ ...sample.slots[0], direction: ['goalkeeper'] }] }],
  ['invalid capacity', { ...sample, slots: [{ ...sample.slots[0], free: 101 }] }],
  ['zero capacity', { ...sample, slots: [{ ...sample.slots[0], free: 0 }] }],
  ['unexpected recipient data', { ...sample, user_id: 'synthetic-id' }],
  ['unexpected slot data', { ...sample, slots: [{ ...sample.slots[0], player_id: 'synthetic-id' }] }],
])('не показывает некорректную сводку: %s', async (_reason, response) => {
  fake.rpc.booking_weekend_preview = () => response;
  render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
  expect(screen.queryByText(/synthetic-id/)).toBeNull();
});

it('отклоняет несовпадающего владельца сессии до вызова предпросмотра', async () => {
  fake.rpc.booking_weekend_preview = () => sample;
  vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({ data: { session: { user: { id: 'other' }, access_token: 'synthetic-other' } }, error: null });
  render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
});

it('не вызывает RPC если getUser отвергает именно закрепленный токен', async () => {
  fake.rpc.booking_weekend_preview = () => sample;
  const checkUser = vi.spyOn(supabase.auth, 'getUser').mockImplementation(async (token?: unknown) => ({
    data: { user: token ? { id: 'other' } : fake.user }, error: null,
  }));
  render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(checkUser).toHaveBeenCalledWith('test-token');
  expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
});

it('игнорирует старое чтение сессии после A → B → A и допускает новое ручное чтение', async () => {
  const auth = mockShellAuth();
  try {
    const pending = deferred<{ data: { session: { user: { id: string }; access_token: string } }; error: null }>();
    const getSession = vi.spyOn(supabase.auth, 'getSession').mockReturnValueOnce(pending.promise);
    fake.rpc.booking_weekend_preview = () => sample;
    render(<Individual previewClubId="club-a" />);
    const btn = await open();
    fireEvent.click(btn);
    await waitFor(() => expect(getSession).toHaveBeenCalledTimes(1));
    await auth.change('SIGNED_IN', 'other');
    await auth.change('SIGNED_IN', 'u');
    await act(async () => pending.release({ data: { session: { user: { id: 'u' }, access_token: 'old-test-token' } }, error: null }));
    expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    expect(await screen.findByText('Родителей с включенной настройкой: 3')).toBeVisible();
  } finally { auth.restore(); }
});

it('закрепляет проверенный токен, отменяет старый сигнал при A → B → A и не перезаписывает новый ответ', async () => {
  const auth = mockShellAuth();
  try {
    const pending = deferred<typeof sample>();
    const headers: string[][] = [];
    const signals: AbortSignal[] = [];
    const rpc = supabase.rpc.bind(supabase);
    vi.spyOn(supabase, 'rpc').mockImplementation((name: unknown, args?: unknown) => {
      const builder = rpc(name, args);
      if (name !== 'booking_weekend_preview') return builder;
      const header = builder.setHeader.bind(builder);
      const signal = builder.abortSignal.bind(builder);
      builder.setHeader = (key: string, value: string) => { headers.push([key, value]); return header(key, value); };
      builder.abortSignal = (value: AbortSignal) => { signals.push(value); return signal(value); };
      return builder;
    });
    let attempts = 0;
    fake.rpc.booking_weekend_preview = () => ++attempts === 1 ? pending.promise : { ...sample, enabled_count: 9 };
    render(<Individual previewClubId="club-a" />);
    const btn = await open(); fireEvent.click(btn);
    await waitFor(() => expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(1));
    expect(headers).toEqual([['Authorization', 'Bearer test-token']]);
    expect(signals[0].aborted).toBe(false);
    await auth.change('SIGNED_IN', 'other');
    expect(signals[0].aborted).toBe(true);
    await auth.change('SIGNED_IN', 'u');
    fireEvent.click(btn);
    expect(await screen.findByText('Родителей с включенной настройкой: 9')).toBeVisible();
    expect(signals[1]).not.toBe(signals[0]);
    expect(signals[1].aborted).toBe(false);
    await act(async () => pending.release(sample));
    expect(screen.queryByText('Родителей с включенной настройкой: 3')).toBeNull();
    expect(screen.getByText('Родителей с включенной настройкой: 9')).toBeVisible();
  } finally { auth.restore(); }
});

it('реальный вход администратора через Еще не переносит отложенный предпросмотр в кабинет родителя', async () => {
  const auth = mockShellAuth();
  try {
    fake.user = { id: 'u' };
    fake.db.users = [
      { id: 'u', is_admin: true, chosen_role: 'parent', club_id: 'club-a' },
      { id: 'other', is_admin: false, chosen_role: 'parent', club_id: 'club-b' },
    ];
    fake.db.clubs = [{ id: 'club-a', name: 'Demo A' }, { id: 'club-b', name: 'Demo B' }];
    fake.db.player_guardians = [{ user_id: 'other', players: { id: 'child-b', full_name: 'Игрок Б' } }];
    const pending = deferred<typeof sample>();
    fake.rpc.booking_weekend_preview = () => pending.promise;
    render(<App />);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Еще' }));
    fireEvent.click(await screen.findByText('Индивидуальные', { exact: true }));
    fireEvent.click(await open());
    await waitFor(() => expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(1));
    await auth.change('SIGNED_IN', 'other');
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Оплата' })).toBeInTheDocument());
    await act(async () => pending.release(sample));
    expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Места на выходных' })).toBeNull();
    expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(1);
  } finally { auth.restore(); }
});

it('не вызывает RPC при неподтвержденном клубе оболочки', async () => {
  fake.rpc.booking_weekend_preview=()=>sample;
  render(<Individual previewClubId={null} />);
  fireEvent.click(await open());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
});

it('изменение клуба того же пользователя до нажатия требует нового входа и не отправляет RPC', async () => {
  fake.db.users[0].club_id='club-b';
  fake.rpc.booking_weekend_preview=()=>sample;
  render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
});

it('отклоняет даже структурно правильный ответ без аттестации клуба', async () => {
  const unscoped: Partial<typeof sample> = { ...sample };
  delete unscoped.club_id;
  fake.rpc.booking_weekend_preview=()=>unscoped;
  render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(fake.rpcCalls('booking_weekend_preview')).toEqual([{p_club:'club-a'}]);
  expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
});

it('реальный маршрут Еще: тот же UID при A → B → A не видит промежуточную сводку B', async () => {
  const auth=mockShellAuth();
  try {
    fake.db.clubs=[{id:'club-a', name:'Demo A'},{id:'club-b', name:'Demo B'}];
    const pending=deferred<typeof sample>();
    fake.rpc.booking_weekend_preview=()=>pending.promise;
    render(<App />);
    fireEvent.click(within(await screen.findByRole('navigation',{name:'Разделы'})).getByRole('button',{name:'Еще'}));
    fireEvent.click(await screen.findByText('Индивидуальные',{exact:true}));
    fireEvent.click(await open());
    await waitFor(()=>expect(fake.rpcCalls('booking_weekend_preview')).toEqual([{p_club:'club-a'}]));
    // Simulate a buggy/malicious intermediary returning B's summary, while the profile
    // already transitioned back to A. Both separate profile checks can agree on A.
    fake.db.users[0].club_id='club-b';
    const foreign={...sample,club_id:'club-b',enabled_count:99};
    fake.db.users[0].club_id='club-a';
    await act(async()=>pending.release(foreign));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
    expect(screen.queryByText(/Свободных мест: 1/)).toBeNull();
    expect(fake.rpcCalls('first_wave_friday')).toHaveLength(0);
  } finally {auth.restore();}
});

it('проверяет живой клуб после ответа и скрывает сводку после смены клуба оболочки', async () => {
  const pending=deferred<typeof sample>();
  fake.rpc.booking_weekend_preview=()=>pending.promise;
  const view=render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  await waitFor(()=>expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(1));
  fake.db.users[0].club_id='club-b';
  await act(async()=>pending.release(sample));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
  fake.db.users[0].club_id='club-a';
  fake.rpc.booking_weekend_preview=()=>sample;
  fireEvent.click(screen.getByRole('button',{name:'Проверить свободные места'}));
  expect(await screen.findByText('Родителей с включенной настройкой: 3')).toBeVisible();
  view.rerender(<Individual previewClubId="club-b"/>);
  expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
});

it('реальный маршрут Еще: отзыв прав админа в том же клубе очищает задержанный ответ и блокирует новый запрос', async () => {
  const auth = mockShellAuth();
  try {
    fake.user = { id: 'u' };
    fake.db.clubs = [{ id: 'club-a', name: 'Demo A' }];
    const pending = deferred<typeof sample>();
    let reads = 0;
    fake.rpc.booking_weekend_preview = () => ++reads === 1 ? sample : pending.promise;
    render(<App />);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Еще' }));
    fireEvent.click(await screen.findByText('Индивидуальные', { exact: true }));
    const btn = await open();
    fireEvent.click(btn);
    expect(await screen.findByText('Родителей с включенной настройкой: 3')).toBeVisible();
    fireEvent.click(btn);
    await waitFor(() => expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(2));
    expect(screen.queryByText('Родителей с включенной настройкой: 3')).toBeNull();
    // The shell and exact verified user still belong to A, but the owner has revoked
    // the administrator grant while the already authorized response was in flight.
    fake.db.users[0].is_admin = false;
    await act(async () => pending.release({ ...sample, enabled_count: 9 }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
    expect(screen.queryByText(/Свободных мест: 1/)).toBeNull();
    // Even an old mounted admin route must not issue a new RPC.
    fireEvent.click(btn);
    await screen.findByRole('alert');
    expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(2);
    expect(screen.queryByText(/Родителей с включенной настройкой/)).toBeNull();
  } finally { auth.restore(); }
});
