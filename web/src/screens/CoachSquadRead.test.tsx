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

// Чат с родителем: docs/acceptance/coach-cabinet-finish-911.md, К15–К17
const detail = { ...row, history: [] };
async function openPlayer() {
  fake.rpc.coach_squad = ({ p }) => [p ? detail : row];
  render(<CoachSquadRead {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: /Synthetic player/ }));
  await screen.findByText('История отметок');
}

it('К15: из карточки игрока открывается чат с его родителем, чужих родителей нет', async () => {
  fake.rpc.group_parents = () => [
    { player_id: 'p1', parent_name: 'Synthetic parent', telegram_id: 4242 },
    { player_id: 'p2', parent_name: 'Other parent', telegram_id: 4343 },
  ];
  fake.rpc.group_parent_usernames = () => [{ telegram_id: 4242, username: 'synthetic_nick' }];
  await openPlayer();
  expect(await screen.findByRole('link', { name: 'Написать в Telegram' })).toHaveAttribute('href', 'https://t.me/synthetic_nick');
  expect(screen.queryByText('Other parent')).toBeNull();
  expect(fake.rpcCalls('group_parents')).toEqual([{ g: 'g1' }]);
});

it('К17: нет ника или контакты недоступны — пояснение, посещаемость остается', async () => {
  fake.rpc.group_parents = () => [{ player_id: 'p1', parent_name: 'Synthetic parent', telegram_id: 4242 }];
  fake.rpc.group_parent_usernames = () => [{ telegram_id: 4242, username: null }];
  await openPlayer();
  expect(await screen.findByText(/Ника в Telegram нет/)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Написать в Telegram' })).toBeNull();
  fake.rpc.group_parents = () => ({ error: { code: '42501', message: 'forbidden' } });
  fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
  fireEvent.click(await screen.findByRole('button', { name: /Synthetic player/ }));
  expect(await screen.findByText('Контакты недоступны.')).toBeInTheDocument();
  expect(screen.getByText('История отметок')).toBeInTheDocument();
});

it('К23: родители стоят над историей отметок, итог за 30 дней выше родителей', async () => {
  fake.rpc.group_parents = () => [{ player_id: 'p1', parent_name: 'Synthetic parent', telegram_id: 4242 }];
  fake.rpc.group_parent_usernames = () => [{ telegram_id: 4242, username: 'synthetic_nick' }];
  await openPlayer();
  const link = await screen.findByRole('link', { name: 'Написать в Telegram' });
  const after = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after(screen.getByText(/Посещаемость за 30 дней/), link)).toBe(true);
  expect(after(link, screen.getByText('История отметок'))).toBe(true);
});

it('К24: пока ник загружается, место занято и «Ника нет» не мелькает', async () => {
  let answer!: (rows: unknown) => void;
  fake.rpc.group_parents = () => [{ player_id: 'p1', parent_name: 'Synthetic parent', telegram_id: 4242 }];
  fake.rpc.group_parent_usernames = () => new Promise(resolve => { answer = resolve; });
  await openPlayer();
  await waitFor(() => expect(fake.rpcCalls('group_parent_usernames')).toHaveLength(1));
  expect(screen.queryByText(/Ника в Telegram нет/)).toBeNull();
  expect((screen.getByText('Загрузка…').closest('.ks-card') as HTMLElement).style.minHeight).not.toBe('');
  await act(async () => answer([{ telegram_id: 4242, username: 'synthetic_nick' }]));
  expect(await screen.findByRole('link', { name: 'Написать в Telegram' })).toBeInTheDocument();
});
