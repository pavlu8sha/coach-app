import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from '../App';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';

describe('#901: admin Players route', () => {
  it('opens the read-only group snapshot, reuses the active roster and returns to Players', async () => {
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: 'club-a' }];
    fake.db.groups = [{ id: 'group-a', name: 'Synthetic U10', club_id: 'club-a' }];
    fake.db.players = [{ id: 'p1', full_name: 'Synthetic Alpha', club_id: 'club-a', group_id: 'group-a', status: 'active' }];
    fake.rpc.player_access_coverage = () => ({
      groups: [{ id: 'group-a', name: 'Synthetic U10' }],
      players: [
        { id: 'p1', name: 'Synthetic Alpha', group_id: 'group-a', linked: true, child_active: false },
        { id: 'p2', name: 'Synthetic Beta', group_id: null, linked: false, child_active: false },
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
    expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1);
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
    expect(fake.rpcCalls('player_access_coverage')).toHaveLength(0);
  });
  it('discards a pending coverage snapshot when the admin changes account', async () => {
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: 'club-a' },
      { id: 'parent-b', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = [{ user_id: 'parent-b', players: { id: 'child-b', full_name: 'Synthetic child B' } }];
    const auth = mockShellAuth();
    let release!: (value: unknown) => void;
    fake.rpc.player_access_coverage = () => new Promise(resolve => { release = resolve; });
    try {
      render(<App />);
      fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Игроки' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Привязки родителей' }));
      await waitFor(() => expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1));
      await auth.change('SIGNED_IN', 'parent-b');
      await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Оплата' })).toBeInTheDocument());
      await act(async () => release({ groups: [{ id: 'a', name: 'Private old group' }],
        players: [{ id: 'p1', name: 'Synthetic old player', group_id: 'a', linked: true, child_active: false }] }));
      expect(screen.queryByText('Private old group')).toBeNull();
      expect(screen.queryByText('Synthetic old player')).toBeNull();
      expect(screen.queryByText('Привязано · 1 / 1')).toBeNull();
      expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1);
    } finally { auth.restore(); }
  });

});
