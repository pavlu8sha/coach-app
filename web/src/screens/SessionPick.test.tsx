import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import SessionPick from './SessionPick';

afterEach(() => { vi.useRealTimers(); });

it.each([
  ['2026-03-31T19:59:59Z', false],
  ['2026-03-31T20:00:01Z', true],
] as const)('opens attendance at midnight in Tbilisi (%s)', async (instant, canMark) => {
  vi.setSystemTime(new Date(instant));
  fake.rpc.session_move_candidates = () => [
    { day: '2026-03-29', starts: '17:00:00', state: 'free', moved_to: null, session_id: null },
  ];
  fake.db.sessions = [];
  render(<SessionPick gid="g1" date="2026-04-01" scheduled={false}>{() => <div>Список игроков</div>}</SessionPick>);
  expect(await screen.findByRole('button', { name: 'Запланировать перенос' })).toBeEnabled();
  expect(screen.queryByText('Список игроков') !== null).toBe(canMark);
});

it('loads an old day even after more than 200 newer special sessions', async () => {
  fake.rpc.session_move_candidates = () => [];
  const selected = { id: 'old', group_id: 'g1', class: 'unscheduled', starts_at: '2025-02-03T14:00:00Z', source_key: 'ATT|2025-02-03|unscheduled|1800', moved_from: null };
  fake.db.sessions = [selected, ...Array.from({ length: 201 }, (_, i) => ({
    ...selected, id: 'new-' + i, starts_at: '2026-02-01T14:00:00Z', source_key: 'ATT|2026-02-01|unscheduled|1800',
  }))];
  render(<SessionPick gid="g1" date="2025-02-03" scheduled={false}>{() => null}</SessionPick>);
  expect(await screen.findByRole('button', { name: 'Внеплановая · 18:00' })).toBeInTheDocument();
});
