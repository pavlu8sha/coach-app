import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import CoachSquadRead from './CoachSquadRead';

const row = { id: 'p1', full_name: 'Synthetic player', number: 7, present: 3, absent: 1, history: null };
const props = { gid: 'g1', groupName: 'U9', back: vi.fn() };

it('shows saved attendance summary and only queries the selected player for detail', async () => {
  fake.rpc.coach_squad = ({ p }) => [p ? { ...row, history: [
    { day: '2026-12-21', status: 'absent' }, { day: '2026-12-20', status: 'present' },
    { day: '2026-12-19', status: 'present' }, { day: '2026-12-18', status: 'present' },
  ] } : row];
  render(<CoachSquadRead {...props} />);
  expect(await screen.findByText('№7 · Synthetic player')).toBeInTheDocument();
  expect(screen.getByText('Был 3 · Не был 1 · 75%')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Synthetic player/ }));
  expect(await screen.findByText('История отметок')).toBeInTheDocument();
  expect(screen.getByText('Не был')).toBeInTheDocument();
  expect(screen.getAllByText('Был')).toHaveLength(3);
  expect(fake.rpcCalls('coach_squad')).toEqual([{ g: 'g1', p: null }, { g: 'g1', p: 'p1' }]);
  fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
  expect(await screen.findByText('№7 · Synthetic player')).toBeInTheDocument();
  expect(screen.queryByText('История отметок')).toBeNull();
  expect(fake.calls.filter(x => x.kind !== 'rpc')).toHaveLength(0);
});

it('keeps the old roster route available when migration is not installed and retries safely', async () => {
  fake.rpc.coach_squad = () => ({ error: { code: 'PGRST202', message: 'hidden SQL' } });
  render(<CoachSquadRead {...props} />);
  expect(await screen.findByText('Состав пока недоступен')).toBeInTheDocument();
  expect(screen.queryByText('В группе нет игроков')).toBeNull();
  expect(screen.queryByText('hidden SQL')).toBeNull();
  fake.rpc.coach_squad = () => [];
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('В группе нет игроков')).toBeInTheDocument();
});

it('denied assignment does not look like an empty group or disclose raw error', async () => {
  fake.rpc.coach_squad = () => ({ error: { code: '42501', message: 'forbidden' } });
  render(<CoachSquadRead {...props} />);
  expect(await screen.findByText('Проверьте назначение группы у администратора и повторите загрузку.')).toBeInTheDocument();
  expect(screen.queryByText('В группе нет игроков')).toBeNull();
  expect(screen.queryByText('forbidden')).toBeNull();
});

it('discards a pending response when the group changes', async () => {
  let release!: (value: unknown) => void;
  fake.rpc.coach_squad = ({ g }) => g === 'g1' ? new Promise(ok => { release = ok; }) : [];
  const { rerender } = render(<CoachSquadRead {...props} />);
  await waitFor(() => expect(fake.rpcCalls('coach_squad')).toHaveLength(1));
  rerender(<CoachSquadRead {...props} gid="g2" groupName="U10" />);
  expect(await screen.findByText('В группе нет игроков')).toBeInTheDocument();
  await act(async () => release([row]));
  expect(screen.queryByText('№7 · Synthetic player')).toBeNull();
  expect(screen.getByText('В группе нет игроков')).toBeInTheDocument();
});

it.each([null, [row, row], [{ ...row, present: -1 }], [{ ...row, history: [] }]])('rejects malformed roster %j without an empty state', async value => {
  fake.rpc.coach_squad = () => value === null ? { data: null, error: null } : value;
  render(<CoachSquadRead {...props} />);
  expect(await screen.findByText('Не удалось загрузить состав')).toBeInTheDocument();
  expect(screen.queryByText('В группе нет игроков')).toBeNull();
});

it('rejects another child in a detail response', async () => {
  fake.rpc.coach_squad = ({ p }) => p ? [{ ...row, id: 'foreign', history: [] }] : [row];
  render(<CoachSquadRead {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: /Synthetic player/ }));
  expect(await screen.findByText('Не удалось загрузить состав')).toBeInTheDocument();
  expect(screen.queryByText('История отметок')).toBeNull();
});
