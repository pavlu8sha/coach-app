import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { tbilisiToday as today } from '../lib/campAttention';
import { dirtyGuard } from '../nav';
import { fake } from '../test/fakeSupabase';
import Sessions from './Sessions';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const groups = [{ id: 'g1', name: 'U9' }];
const present = 'Был';
const absent = 'Не был';
const saveLabel = 'Сохранить отметки';
const allLabel = 'Все были';
const resetLabel = 'Сбросить';
const button = (name: string) => screen.getByRole('button', { name });

function seed() {
  fake.db.weekly_schedule = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({
    group_id: 'g1', weekday, starts_at: '18:00:00', kind: 'Групповая',
  }));
  fake.db.players = [
    { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
    { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
    { id: 'p3', full_name: 'Кузнецов Антон', group_id: 'g1', status: 'active' },
  ];
  fake.db.sessions = [{ id: 'sid-1', group_id: 'g1', source_key: `ATT|${today()}` }];
  fake.db.attendance = [{ player_id: 'p3', session_id: 'sid-1', status: 'excused' }];
  fake.rpc.open_session = () => 'sid-1';
}

async function openDraft() {
  render(<Sessions groups={groups} />);
  const first = within(await screen.findByRole('group', { name: 'Посещаемость: Иванов Петр' }));
  const second = within(screen.getByRole('group', { name: 'Посещаемость: Сидоров Ян' }));
  await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
  fireEvent.click(first.getByRole('button', { name: present }));
  fireEvent.click(second.getByRole('button', { name: absent }));
  await waitFor(() => expect(dirtyGuard.isDirty()).toBe(true));
  return { first, second };
}

const expected = {
  s: 'sid-1',
  marks: [{ player_id: 'p1', status: 'present' }, { player_id: 'p2', status: 'absent' }],
};

it('locks personal, bulk and reset actions for both save phases, even before disabled renders', async () => {
  seed();
  const opened = deferred<string>();
  const saved = deferred<null>();
  fake.rpc.open_session = () => opened.promise;
  fake.rpc.mark_attendance = () => saved.promise;
  const { first, second } = await openDraft();
  const save = button(saveLabel);
  const all = button(allLabel);
  const reset = button(resetLabel);
  const changed = first.getByRole('button', { name: absent });
  expect(save).toBeEnabled();

  // All callbacks see the same original DOM; the lock must protect this interval too.
  act(() => {
    save.click();
    changed.click();
    all.click();
    reset.click();
    save.click();
  });
  await waitFor(() => expect(fake.rpcCalls('open_session')).toHaveLength(1));
  expect(fake.rpcCalls('mark_attendance')).toHaveLength(0);
  for (const item of [save, all, reset, ...first.getAllByRole('button'), ...second.getAllByRole('button')]) {
    expect(item).toBeDisabled();
  }
  expect(changed).toHaveAttribute('aria-pressed', 'false');
  expect(second.getByRole('button', { name: absent })).toHaveAttribute('aria-pressed', 'true');
  expect(dirtyGuard.isDirty()).toBe(true);

  opened.resolve('sid-1');
  await waitFor(() => expect(fake.rpcCalls('mark_attendance')).toEqual([expected]));
  expect(changed).toBeDisabled();
  expect(all).toBeDisabled();
  expect(reset).toBeDisabled();
  expect(dirtyGuard.isDirty()).toBe(true);
  expect(screen.queryByText(/Отметки сохранены/)).not.toBeInTheDocument();

  saved.resolve(null);
  expect(await screen.findByText(/Отметки сохранены/)).toBeInTheDocument();
  await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
  expect(save).toBeDisabled();
  for (const item of [all, reset, changed]) expect(item).toBeEnabled();
  fireEvent.click(changed);
  expect(changed).toHaveAttribute('aria-pressed', 'true');
  expect(save).toBeEnabled();
  await waitFor(() => expect(dirtyGuard.isDirty()).toBe(true));
});

it.each(['open_session', 'mark_attendance'] as const)('unlocks after a rejected %s and preserves the draft for explicit retry', async (rpc) => {
  seed();
  const rejected = deferred<never>();
  fake.rpc[rpc] = () => rejected.promise;
  const { first, second } = await openDraft();
  const save = button(saveLabel);
  fireEvent.click(save);
  await waitFor(() => expect(fake.rpcCalls(rpc)).toHaveLength(1));
  expect(save).toBeDisabled();
  rejected.reject(new Error('player not in group'));

  expect(await screen.findByText('Игрок не из этой группы.')).toBeInTheDocument();
  expect(dirtyGuard.isDirty()).toBe(true);
  expect(first.getByRole('button', { name: present })).toHaveAttribute('aria-pressed', 'true');
  expect(second.getByRole('button', { name: absent })).toHaveAttribute('aria-pressed', 'true');
  expect(button(allLabel)).toBeEnabled();
  expect(button(resetLabel)).toBeEnabled();
  expect(save).toBeEnabled();

  if (rpc === 'open_session') fake.rpc.open_session = () => 'sid-1';
  else fake.rpc.mark_attendance = () => null;
  fireEvent.click(save);
  expect(await screen.findByText(/Отметки сохранены/)).toBeInTheDocument();
  await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
  expect(fake.rpcCalls('mark_attendance')).toEqual(rpc === 'open_session' ? [expected] : [expected, expected]);
});

it('deduplicates Telegram MainButton callbacks while saving and after success', async () => {
  seed();
  const saved = deferred<null>();
  fake.rpc.mark_attendance = () => saved.promise;
  const MainButton = {
    setText: vi.fn(), show: vi.fn(), hide: vi.fn(), onClick: vi.fn<(handler: () => void) => void>(),
    offClick: vi.fn(), enable: vi.fn(), disable: vi.fn(), showProgress: vi.fn(), hideProgress: vi.fn(),
  };
  vi.stubGlobal('Telegram', { WebApp: { initData: 'fixture', MainButton } });
  const { first } = await openDraft();
  expect(screen.queryByRole('button', { name: saveLabel })).not.toBeInTheDocument();
  const callback = MainButton.onClick.mock.calls[0][0];
  act(() => { callback(); callback(); });
  await waitFor(() => expect(fake.rpcCalls('mark_attendance')).toEqual([expected]));
  act(() => { callback(); });
  expect(fake.rpcCalls('open_session')).toHaveLength(1);
  expect(MainButton.showProgress).toHaveBeenCalledWith(false);
  expect(first.getByRole('button', { name: absent })).toBeDisabled();

  await act(async () => { saved.resolve(null); await saved.promise; });
  expect(await screen.findByText(/Отметки сохранены/)).toBeInTheDocument();
  act(() => { callback(); });
  expect(fake.rpcCalls('open_session')).toHaveLength(1);
  expect(fake.rpcCalls('mark_attendance')).toEqual([expected]);
  expect(first.getByRole('button', { name: absent })).toBeEnabled();
});
