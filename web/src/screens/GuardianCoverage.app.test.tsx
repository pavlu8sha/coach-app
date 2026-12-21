import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from '../App';
import { fake } from '../test/fakeSupabase';

describe('#901: admin Players route', () => {
  it('opens the read-only group snapshot, reuses the active roster and returns to Players', async () => {
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: 'club-a' }];
    fake.db.groups = [{ id: 'group-a', name: 'Synthetic U10', club_id: 'club-a' }];
    fake.db.players = [{ id: 'p1', full_name: 'Synthetic Alpha', club_id: 'club-a', group_id: 'group-a', status: 'active' }];
    fake.rpc.guardian_coverage = () => ({
      groups: [{ id: 'group-a', name: 'Synthetic U10' }],
      players: [
        { id: 'p1', name: 'Synthetic Alpha', group_id: 'group-a', linked: true },
        { id: 'p2', name: 'Synthetic Beta', group_id: null, linked: false },
      ],
    });
    render(<App />);
    const nav = within(await screen.findByRole('navigation', { name: 'Разделы' }));
    fireEvent.click(nav.getByRole('button', { name: 'Игроки' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Привязки родителей' }));
    expect(await screen.findByText('Привязано · 1 / 2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'group-a' } });
    expect(await screen.findByText('Привязано · 1 / 1')).toBeInTheDocument();
    expect(screen.queryByText('Synthetic Beta')).not.toBeInTheDocument();
    expect(fake.rpcCalls('guardian_coverage')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByRole('heading', { name: 'Игроки' })).toBeInTheDocument();
  });

  it('a coach has no coverage entry and does not request the admin snapshot', async () => {
    const group = { id: 'group-a', name: 'Synthetic U10', club_id: 'club-a' };
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach', club_id: 'club-a' }];
    fake.db.coach_groups = [{ user_id: 'u', groups: group }];
    fake.db.groups = [group];
    render(<App />);
    const nav = within(await screen.findByRole('navigation', { name: 'Разделы' }));
    fireEvent.click(nav.getByRole('button', { name: 'Группа' }));
    expect(screen.queryByRole('button', { name: 'Привязки родителей' })).not.toBeInTheDocument();
    expect(fake.rpcCalls('guardian_coverage')).toHaveLength(0);
  });
});
