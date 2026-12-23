import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { createShellActor } from '../lib/shellActor';
import { DiaryActorScope } from '../lib/diaryAuthorization';
import App from '../App';
import { CampDiary, DiaryFamily, OwnerDiaryEntry, DiaryLinks } from './CampDiary';
import { NavProvider, useNavScope } from '../nav';
import { useMemo, type ReactNode } from 'react';
function Scoped({ children, actor = 'coach' }: { children: ReactNode; actor?: string }) {
  const ready = useNavScope(actor + ':real');
  const scope = useMemo(() => {
    const shell = createShellActor();
    shell.confirm(actor, 0);
    return { actor: shell, epoch: 0, enabled: true };
  }, [actor]);
  return ready ? <DiaryActorScope.Provider value={scope}>{children}</DiaryActorScope.Provider> : null;
}
function withScope(children: ReactNode, actor = 'coach') {
  return <NavProvider initial="home"><Scoped actor={actor}>{children}</Scoped></NavProvider>;
}
function renderScoped(children: ReactNode) {
  fake.user = { id: 'coach' };
  return render(withScope(children));
}

const book = {
  role: 'coach',
  version: 0,
  warnings: null,
  phase: 'draft',
  revision: 7,
  name: 'Camp',
  me: 'coach',
  start: '2025-01-02',
  end: '2025-01-03',
  people: [{ id: 'p', name: 'Test Player' }],
  categories: [{ id: 'c', name: 'Дисциплина', enabled: true }],
  staff: [],
  units: [],
  moves: [],
  ranking: [],
  presence: [{ day: '2025-01-03', participant: 'p', present: true }],
  marks: [],
  authors: {},
  history: [],
};
const openTab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

it('shows load errors, retries and protects the same operation on lost response', async () => {
  let first = true;
  fake.rpc.camp_diary_read = () => {
    if (first) {
      first = false;
      return { error: { message: 'offline' } };
    }
    return book;
  };
  const write = vi
    .fn()
    .mockReturnValueOnce({ error: { message: 'offline' } })
    .mockReturnValue(8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  await click('Повторить');
  await click('5');
  await click('Повторить');
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[0][0]).toEqual(write.mock.calls[1][0]);
  expect(write.mock.calls[0][0]).toMatchObject({
    expected: 7,
    op: 'score',
    payload: { day: '2025-01-03', author: 'coach', subject: 'p', value: 5 },
  });
  expect(screen.queryByText('Настройки')).toBeNull();
});
it('Д3: отказ «diary changed» просит обновить и не повторяется сам', async () => {
  fake.rpc.camp_diary_read = () => book;
  const write = vi.fn(() => ({ error: { message: 'diary changed' } }));
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await click('Test Player');
  await click('Не был');
  expect(await screen.findByRole('alert')).toHaveTextContent('Дневник изменился');
  await click('Обновить');
  expect(write).toHaveBeenCalledTimes(1);
});
it('owner confirms publication for the entire camp', async () => {
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', warnings: { missing_scores: 2, below_threshold: 1, unmarked_attendance: 3 } });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await openTab('Итоги');
  await click('Опубликовать');
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByText('Опубликовать').at(-1)!);
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'publish', expected: 7, payload: { acknowledge_warnings: true } })));
});
it('switches siblings without showing ranks or staff', async () => {
  fake.rpc.camp_diary_family = () => ({
    started: true,
    version: 1,
    children: [
      {
        id: '1',
        name: 'First',
        results: [{ name: 'Test', value: 4, place: 2, author: 'Private', qualified: true, days: [] }],
      },
      { id: '2', name: 'Second', results: [] },
    ],
  });
  renderScoped(<DiaryFamily cid="camp" />);
  expect(await screen.findByText('4.0')).toBeInTheDocument();
  expect(screen.queryByText(/Private/)).toBeNull();
  await click('Second');
  expect(screen.queryByText('4.0')).toBeNull();
});

it('never renders provisional scores or comparison values even if a stale server supplies them', async () => {
  fake.rpc.camp_diary_family = () => ({ started: true, version: 0, children: [{ id: 'p', name: 'Own', results: [{ name: 'Secret draft score', value: 4, average: 2.1, best: 4.9 }] }] });
  renderScoped(<DiaryFamily cid="camp" />);
  expect(await screen.findByRole('heading', { name: 'Own' })).toBeInTheDocument();
  expect(screen.getAllByText('Итоги еще не опубликованы').length).toBeGreaterThan(0);
  expect(screen.queryByText(/Secret draft score/)).toBeNull();
});
it('calendar route only displays the selected participant and hides cohort values', async () => {
  fake.rpc.camp_diary_family = () => ({ started: true, version: 2, children: [
    { id: '1', name: 'First', results: [{ name: 'First score', value: 4, qualified: true, days: [], average: 2.1, best: 4.9 }] },
    { id: '2', name: 'Second', results: [{ name: 'Second score', value: 3, qualified: true, days: [] }] },
  ] });
  renderScoped(<DiaryFamily cid="camp" participant="1" />);
  expect(await screen.findByText('First score')).toBeInTheDocument();
  expect(screen.getByText('4.0')).toBeInTheDocument();
  expect(screen.queryByText('Second')).toBeNull();
  expect(screen.queryByText(/2.1|4.9/)).toBeNull();
});
it('owner launcher needs both owner capability and an authorized owner camp', async () => {
  fake.rpc.owner_me = () => ({ is_owner: true });
  fake.rpc.camp_diary_list = () => [{ id: 'camp', name: 'Admin camp', role: 'admin' }];
  const open = vi.fn();
  renderScoped(<OwnerDiaryEntry onOpen={open} />);
  await waitFor(() => expect(fake.rpcCalls('camp_diary_list').length).toBeGreaterThan(0));
  expect(screen.queryByRole('button', { name: 'Дневник сборов' })).toBeNull();
  fake.rpc.camp_diary_list = () => [{ id: 'camp', name: 'Owner camp', role: 'owner' }];
  act(() => window.dispatchEvent(new Event('focus')));
  await click('Дневник сборов');
  expect(open).toHaveBeenCalledTimes(1);
});
it('owner-only list and direct camp entry never accept ordinary admin role', async () => {
  fake.rpc.owner_me = () => ({ is_owner: true });
  fake.rpc.camp_diary_list = () => [
    { id: 'owner', name: 'Owner camp', role: 'owner' }, { id: 'admin', name: 'Admin camp', role: 'admin' }
  ];
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'admin' });
  renderScoped(<><DiaryLinks ownerOnly /><CampDiary cid="admin" ownerOnly /></>);
  expect(await screen.findByRole('button', { name: 'Дневник сборов · Owner camp' })).toBeInTheDocument();
  expect(screen.queryByText('Дневник сборов · Admin camp')).toBeNull();
  expect(await screen.findByText('Нет доступа к дневнику')).toBeInTheDocument();
  expect(screen.queryByText('Test Player')).toBeNull();
});
it('scope or camp change clears previous sensitive data and rejects late response', async () => {
  fake.rpc.camp_diary_read = () => book;
  const view = renderScoped(<CampDiary cid="old" />);
  expect(await screen.findByText('Test Player')).toBeInTheDocument();
  let release!: (v: unknown) => void;
  fake.rpc.camp_diary_read = () => new Promise(resolve => { release = resolve; });
  view.rerender(withScope(<CampDiary cid="new" />));
  expect(screen.queryByText('Test Player')).toBeNull();
  await waitFor(() => expect(release).toBeDefined());
  fake.user = { id: 'other' };
  fake.rpc.camp_diary_read = () => ({ ...book, me: 'other', name: 'New camp', people: [] });
  view.rerender(withScope(<CampDiary cid="third" />, 'other'));
  await act(async () => release(book));
  expect(screen.queryByText('Test Player')).toBeNull();
  expect(await screen.findByText(/New camp/)).toBeInTheDocument();
});
it('withdrawn owner capability clears the old camp and blocks writes', async () => {
  fake.rpc.owner_me = () => ({ is_owner: true });
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', warnings: { missing_scores: 1, below_threshold: 1, unmarked_attendance: 1 } });
  const write = vi.fn();
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" ownerOnly />);
  expect(await screen.findByText('Test Player')).toBeInTheDocument();
  fake.rpc.owner_me = () => ({ is_owner: false });
  act(() => window.dispatchEvent(new Event('focus')));
  expect(await screen.findByText('Нет доступа к дневнику')).toBeInTheDocument();
  expect(screen.queryByText('Test Player')).toBeNull();
  expect(write).not.toHaveBeenCalled();
});

it('stale publish confirmation cannot write after a refresh changes revision', async () => {
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', warnings: { missing_scores: 1, below_threshold: 1, unmarked_attendance: 0 } });
  const write = vi.fn();
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await openTab('Итоги');
  await click('Опубликовать');
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', revision: 8, warnings: { missing_scores: 2, below_threshold: 1, unmarked_attendance: 0 } });
  act(() => window.dispatchEvent(new Event('focus')));
  await waitFor(() => expect(fake.rpcCalls('camp_diary_read').length).toBeGreaterThan(1));
  const staleConfirm = screen.queryAllByText('Опубликовать').at(-1);
  if (staleConfirm && screen.queryByText('Опубликовать итоги всего сбора?')) fireEvent.click(staleConfirm);
  expect(write).not.toHaveBeenCalled();
});
it('staff list renders only server returned camps and routes exact authorized id', async () => {
  fake.rpc.camp_diary_list = () => [{ id: 'assigned', name: 'Assigned camp', role: 'coach' }];
  const open = vi.fn();
  renderScoped(<DiaryLinks onOpen={open} />);
  await click('Дневник сборов · Assigned camp');
  expect(open).toHaveBeenCalledWith('assigned');
});

function held<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>(resolve => { release = resolve; });
  return { promise, release };
}

function captureDiaryBuilders() {
  const rpc = supabase.rpc.bind(supabase);
  const requests: { name: string; headers: string[][]; signal?: AbortSignal }[] = [];
  vi.spyOn(supabase, 'rpc').mockImplementation((name: unknown, args: unknown) => {
    const builder = rpc(name, args);
    if (typeof name !== 'string' || (name !== 'owner_me' && !name.startsWith('camp_diary_'))) return builder;
    const entry: { name: string; headers: string[][]; signal?: AbortSignal } = { name, headers: [] };
    requests.push(entry);
    const header = builder.setHeader.bind(builder), signal = builder.abortSignal.bind(builder);
    builder.setHeader = (key: string, value: string) => { entry.headers.push([key, value]); return header(key, value); };
    builder.abortSignal = (value: AbortSignal) => { entry.signal = value; return signal(value); };
    return builder;
  });
  return requests;
}

it('verifies exact session token and binds read and write to the same actor; unmount aborts the in-flight write', async () => {
  fake.rpc.camp_diary_read = () => book;
  const response = held<number>();
  fake.rpc.camp_diary_write = () => response.promise;
  const getUser = vi.spyOn(supabase.auth, 'getUser');
  const builders = captureDiaryBuilders();
  const view = renderScoped(<CampDiary cid="camp" />);
  await screen.findByText('Test Player');
  await click('5');
  await waitFor(() => expect(fake.rpcCalls('camp_diary_write')).toHaveLength(1));
  expect(getUser).toHaveBeenCalledWith('test-token');
  const read = builders.find(x => x.name === 'camp_diary_read')!;
  const write = builders.find(x => x.name === 'camp_diary_write')!;
  expect(read.headers).toEqual([['Authorization', 'Bearer test-token']]);
  expect(write.headers).toEqual([['Authorization', 'Bearer test-token']]);
  expect(write.signal).toBe(read.signal);
  expect(write.signal?.aborted).toBe(false);
  view.unmount();
  expect(write.signal?.aborted).toBe(true);
  await act(async () => response.release(8));
  expect(fake.rpcCalls('camp_diary_write')).toHaveLength(1);
});

it('does not dispatch guest parent consent when exact token verification settles after leaving the view', async () => {
  fake.rpc.camp_diary_family = () => ({ started: true, version: 0, children: [{ id: 'guest', name: 'Guest child', guest: true, notify: false, results: null }] });
  fake.rpc.camp_diary_consent = () => true;
  fake.user = { id: 'parent-a' };
  const view = render(withScope(<DiaryFamily cid="camp" />, 'parent-a'));
  const checkbox = await screen.findByRole('switch', { name: 'Получать итоги сборов в Telegram' });
  const pending = held<{ data: { user: { id: string } }; error: null }>();
  const find = vi.spyOn(supabase.auth, 'getUser');
  find.mockReturnValueOnce(pending.promise);
  fireEvent.click(checkbox);
  await waitFor(() => expect(find).toHaveBeenCalledWith('test-token'));
  view.unmount();
  await act(async () => pending.release({ data: { user: { id: 'parent-a' } }, error: null }));
  expect(fake.rpcCalls('camp_diary_consent')).toHaveLength(0);
});

it('guest parent consent uses the verified exact token and its own abort signal', async () => {
  fake.rpc.camp_diary_family = () => ({ started: true, version: 0, children: [{ id: 'guest', name: 'Guest child', guest: true, notify: false, results: null }] });
  const response = held<boolean>();
  fake.rpc.camp_diary_consent = () => response.promise;
  const requests = captureDiaryBuilders();
  fake.user = { id: 'parent-a' };
  const view = render(withScope(<DiaryFamily cid="camp" />, 'parent-a'));
  fireEvent.click(await screen.findByRole('switch', { name: 'Получать итоги сборов в Telegram' }));
  await waitFor(() => expect(fake.rpcCalls('camp_diary_consent')).toHaveLength(1));
  const consent = requests.find(x => x.name === 'camp_diary_consent')!;
  expect(consent.headers).toEqual([['Authorization', 'Bearer test-token']]);
  expect(consent.signal?.aborted).toBe(false);
  view.unmount();
  expect(consent.signal?.aborted).toBe(true);
  await act(async () => response.release(true));
  expect(fake.rpcCalls('camp_diary_consent')).toEqual([{ pid: 'guest', enabled: true }]);
});

it('rejects mismatching exact token before any new diary RPC', async () => {
  const original = supabase.auth.getUser.bind(supabase);
  vi.spyOn(supabase.auth, 'getUser').mockImplementation((token?: unknown) => typeof token === 'string' && token
    ? Promise.resolve({ data: { user: { id: 'other' } }, error: null })
    : original());
  fake.rpc.camp_diary_read = () => book;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить дневник');
  expect(fake.rpcCalls('camp_diary_read')).toHaveLength(0);
});

it('actual App owner route retires a held publish before dispatch across same-role A → B → A', async () => {
  const auth = mockShellAuth();
  try {
    fake.user = { id: 'owner-a' };
    fake.db.clubs = [{ id: 'club', name: 'Synthetic club' }];
    fake.db.users = ['owner-a', 'owner-b'].map(id => ({ id, club_id: 'club', is_admin: true, chosen_role: 'parent' }));
    fake.rpc.owner_me = () => ({ is_owner: true });
    fake.rpc.camp_diary_list = () => [{ id: 'camp', name: 'Synthetic camp', role: 'owner' }];
    fake.rpc.camp_diary_read = () => ({ ...book, me: fake.user?.id, role: 'owner', warnings: { missing_scores: 1, below_threshold: 0, unmarked_attendance: 0 } });
    fake.rpc.camp_diary_write = () => 8;
    render(<App />);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Еще' }));
    await click('Дневник сборов');
    await click('Дневник сборов · Synthetic camp');
    await screen.findByText('Test Player');
    await openTab('Итоги');
    await click('Опубликовать');
    const pending = held<{ data: { user: { id: string } }; error: null }>();
    const original = supabase.auth.getUser.bind(supabase);
    let started = false;
    vi.spyOn(supabase.auth, 'getUser').mockImplementation((token?: unknown) => {
      if (typeof token === 'string' && token && !started) { started = true; return pending.promise; }
      return original(token);
    });
    fireEvent.click(screen.getAllByText('Опубликовать').at(-1)!);
    await waitFor(() => expect(started).toBe(true));
    await auth.change('SIGNED_IN', 'owner-b');
    expect(screen.queryByText('Test Player')).toBeNull();
    await auth.change('SIGNED_IN', 'owner-a');
    await act(async () => pending.release({ data: { user: { id: 'owner-a' } }, error: null }));
    expect(fake.rpcCalls('camp_diary_write')).toHaveLength(0);
  } finally { auth.restore(); }
});

it('a held diary read cannot refill the same view after actor A → B → A', async () => {
  const pending = held<typeof book>();
  fake.rpc.camp_diary_read = () => pending.promise;
  const requests = captureDiaryBuilders();
  const view = renderScoped(<CampDiary cid="camp" />);
  await waitFor(() => expect(fake.rpcCalls('camp_diary_read')).toHaveLength(1));
  const old = requests.find(x => x.name === 'camp_diary_read')!;
  fake.user = { id: 'other' };
  fake.rpc.camp_diary_read = () => ({ ...book, me: 'other', name: 'Other camp', people: [] });
  view.rerender(withScope(<CampDiary cid="camp" />, 'other'));
  await screen.findByText(/Other camp/);
  expect(old.signal?.aborted).toBe(true);
  fake.user = { id: 'coach' };
  fake.rpc.camp_diary_read = () => ({ ...book, name: 'Fresh camp', people: [] });
  view.rerender(withScope(<CampDiary cid="camp" />));
  await screen.findByText(/Fresh camp/);
  await act(async () => pending.release(book));
  expect(screen.queryByText('Test Player')).toBeNull();
  expect(screen.getByText(/Fresh camp/)).toBeVisible();
});

it('a held guest consent cannot cross parent actor A → B → A even when both have a guest in the same camp', async () => {
  fake.rpc.camp_diary_family = () => ({ started: true, version: 0, children: [{ id: 'guest', name: 'Guest child', guest: true, notify: false, results: null }] });
  fake.rpc.camp_diary_consent = () => true;
  fake.user = { id: 'parent-a' };
  const view = render(withScope(<DiaryFamily cid="camp" />, 'parent-a'));
  const checkbox = await screen.findByRole('switch', { name: 'Получать итоги сборов в Telegram' });
  const pending = held<{ data: { user: { id: string } }; error: null }>();
  const original = supabase.auth.getUser.bind(supabase);
  let started = false;
  vi.spyOn(supabase.auth, 'getUser').mockImplementation((token?: unknown) => {
    if (typeof token === 'string' && token && !started) { started = true; return pending.promise; }
    return original(token);
  });
  fireEvent.click(checkbox);
  await waitFor(() => expect(started).toBe(true));
  fake.user = { id: 'parent-b' };
  view.rerender(withScope(<DiaryFamily cid="camp" />, 'parent-b'));
  await screen.findByRole('switch', { name: 'Получать итоги сборов в Telegram' });
  fake.user = { id: 'parent-a' };
  view.rerender(withScope(<DiaryFamily cid="camp" />, 'parent-a'));
  await screen.findByRole('switch', { name: 'Получать итоги сборов в Telegram' });
  await act(async () => pending.release({ data: { user: { id: 'parent-a' } }, error: null }));
  expect(fake.rpcCalls('camp_diary_consent')).toHaveLength(0);
});

it('actual App parent camp route retires held guest consent on switching to another parent of the same camp', async () => {
  const auth = mockShellAuth();
  try {
    fake.user = { id: 'parent-a' };
    fake.db.clubs = [{ id: 'club', name: 'Synthetic club' }];
    fake.db.users = ['parent-a', 'parent-b'].map(id => ({ id, club_id: 'club', is_admin: false, chosen_role: 'parent' }));
    fake.db.player_guardians = ['a', 'b'].map(x => ({ user_id: 'parent-' + x, player_id: 'child-' + x, consent_revoked_at: null,
      players: { id: 'child-' + x, full_name: 'Linked child ' + x, club_id: 'club', status: 'active' } }));
    fake.db.players = fake.db.player_guardians.map(g => g.players);
    fake.db.camps = [{ id: 'camp', club_id: 'club', name: 'Synthetic shared camp', starts_on: '2030-01-01', ends_on: '2030-01-05', active: true }];
    fake.db.camp_tariffs = [{ id: 'tariff', camp_id: 'camp', name: 'Synthetic tariff', price: 10, active: true }];
    fake.db.camp_participants = ['a', 'b'].map(x => ({ id: 'guest-' + x, camp_id: 'camp', player_id: null, owner_user_id: 'parent-' + x,
      guest_name: 'Registered guest ' + x, tariff_id: 'tariff', amount: 10, status: 'registered', camp_payments: [] }));
    fake.rpc.camp_seats = () => 5;
    fake.rpc.camp_documents_list = () => [];
    fake.rpc.camp_diary_family = () => {
      const x = fake.user?.id === 'parent-a' ? 'a' : 'b';
      return { started: true, version: 0, children: [{ id: 'guest-' + x, name: 'Diary guest ' + x, guest: true, notify: false, results: null }] };
    };
    fake.rpc.camp_diary_consent = () => true;
    const open = async () => {
      fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Профиль' }));
      fireEvent.click(await screen.findByText('Сборы', { exact: true }));
      await click('Дневник сборов');
      return screen.findByRole('switch', { name: 'Получать итоги сборов в Telegram' });
    };
    render(<App />);
    const checkbox = await open();
    expect(screen.getByText('Diary guest a')).toBeVisible();
    const pending = held<{ data: { user: { id: string } }; error: null }>();
    const original = supabase.auth.getUser.bind(supabase);
    let started = false;
    vi.spyOn(supabase.auth, 'getUser').mockImplementation((token?: unknown) => {
      if (typeof token === 'string' && token && !started) { started = true; return pending.promise; }
      return original(token);
    });
    fireEvent.click(checkbox);
    await waitFor(() => expect(started).toBe(true));
    await auth.change('SIGNED_IN', 'parent-b');
    expect(screen.queryByText('Diary guest a')).toBeNull();
    await open();
    expect(screen.getByText('Diary guest b')).toBeVisible();
    await act(async () => pending.release({ data: { user: { id: 'parent-a' } }, error: null }));
    expect(fake.rpcCalls('camp_diary_consent')).toHaveLength(0);
    expect(screen.getByText('Diary guest b')).toBeVisible();
    expect(screen.queryByText('Diary guest a')).toBeNull();
  } finally { auth.restore(); }
});

// Доработка 22.12, условия Э1-Э14 и Д1-Д8: docs/product/camps/diary-905/rework-v1.2-acceptance.md
const two = { ...book, people: [{ id: 'p', name: 'Test Player' }, { id: 'q', name: 'Second Player' }], units: [{ id: 'g', kind: 'group', name: 'Старшая' }], categories: [{ id: 'c', name: 'Дисциплина', enabled: true }, { id: 'w', name: 'Лучший игрок дня', winner: true, enabled: true }] };
const row = (name: string) => screen.getByRole('button', { name: new RegExp('^' + name) }).closest('li')!;
const scoreOf = (name: string, v: string) => within(row(name)).getByRole('button', { name: v });

it('Э1, Э2: оценка видна сразу, список не исчезает, записи идут по очереди, последняя заменяет ждущую', async () => {
  let revision = 7;
  fake.rpc.camp_diary_read = () => ({ ...two, revision });
  const first = held<number>();
  const write = vi.fn().mockReturnValueOnce(first.promise).mockImplementation(() => ++revision);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await screen.findByText('Test Player');
  const node = row('Test Player');
  fireEvent.click(scoreOf('Test Player', '5'));
  expect(scoreOf('Test Player', '5')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(scoreOf('Test Player', '2'));
  fireEvent.click(scoreOf('Test Player', '3'));
  expect(scoreOf('Test Player', '3')).toHaveAttribute('aria-pressed', 'true');
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  revision = 8;
  await act(async () => first.release(8));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls.map(c => c[0].payload.value)).toEqual([5, 3]);
  expect(write.mock.calls[1][0].expected).toBe(7);
  await waitFor(() => expect(fake.rpcCalls('camp_diary_read').length).toBeGreaterThan(1));
  expect(row('Test Player')).toBe(node);
});

it('Э3: несохраненная оценка не выглядит сохраненной, повтор идет с тем же ключом', async () => {
  fake.rpc.camp_diary_read = () => two;
  const write = vi.fn().mockReturnValueOnce({ error: { message: 'offline' } }).mockReturnValue(8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await screen.findByText('Test Player');
  fireEvent.click(scoreOf('Test Player', '4'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не сохранено: Test Player');
  expect(scoreOf('Test Player', '4')).toHaveAttribute('aria-pressed', 'false');
  await click('Повторить');
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[1][0]).toEqual(write.mock.calls[0][0]);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('Э5: оценка неотмеченному сначала ставит присутствие; «Все на месте» отправляет один запрос', async () => {
  fake.rpc.camp_diary_read = () => two;
  const write = vi.fn(() => 7);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByText('Не отмечен')).toBeInTheDocument();
  fireEvent.click(scoreOf('Second Player', '4'));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  const ops = (write.mock.calls as unknown as { op: string }[][]).map(c => c[0].op);
  expect(ops).toEqual(['presence', 'score']);
  await click('Все на месте');
  await waitFor(() => expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'presence_all', payload: { day: '2025-01-03' } })));
});

it('Э6: отмена своей отметки требует причины, тренер не видит правку чужой', async () => {
  fake.rpc.camp_diary_read = () => ({ ...two, authors: { other: 'Гио' }, marks: [
    { subject: 'p', author: 'coach', day: '2025-01-03', nomination: 'c', value: 4 }, { subject: 'p', author: 'other', day: '2025-01-03', nomination: 'c', value: 5 }] });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByText('Гио: 5')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Test Player/ }));
  expect(screen.getAllByRole('button', { name: 'Отменить отметку' })).toHaveLength(1);
  expect(screen.getByLabelText('Причина')).toBeRequired();
  fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'ошибка' } });
  await click('Отменить отметку');
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'score', payload: expect.objectContaining({ value: null, author: 'coach', reason: 'ошибка' }) })));
});

it('Э7: будущий день без кнопок оценок', async () => {
  fake.rpc.camp_diary_read = () => ({ ...two, start: '2099-01-02', end: '2099-01-03' });
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByText(/Отметки за этот день откроются/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '5' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Все на месте' })).toBeNull();
});

it('Э8, Э10: перевод списком одним запросом, тренеры переключателями', async () => {
  fake.rpc.camp_diary_read = () => ({ ...two, role: 'admin', staff: [{ id: 't', name: 'Гио', enabled: false }] });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await openTab('Состав');
  fireEvent.click(screen.getByRole('checkbox', { name: /Test Player/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Second Player/ }));
  await click('Старшая');
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'assign', payload: { participants: ['p', 'q'], unit: 'g', day: '2025-01-03', kind: 'group' } })));
  await openTab('Настройки');
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Гио' })).toBeEnabled());
  fireEvent.click(screen.getByRole('switch', { name: 'Гио' }));
  await waitFor(() => expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'staff', payload: { id: 't', enabled: true } })));
});

it('Э11: родитель видит награды, оценки и отметки выбранного дня', async () => {
  const r = (o: object) => ({ unit: null, room: false, winner: false, start: '2025-01-02', end: '2025-01-03', qualified: true, value: null, days: [], ...o });
  fake.rpc.camp_diary_family = () => ({ started: true, version: 1, children: [{ id: '1', name: 'First', results: [
    r({ name: 'Дисциплина', value: 4.5, days: [{ day: '2025-01-02', value: 4 }, { day: '2025-01-03', value: 5 }] }),
    r({ name: 'Лучший игрок дня', winner: true, value: 1, days: [{ day: '2025-01-02', value: 1 }, { day: '2025-01-03', value: null }] }),
    r({ name: 'Самый активный участник дня', winner: true, value: 0, days: [{ day: '2025-01-02', value: null }] }),
  ] }] });
  renderScoped(<DiaryFamily cid="camp" />);
  expect(await screen.findByRole('heading', { name: 'Награды' })).toBeInTheDocument();
  expect(screen.queryByText('Самый активный участник дня')).toBeNull();
  expect(screen.getByText('4.5')).toBeInTheDocument();
  expect(screen.getByText('5')).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole('group', { name: 'Дата' })).getAllByRole('button')[0]);
  expect(screen.getByText('Победа')).toBeInTheDocument();
});

it('Э13: обновление держит данные на экране, сбой связи тоже, отказ в доступе убирает', async () => {
  fake.rpc.camp_diary_read = () => two;
  renderScoped(<CampDiary cid="camp" />);
  await screen.findByText('Test Player');
  const again = held<unknown>();
  fake.rpc.camp_diary_read = () => again.promise;
  act(() => window.dispatchEvent(new Event('focus')));
  expect(screen.getByText('Test Player')).toBeInTheDocument();
  await waitFor(() => expect(fake.rpcCalls('camp_diary_read')).toHaveLength(2));
  await act(async () => again.release({ error: { message: 'offline' } }));
  expect(await screen.findByText('Нет связи. Показаны прежние данные.')).toBeInTheDocument();
  expect(screen.getByText('Test Player')).toBeInTheDocument();
  fake.rpc.camp_diary_read = () => ({ data: null, error: { code: '42501', message: 'forbidden' } });
  act(() => window.dispatchEvent(new Event('focus')));
  await waitFor(() => expect(screen.queryByText('Test Player')).toBeNull());
  expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить дневник');
});

it('actual App diary settings (#1428): full-row switches save staff, category and a new winner nomination', async () => {
  const auth = mockShellAuth();
  try {
    fake.user = { id: 'owner-a' };
    fake.db.clubs = [{ id: 'club', name: 'Synthetic club' }];
    fake.db.users = [{ id: 'owner-a', club_id: 'club', is_admin: true, chosen_role: 'parent' }];
    fake.rpc.owner_me = () => ({ is_owner: true });
    fake.rpc.camp_diary_list = () => [{ id: 'camp', name: 'Synthetic camp', role: 'owner' }];
    let revision = 7;
    let enabledStaff = false;
    let enabledCategory = true;
    fake.rpc.camp_diary_read = () => ({ ...book, revision, me: 'owner-a', role: 'owner',
      staff: [{ id: 'trainer', name: 'Synthetic trainer', enabled: enabledStaff }],
      categories: [{ ...book.categories[0], enabled: enabledCategory }] });
    const write = vi.fn((args: unknown) => {
      const request = args as { op: string; payload: { enabled?: boolean } };
      if (request.op === 'staff') enabledStaff = Boolean(request.payload.enabled);
      if (request.op === 'category' && 'enabled' in request.payload) enabledCategory = Boolean(request.payload.enabled);
      return ++revision;
    });
    fake.rpc.camp_diary_write = write;
    render(<App />);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Еще' }));
    await click('Дневник сборов');
    await click('Дневник сборов · Synthetic camp');
    await openTab('Настройки');
    const staff = await screen.findByRole('switch', { name: 'Synthetic trainer' });
    expect(staff.closest('.ks-switch-row')).not.toBeNull();
    expect(staff).not.toBeChecked();
    fireEvent.click(screen.getByText('Synthetic trainer'));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'staff', payload: { id: 'trainer', enabled: true } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Synthetic trainer' })).toBeChecked());
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Дисциплина' })).toBeEnabled());
    fireEvent.click(screen.getByRole('switch', { name: 'Дисциплина' }).closest('.ks-switch-row')!);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'category', payload: { nomination: 'c', enabled: false } }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Дисциплина' })).not.toBeChecked());
    fireEvent.click(screen.getByText('Своя номинация'));
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Synthetic winner' } });
    fireEvent.change(screen.getByLabelText('Тип'), { target: { value: 'winner' } });
    await click('Добавить');
    await waitFor(() => expect(write).toHaveBeenCalledTimes(3));
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'category', payload: { name: 'Synthetic winner', winner: true, room: false, unit: null } }));
  } finally { auth.restore(); }
});

it('published diary settings (#1428) keep all switches disabled', async () => {
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', phase: 'published',
    staff: [{ id: 'trainer', name: 'Synthetic locked trainer', enabled: true }] });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await openTab('Настройки');
  expect(await screen.findByRole('switch', { name: 'Synthetic locked trainer' })).toBeDisabled();
  expect(screen.getByRole('switch', { name: 'Дисциплина' })).toBeDisabled();
  fireEvent.click(screen.getByText('Synthetic locked trainer'));
  expect(write).not.toHaveBeenCalled();
});

// Быстрые оценки 23.12, условия В1-В7: docs/product/camps/diary-905/quick-v1.3-acceptance.md
const quick = { ...two, categories: [{ id: 'c', name: 'Дисциплина', enabled: true }, { id: 'd', name: 'Самоотдача', enabled: true }, { id: 'n', name: 'Инициативность', enabled: false }, { id: 'w', name: 'Лучший игрок дня', winner: true, enabled: true }, { id: 'r', name: 'Чистота и порядок', room: true, enabled: true }] };
const grouped = { ...quick, units: [{ id: 'g', kind: 'group', name: 'Старшая' }, { id: 'h', kind: 'group', name: 'Младшая' }], moves: [{ participant: 'p', kind: 'group', day: '2025-01-02', unit: 'g' }, { participant: 'q', kind: 'group', day: '2025-01-02', unit: 'h' }] };
const cell = (name: string, cat: string) => within(row(name)).getByRole('button', { name: new RegExp('^' + cat) });

it('В1, В2: все номинации ребенка рядом, выбранная оценка видна сразу и уходит одной записью', async () => {
  fake.rpc.camp_diary_read = () => ({ ...quick, units: [] });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByRole('button', { name: 'Все оценки' })).toHaveAttribute('aria-pressed', 'true');
  const names = within(row('Test Player')).getAllByRole('button').map(x => x.textContent);
  expect(names).toEqual(['Test Player', 'Дисциплина—', 'Самоотдача—']);
  expect(screen.getByRole('status')).toHaveTextContent('Оценено 0 из 4');
  fireEvent.click(cell('Test Player', 'Самоотдача'));
  fireEvent.click(within(row('Test Player')).getByRole('button', { name: '5' }));
  expect(cell('Test Player', 'Самоотдача')).toHaveTextContent('5');
  expect(screen.getByRole('status')).toHaveTextContent('Оценено 1 из 4');
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'score', payload: { day: '2025-01-03', subject: 'p', nomination: 'd', author: 'coach', value: 5 } }));
  await click('Лучший игрок дня');
  expect(screen.getAllByRole('button', { name: 'Победа' })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Остальным 4' })).toBeNull();
});

it('В3: «Остальным 4» одним запросом заполняет пустое, не трогает поставленное и пропускает «Не был»', async () => {
  fake.rpc.camp_diary_read = () => ({ ...quick, units: [], people: [...two.people, { id: 'z', name: 'Absent Player' }],
    presence: [...book.presence, { day: '2025-01-03', participant: 'z', present: false }],
    marks: [{ subject: 'p', author: 'coach', day: '2025-01-03', nomination: 'c', value: 2 }] });
  const response = held<number>();
  const write = vi.fn(() => response.promise);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByText('Без оценки: 3')).toBeInTheDocument();
  await click('Остальным 4');
  expect(cell('Test Player', 'Дисциплина')).toHaveTextContent('2');
  expect(cell('Test Player', 'Самоотдача')).toHaveTextContent('4');
  expect(cell('Second Player', 'Дисциплина')).toHaveTextContent('4');
  expect(within(row('Absent Player')).getAllByRole('button')).toHaveLength(1);
  expect(row('Absent Player')).toHaveTextContent('Не был');
  expect(screen.queryByRole('button', { name: 'Остальным 4' })).toBeNull();
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'score_all', payload: { day: '2025-01-03', value: 4 } }));
  await act(async () => response.release(8));
});

it('В4: при группах «Остальным 4» просит выбрать свою и ставит только ей', async () => {
  fake.rpc.camp_diary_read = () => grouped;
  const write = vi.fn(() => held<number>().promise);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByText('Выберите свою группу, чтобы поставить остальным 4.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Остальным 4' })).toBeNull();
  await click('Старшая');
  expect(screen.queryByText('Second Player')).toBeNull();
  await click('Остальным 4');
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'score_all', payload: { day: '2025-01-03', value: 4, unit: 'g' } })));
  await click('Все');
  expect(cell('Test Player', 'Дисциплина')).toHaveTextContent('4');
  expect(cell('Second Player', 'Дисциплина')).toHaveTextContent('—');
});

it('В5: открывается группа, которую тренер оценивал последней, и первая оценка группу не меняет', async () => {
  fake.rpc.camp_diary_read = () => ({ ...grouped, marks: [
    { subject: 'p', author: 'coach', day: '2025-01-02', nomination: 'c', value: 4 }, { subject: 'q', author: 'other', day: '2025-01-03', nomination: 'c', value: 4 }] });
  const view = renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByRole('button', { name: 'Старшая' })).toHaveAttribute('aria-pressed', 'true');
  view.unmount();
  fake.rpc.camp_diary_read = () => grouped;
  fake.rpc.camp_diary_write = () => held<number>().promise;
  renderScoped(<CampDiary cid="camp" />);
  await screen.findByText('Test Player');
  fireEvent.click(cell('Test Player', 'Дисциплина'));
  fireEvent.click(within(row('Test Player')).getByRole('button', { name: '5' }));
  expect(screen.getByRole('button', { name: 'Все' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Second Player')).toBeInTheDocument();
});

it('В6: «Не был» отмечается на том же экране, клетки скрываются', async () => {
  fake.rpc.camp_diary_read = () => ({ ...quick, units: [] });
  const write = vi.fn(() => held<number>().promise);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await screen.findByText('Second Player');
  fireEvent.click(screen.getByRole('button', { name: /^Second Player/ }));
  await click('Не был');
  expect(within(row('Second Player')).queryByRole('button', { name: /^Дисциплина/ })).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Оценено 0 из 2');
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'presence', payload: { participant: 'q', day: '2025-01-03', present: false } })));
});

it('В7: сбой «Остальным 4» не выдает четверки за сохраненные, повтор с тем же ключом', async () => {
  fake.rpc.camp_diary_read = () => ({ ...quick, units: [] });
  const write = vi.fn().mockReturnValueOnce({ error: { message: 'offline' } }).mockReturnValue(8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await click('Остальным 4');
  expect(await screen.findByRole('alert')).toHaveTextContent('Не сохранено: Остальным 4');
  expect(cell('Test Player', 'Дисциплина')).toHaveTextContent('—');
  await click('Повторить');
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[1][0]).toEqual(write.mock.calls[0][0]);
});

it('В1, В3: при одной номинации 1–5 остается прежний список, «Остальным 4» есть и в нем; после публикации кнопки нет', async () => {
  fake.rpc.camp_diary_read = () => ({ ...two, units: [] });
  const view = renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByRole('button', { name: 'Остальным 4' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Все оценки' })).toBeNull();
  view.unmount();
  fake.rpc.camp_diary_read = () => ({ ...quick, units: [], phase: 'published' });
  renderScoped(<CampDiary cid="camp" />);
  await screen.findByRole('button', { name: 'Все оценки' });
  expect(screen.queryByRole('button', { name: 'Остальным 4' })).toBeNull();
  expect(within(row('Test Player')).getByRole('button', { name: /^Дисциплина/ })).toBeDisabled();
});

it('В9: последний день выбирается только из дней сбора, поля даты нет; «До конца» снимает выезд', async () => {
  fake.rpc.camp_diary_read = () => ({ ...two, role: 'admin', people: [{ id: 'p', name: 'Test Player', last: null }, { id: 'q', name: 'Second Player', last: '2025-01-02' }] });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  const { container } = renderScoped(<CampDiary cid="camp" />);
  await openTab('Состав');
  await click('Выезд');
  expect(container.querySelector('input[type="date"]')).toBeNull();
  const day = screen.getByRole('combobox', { name: /Test Player/ });
  expect(within(day).getAllByRole('option').map(o => (o as HTMLOptionElement).value)).toEqual(['', '2025-01-02', '2025-01-03']);
  fireEvent.focus(day);
  fireEvent.click(day);
  expect(write).not.toHaveBeenCalled();
  fireEvent.change(day, { target: { value: '2025-01-02' } });
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'departure', payload: { participant: 'p', day: '2025-01-02' } })));
  const second = screen.getByRole('combobox', { name: /Second Player/ });
  expect(second).toHaveValue('2025-01-02');
  await waitFor(() => expect(second).toBeEnabled());
  fireEvent.change(second, { target: { value: '' } });
  await waitFor(() => expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'departure', payload: { participant: 'q', day: null } })));
});
