import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { CampDiary, DiaryFamily, GuestDiarySignup } from './CampDiary';

const book = {
  role: 'coach',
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
  render(<CampDiary cid="camp" />);
  expect(screen.getByRole('status')).toBeInTheDocument();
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
it('requires refresh on concurrent writes and never retries automatically', async () => {
  fake.rpc.camp_diary_read = () => book;
  const write = vi.fn(() => ({ error: { message: 'diary changed' } }));
  fake.rpc.camp_diary_write = write;
  render(<CampDiary cid="camp" />);
  await click('Пропуск');
  expect(await screen.findByRole('alert')).toHaveTextContent('Дневник изменился');
  await click('Обновить');
  expect(write).toHaveBeenCalledTimes(1);
});
it('owner confirms publication for the entire camp', async () => {
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner' });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  render(<CampDiary cid="camp" />);
  await click('Итоги');
  await click('Опубликовать');
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByText('Опубликовать').at(-1)!);
  await waitFor(() => expect(write).toHaveBeenCalled());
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
  render(<DiaryFamily cid="camp" />);
  expect(await screen.findByText(/Test · 4.0/)).toBeInTheDocument();
  expect(screen.queryByText(/Private/)).toBeNull();
  await click('Second');
  expect(screen.queryByText(/Test · 4.0/)).toBeNull();
});
it('guest notification consent defaults to off', async () => {
  fake.rpc.camp_diary_pending = () => [];
  render(<GuestDiarySignup cid="camp" tariffs={[{ id: 't', name: 'Base', price: 50 }]} />);
  fireEvent.click(await screen.findByText('Заявка для гостя клуба'));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
});

it('returns from the family diary to the same camp', async () => {
  const { default: ParentCamps } = await import('./ParentCamps');
  fake.db.camps = [{ id: 'camp', name: 'Test Camp', active: true, starts_on: '2025-01-02', ends_on: '2025-01-03' }];
  fake.db.camp_participants = [
    { id: 'p', owner_user_id: 'u', guest_name: 'Test Guest', status: 'registered', camp_id: 'camp', amount: 0 },
  ];
  fake.rpc.camp_diary_pending = () => [];
  fake.rpc.camp_diary_family = () => ({
    started: true,
    version: 1,
    children: [{ id: 'p', name: 'Test Guest', guest: true, results: [] }],
  });
  render(<ParentCamps />);
  await click('Дневник сборов');
  expect(await screen.findByText(/Утвержденные итоги/)).toBeInTheDocument();
  await click('Назад');
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Test Camp' })).toBeInTheDocument());
  expect(await screen.findByRole('button', { name: 'Дневник сборов' })).toBeInTheDocument();
});
