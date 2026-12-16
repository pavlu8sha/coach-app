import { render, screen, fireEvent } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import CoachToday from './CoachToday';

const groups = [{ id: 'a', name: 'U10' }];
const row = { gid: 'a', mine: true, day: '2026-03-03', name: 'U10', time: '15:00', original: '14:00', location: 'Park', missing: 1, total: 3 };
const data = (items: unknown[]) => ({ day: row.day, assigned: true, items });
it('filters the day only, preserves the filter on return and keeps another group read-only', async () => {
  fake.rpc.coach_today = ({ p_block }) => data(p_block === 'day' ? [row, { ...row, name: 'U11', mine: false, gid: null }] : []);
  render(<CoachToday groups={groups} />);
  await screen.findByText(/U10/);
  expect(screen.queryByText(/U11/)).toBeNull();
  fireEvent.click(screen.getByText('Весь клуб'));
  expect(screen.getByText(/U11/).closest('button')).toBeNull();
  fireEvent.click(screen.getByText(/U10/));
  await screen.findByText('Назад');
  fireEvent.click(screen.getByText('Назад'));
  await screen.findByText(/U11/);
  expect(fake.rpcCalls('coach_today')).toHaveLength(6);
});
it('retries only the failed block without hiding the match or inventing attendance', async () => {
  let fail = true;
  fake.rpc.coach_today = ({ p_block }) => p_block === 'pending' && fail ? { error: { message: 'offline' } }
    : data(p_block === 'match' ? [{ id: 'm', team: 'U10', opponent: 'Test FC', day: row.day, time: '19:00' }] : []);
  render(<CoachToday groups={groups} />);
  await screen.findByText(/Test FC/);
  expect(screen.queryByText('Нет незакрытых занятий')).toBeNull();
  fail = false;
  fireEvent.click(screen.getByText('Повторить'));
  await screen.findByText('Нет незакрытых занятий');
  expect(fake.rpcCalls('coach_today')).toHaveLength(4);
});
it('shows loading before any results', () => {
  fake.hang = true;
  render(<CoachToday groups={groups} />);
  expect(screen.getAllByText('Загрузка…')).toHaveLength(3);
});
it('returns to the dashboard if the published match was withdrawn', async () => {
  fake.rpc.coach_today = ({ p_block }) => data(p_block === 'match' ? [{ id: 'm', team: 'U10', opponent: 'Test FC', day: row.day, time: '19:00' }] : []);
  render(<CoachToday groups={groups} />);
  fireEvent.click(await screen.findByText(/Test FC/));
  await screen.findByText('Матч больше недоступен');
  fireEvent.click(screen.getByText('Назад'));
  await screen.findByText(/Test FC/);
});
