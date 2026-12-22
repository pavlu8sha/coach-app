import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import CoachWorkspace from './CoachWorkspace';
import Coaches from './Coaches';

const row = { name: 'U12', start: '2026-03-10', end: null };
const data = { day: '2026-03-12', review: true, rows: [row] };

it('shows only returned assignments and allows going back', async () => {
  fake.rpc.coach_workspace = () => data;
  const back = vi.fn();
  render(<CoachWorkspace back={back} />);
  await screen.findByText('U12');
  expect(fake.rpcCalls('coach_workspace')).toEqual([{ p_audit: false }]);
  screen.getByText(/с администратором/);
  fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
  expect(back).toHaveBeenCalled();
});

it('does not show an empty list on error and retries', async () => {
  fake.rpc.coach_workspace = () => ({ error: { message: 'offline' } });
  render(<CoachWorkspace back={vi.fn()} />);
  const retry = await screen.findByText('Повторить');
  expect(screen.queryByText('Нет подтвержденных групп')).toBeNull();
  fake.rpc.coach_workspace = () => ({ ...data, rows: [] });
  fireEvent.click(retry);
  await screen.findByText('Нет подтвержденных групп');
});

it('audits from Coaches without editing grants', async () => {
  fake.rpc.coach_workspace = () => ({ ...data, rows: [{ ...row, trainer: 'Alex', finding: 'missing_permission' }] });
  render(<Coaches />);
  fireEvent.click(screen.getByRole('tab', { name: 'Сверка' }));
  await screen.findByText('Нет разрешения на группу');
  expect(fake.rpcCalls('coach_workspace')).toEqual([{ p_audit: true }]);
  expect(fake.writes('coach_groups')).toHaveLength(0);
});

it('keeps the back action available while loading', () => {
  fake.hang = true;
  const back = vi.fn();
  render(<CoachWorkspace back={back} />);
  screen.getByText('Загрузка…');
  expect(screen.queryByText('Нет подтвержденных групп')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
  expect(back).toHaveBeenCalledOnce();
});
