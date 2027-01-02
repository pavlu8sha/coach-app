// «Давно не были» (0391). Условия: docs/MISSED_TRAININGS_ACCEPTANCE.md.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { setLangForTests, tr } from '../i18n';
import MissedTrainings, { type MissedPlayer } from './MissedTrainings';

const row = (x: Partial<MissedPlayer>): MissedPlayer => ({ player_id: 'p1', full_name: 'Аня Тест', group_name: 'U9-A', missed: 5, last_present: '2026-12-01', away_until: null, parents: [{ name: 'Мама', username: 'mama_ani' }], ...x });
const card = async (name: string) => (await screen.findByText(name)).closest('article') as HTMLElement;

beforeEach(() => { fake.rpc.missed_trainings_list = () => [row({})]; });
const originalAuth = supabase.auth.onAuthStateChange;
afterEach(() => {
  supabase.auth.onAuthStateChange = originalAuth;
  vi.unstubAllGlobals();
  setLangForTests(null);
});

describe('«Давно не были»', () => {
  it('ДН-04: группа, число пропусков и дата последнего посещения', async () => {
    render(<MissedTrainings />);
    const c = await card('Аня Тест');
    expect(within(c).getByText('5 подряд')).toBeInTheDocument();
    expect(within(c).getByText('U9-A · последний раз 1 декабря')).toBeInTheDocument();
  });

  it('ДН-04: пустые дата, группа и имя родителя не ломают экран', async () => {
    fake.rpc.missed_trainings_list = () => [row({ last_present: null, group_name: null, parents: [{ name: null, username: 'a_user' }, { name: 'Папа', username: 'b_user' }] })];
    render(<MissedTrainings />);
    const c = await card('Аня Тест');
    expect(within(c).getByText('Без группы · посещений не было')).toBeInTheDocument();
    expect(within(c).getByText('Написать в Telegram')).toHaveAttribute('href', 'https://t.me/a_user');
    expect(within(c).getByText('Написать: Папа')).toHaveAttribute('href', 'https://t.me/b_user');
  });

  it('ДН-05: предупредившие стоят отдельно, с датой и без кнопки', async () => {
    fake.rpc.missed_trainings_list = () => [row({ player_id: 'p2', full_name: 'Зоя Уехала', away_until: '2027-01-10' }), row({})];
    render(<MissedTrainings />);
    const c = await card('Зоя Уехала');
    expect(within(c).getByText('Родитель предупредил: не будет до 10 января')).toBeInTheDocument();
    expect(within(c).queryByRole('link')).toBeNull();
    const text = document.body.textContent ?? '';
    expect(text.indexOf('Аня Тест')).toBeLessThan(text.indexOf('Предупредили'));
    expect(text.indexOf('Предупредили')).toBeLessThan(text.indexOf('Зоя Уехала'));
  });

  it('ДН-06: в Telegram ссылка открывается через приложение, окно не уходит', async () => {
    const openTelegramLink = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { initData: 'x', openTelegramLink } });
    render(<MissedTrainings />);
    fireEvent.click(await screen.findByText('Написать в Telegram'));
    expect(openTelegramLink).toHaveBeenCalledWith('https://t.me/mama_ani');
  });

  it('ДН-06: нет ника и нет родителя, сказано словами', async () => {
    fake.rpc.missed_trainings_list = () => [row({ parents: [{ name: 'Мама', username: null }] }), row({ player_id: 'p2', full_name: 'Боря Тест', parents: [] })];
    render(<MissedTrainings />);
    expect(within(await card('Аня Тест')).getByText('Ника в Telegram у родителя нет.')).toBeInTheDocument();
    expect(within(await card('Боря Тест')).getByText('Родитель в приложении не привязан.')).toBeInTheDocument();
  });

  it('пустой список', async () => {
    fake.rpc.missed_trainings_list = () => [];
    render(<MissedTrainings />);
    expect(await screen.findByText('Трех пропусков подряд нет ни у кого.')).toBeInTheDocument();
    expect(screen.queryByText('Все ходят')).toBeNull();
  });

  it('ДН-09: сбой и отсутствие миграции видны, «Повторить» загружает снова', async () => {
    fake.rpc.missed_trainings_list = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    render(<MissedTrainings />);
    expect(await screen.findByText(/миграция 0391/)).toBeInTheDocument();
    fake.rpc.missed_trainings_list = () => [row({})];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('5 подряд')).toBeInTheDocument();
  });
});

it('очередь по серии пропусков, группе, имени и доступности контакта', async () => {
  fake.rpc.missed_trainings_list = () => [row({}), row({ player_id: 'b', full_name: 'Боря', group_name: 'U12', missed: 7, parents: [] }),
    row({ player_id: 'c', full_name: 'Вера', away_until: '2027-01-10' })];
  render(<MissedTrainings />);
  await card('Боря');
  expect(screen.getAllByRole('article')[0]).toHaveTextContent('Боря');
  fireEvent.change(screen.getByLabelText('Связь с семьей'), { target: { value: 'missing' } });
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.getByRole('article')).toHaveTextContent('Боря');
  fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'U9-A' } });
  expect(screen.getByText('Ничего не найдено')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Сбросить отбор' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' веРА ' } });
  expect(screen.getByRole('article')).toHaveTextContent('Вера');
  expect(screen.queryByRole('link')).toBeNull();
  expect(fake.rpcCalls('missed_trainings_list')).toHaveLength(1);
});

it('поврежденный ответ не означает, что все ходят', async () => {
  fake.rpc.missed_trainings_list = () => [row({ parents: null as never })];
  render(<MissedTrainings />);
  expect(await screen.findByRole('button', { name: 'Повторить' })).toBeVisible();
  expect(screen.queryByText('Все ходят')).toBeNull();
  expect(screen.queryByText('Трех пропусков подряд нет ни у кого.')).toBeNull();
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function authEvents() {
  type Listener = (event: string, session: { user: { id: string } } | null) => void;
  let listener: Listener | null = null;
  const unsubscribe = vi.fn();
  const emit = (event: string, actor: string | null) => listener?.(event, actor ? { user: { id: actor } } : null);
  supabase.auth.onAuthStateChange = (cb: Listener) => {
    listener = cb;
    emit('INITIAL_SESSION', 'synthetic-a');
    return { data: { subscription: { unsubscribe } } };
  };
  return { emit, unsubscribe };
}

const reads = () => fake.rpcCalls('missed_trainings_list');
const expectOnlyReads = () => expect(fake.calls.every(c => c.kind === 'rpc' && c.name === 'missed_trainings_list')).toBe(true);

it('refresh clears old contacts immediately, preserves valid filters and reflects revoked contacts', async () => {
  const fresh = deferred<MissedPlayer[]>();
  render(<MissedTrainings />);
  await card('Аня Тест');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Тест' } });
  fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'U9-A' } });
  fireEvent.change(screen.getByLabelText('Связь с семьей'), { target: { value: 'telegram' } });
  fake.rpc.missed_trainings_list = () => fresh.promise;
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  expect(screen.getByRole('status', { name: 'Загрузка' })).toBeVisible();
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  await waitFor(() => expect(reads()).toHaveLength(2));
  await act(async () => fresh.resolve([row({ parents: [] })]));
  expect(screen.getByRole('searchbox')).toHaveValue('Тест');
  expect(screen.getByLabelText('Группа')).toHaveValue('U9-A');
  expect(screen.getByLabelText('Связь с семьей')).toHaveValue('telegram');
  expect(screen.getByText('Ничего не найдено')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Связь с семьей'), { target: { value: '' } });
  expect(within(await card('Аня Тест')).getByText('Родитель в приложении не привязан.')).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  expect(reads()).toHaveLength(2);
  expectOnlyReads();
});

it('a disappeared group resets to all groups; fresh warning suppresses contact', async () => {
  render(<MissedTrainings />);
  await card('Аня Тест');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Тест' } });
  fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'U9-A' } });
  fireEvent.change(screen.getByLabelText('Связь с семьей'), { target: { value: 'warned' } });
  fake.rpc.missed_trainings_list = () => [row({ group_name: 'U10', away_until: '2027-01-10' })];
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  const c = await card('Аня Тест');
  expect(c).toHaveTextContent('U10');
  expect(c).toHaveTextContent('Родитель предупредил');
  expect(screen.getByLabelText('Группа')).toHaveValue('');
  expect(screen.getByRole('option', { name: 'Все группы' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'U9-A' })).toBeNull();
  expect(screen.getByRole('searchbox')).toHaveValue('Тест');
  expect(screen.getByLabelText('Связь с семьей')).toHaveValue('warned');
  expect(screen.queryByRole('link')).toBeNull();
  expect(reads()).toHaveLength(2);
});

it('failed refresh stays an error without old links; successful retry uses fresh rows and filters', async () => {
  render(<MissedTrainings />);
  await card('Аня Тест');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Тест' } });
  fake.rpc.missed_trainings_list = () => { throw new Error('synthetic network failure'); };
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  expect(await screen.findByText('Не удалось загрузить список')).toBeVisible();
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('Трех пропусков подряд нет ни у кого.')).toBeNull();
  fake.rpc.missed_trainings_list = () => [row({ full_name: 'Боря Тест', parents: [] })];
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await card('Боря Тест');
  expect(screen.getByRole('searchbox')).toHaveValue('Тест');
  expect(screen.queryByText('Аня Тест')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(reads()).toHaveLength(3);
  fake.rpc.missed_trainings_list = () => [];
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  expect(await screen.findByText('Трех пропусков подряд нет ни у кого.')).toBeVisible();
  expect(screen.queryByText('Все ходят')).toBeNull();
  expect(screen.queryByRole('article')).toBeNull();
  expect(reads()).toHaveLength(4);
  expectOnlyReads();
});

it('ordinary same-user token refresh does not discard current rows or issue a new read', async () => {
  const auth = authEvents();
  render(<MissedTrainings />);
  await card('Аня Тест');
  act(() => { auth.emit('TOKEN_REFRESHED', 'synthetic-a'); auth.emit('SIGNED_IN', 'synthetic-a'); });
  expect(screen.getByText('Аня Тест')).toBeVisible();
  expect(screen.getByRole('link')).toBeVisible();
  expect(reads()).toHaveLength(1);
});

it('actor A to B to A invalidates held rows; late old response cannot replace explicit fresh read', async () => {
  const auth = authEvents();
  const old = deferred<MissedPlayer[]>();
  const openTelegramLink = vi.fn();
  vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic-unit', openTelegramLink } });
  const { unmount } = render(<MissedTrainings />);
  await card('Аня Тест');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Тест' } });
  fake.rpc.missed_trainings_list = () => old.promise;
  // First retire the old document's link before React commits to loading.
  const priorLink = screen.getByRole('link');
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
    expect(priorLink.isConnected).toBe(true);
    expect(fireEvent.click(priorLink)).toBe(false);
  });
  expect(openTelegramLink).not.toHaveBeenCalled();
  await waitFor(() => expect(reads()).toHaveLength(2));
  act(() => { auth.emit('SIGNED_IN', 'synthetic-b'); auth.emit('SIGNED_IN', 'synthetic-a'); });
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('article')).toBeNull();
  expect(reads()).toHaveLength(2);
  fake.rpc.missed_trainings_list = () => [row({ full_name: 'Свежий Тест', parents: [] })];
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await card('Свежий Тест');
  expect(screen.getByRole('searchbox')).toHaveValue('');
  await act(async () => old.resolve([row({ full_name: 'Старый ответ', parents: [{ name: 'Старый', username: 'old_contact' }] })]));
  expect(screen.queryByText('Старый ответ')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText('Свежий Тест')).toBeVisible();
  expect(reads()).toHaveLength(3);
  unmount();
  expect(auth.unsubscribe).toHaveBeenCalledTimes(1);
  expectOnlyReads();
});

it('USER_UPDATED invalidates even same actor and fences a stale native link before commit; sign-out cannot read', async () => {
  const auth = authEvents();
  const openTelegramLink = vi.fn();
  vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic-unit', openTelegramLink } });
  render(<MissedTrainings />);
  await card('Аня Тест');
  const oldLink = screen.getByRole('link');
  act(() => {
    auth.emit('USER_UPDATED', 'synthetic-a');
    expect(oldLink.isConnected).toBe(true);
    expect(fireEvent.click(oldLink)).toBe(false);
  });
  expect(openTelegramLink).not.toHaveBeenCalled();
  expect(screen.queryByRole('link')).toBeNull();
  expect(reads()).toHaveLength(1);
  fake.rpc.missed_trainings_list = () => [row({ full_name: 'Свежий Тест' })];
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await card('Свежий Тест');
  act(() => auth.emit('SIGNED_OUT', null));
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('article')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(reads()).toHaveLength(2);
  expectOnlyReads();
});

it.each(['ru', 'en', 'ka'] as const)('empty rule and manual refresh are localized in %s', async lang => {
  setLangForTests(lang);
  fake.rpc.missed_trainings_list = () => [];
  render(<MissedTrainings />);
  expect(await screen.findByText(tr('Трех пропусков подряд нет ни у кого.'))).toBeVisible();
  expect(screen.getByRole('button', { name: tr('Обновить') })).toBeVisible();
  expect(screen.queryByText(tr('Все ходят'))).toBeNull();
  expect(screen.queryByRole('article')).toBeNull();
  expect(reads()).toHaveLength(1);
});
