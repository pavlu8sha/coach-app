import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../lib/supabase', async () => await import('../test/fakeSupabase'));
import { fake } from '../test/fakeSupabase';
import { usePaymentIntakeBranch } from './PaymentIntakeBranch';

const onResolve = vi.fn();
function Probe({ player }: { player: string }) {
  const intake = usePaymentIntakeBranch(player);
  return <>{intake.field}<button type="button" onClick={() => void intake.resolve().then(onResolve)}>resolve</button></>;
}
const resolved = async () => {
  onResolve.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'resolve' }));
  await waitFor(() => expect(onResolve).toHaveBeenCalledTimes(1));
  return onResolve.mock.calls[0][0] as { branch: string | null } | null;
};

beforeEach(() => {
  onResolve.mockClear();
  fake.rpc.payment_intake_branches = () => ['Isani', 'Ortachala'];
});

it('несколько филиалов: подставлен филиал группы игрока, его можно сменить', async () => {
  fake.rpc.player_location = () => 'Ortachala';
  render(<Probe player="p1" />);
  expect(await screen.findByLabelText('Филиал приема')).toHaveValue('Ortachala');
  expect(fake.rpcCalls('player_location')[0]).toEqual({ pid: 'p1' });
  expect((await resolved())?.branch).toBe('Ortachala');
  fireEvent.change(screen.getByLabelText('Филиал приема'), { target: { value: 'Isani' } });
  expect((await resolved())?.branch).toBe('Isani');
});

it('снятый вручную выбор не заменяется филиалом игрока', async () => {
  fake.rpc.player_location = () => 'Isani';
  render(<Probe player="p1" />);
  fireEvent.change(await screen.findByLabelText('Филиал приема'), { target: { value: '' } });
  expect(screen.getByLabelText('Филиал приема')).toHaveValue('');
  expect(await resolved()).toBeNull();
});

it.each([
  ['филиал игрока недоступен этому админу', () => 'Red Garden'],
  ['у игрока нет филиала', () => null],
  ['филиал игрока не прочитан', () => ({ error: { message: 'offline' } })],
  ['сеть оборвалась', () => Promise.reject(new Error('offline'))],
])('%s: ничего не угадываем, нужен ручной выбор', async (_name, location) => {
  fake.rpc.player_location = location as () => unknown;
  render(<Probe player="p1" />);
  expect(await screen.findByLabelText('Филиал приема')).toHaveValue('');
  expect(await resolved()).toBeNull();
});

it('смена игрока: выбор прежнего не переносится, подставлен филиал нового', async () => {
  fake.rpc.player_location = () => 'Isani';
  const { rerender } = render(<Probe player="p1" />);
  fireEvent.change(await screen.findByLabelText('Филиал приема'), { target: { value: 'Ortachala' } });
  rerender(<Probe player="p2" />);
  await waitFor(() => expect(screen.getByLabelText('Филиал приема')).toHaveValue('Isani'));
  expect((await resolved())?.branch).toBe('Isani');
});

it('нажатие до ответа базы: еще не показанный филиал не записывается, после показа записывается', async () => {
  let release!: (v: string) => void;
  const answer = new Promise<string>(r => { release = r; });
  fake.rpc.player_location = () => answer;
  render(<Probe player="p1" />);
  fireEvent.click(screen.getByRole('button', { name: 'resolve' }));
  release('Isani');
  await waitFor(() => expect(onResolve).toHaveBeenCalledWith(null));
  expect(await screen.findByLabelText('Филиал приема')).toHaveValue('Isani');
  expect((await resolved())?.branch).toBe('Isani');
});
