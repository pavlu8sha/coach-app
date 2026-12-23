import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { supabase } from '../lib/supabase';
import Admin from './Admin';
import ParentsRoster from './ParentsRoster';

const parent = (id: string, name: string) => ({ id, display_name: name, telegram_id: '9223372036854775807', chosen_role: 'parent', is_admin: false });
const player = (id: string, name: string, group_id: string | null = 'g1') => ({ id, full_name: name, group_id });
const pair = (user_id: string, player_id: string) => ({ user_id, player_id });
const fixture = () => ({
  actor_id: 'u', club_id: 'c1',
  users: [parent('u1', 'Анна'), parent('u2', 'Борис'), parent('u3', 'Вера')],
  unknown_users: [{ ...parent('u4', 'Гость без клуба'), linked_count: 1, pending_count: 0 },
    { ...parent('u5', 'Запрос без клуба'), linked_count: 0, pending_count: 1 }],
  guards: [pair('u1','p1')], reqs: [pair('u3','p2')],
  players: [player('p1','Алексей Петров'), player('p2','Мария Сидорова'), player('p3','Олег Иванов',null), player('p4','Михаил Иванов')],
  groups: [{ id: 'g1', name: 'U9' }], covered_players: ['p1','p4'],
});
afterEach(() => { delete (supabase as any).auth.onAuthStateChange; });

describe('Запросы → Родители', () => {
  it('актуальные подтвержденные связи, ожидание, сироты и отдельная диагностика клуба', async () => {
    fake.db.link_requests = [];
    fake.db.data_requests = [];
    fake.rpc.parents_roster_snapshot = fixture;
    render(<Admin />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Родители' }));
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
    expect(screen.getByText('Анна')).toBeInTheDocument();
    expect(screen.getByText('Алексей Петров')).toBeInTheDocument();
    expect(screen.getByText('Вошли, но ребенка не привязали')).toBeInTheDocument();
    expect(screen.getByText('Борис')).toBeInTheDocument();
    expect(screen.getByText('Запрос ждет подтверждения: Мария Сидорова')).toBeInTheDocument();
    expect(screen.getByText('Дети без привязанного родителя (2)')).toBeInTheDocument();
    expect(screen.getByText('Олег Иванов')).toBeInTheDocument();
    expect(screen.queryByText('Михаил Иванов')).toBeNull();
    const diagnostic = screen.getByText('Родители: клуб не определен').closest('details')!;
    fireEvent.click(within(diagnostic).getByText('Родители: клуб не определен'));
    expect(within(diagnostic).getByText('Гость без клуба')).toBeInTheDocument();
    expect(within(diagnostic).getByText('Привязан')).toBeInTheDocument();
    expect(within(diagnostic).getByText('Ждет')).toBeInTheDocument();
    expect(within(diagnostic).queryByRole('button', { name: /Напомнить/ })).toBeNull();
    expect(fake.rpcCalls('parents_roster_snapshot')).toHaveLength(1);
  });

  it('ошибка RPC и повтор: не отображает ложный нулевой список', async () => {
    fake.rpc.parents_roster_snapshot = () => ({ error: { message: 'forbidden' } });
    render(<ParentsRoster />);
    await screen.findByText('Не удалось загрузить родителей');
    expect(screen.queryByText('Привязали ребенка (0)')).toBeNull();
    fake.rpc.parents_roster_snapshot = fixture;
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
  });

  it.each([
    () => ({ ...fixture(), actor_id: 'wrong' }),
    () => ({ ...fixture(), users: null }),
    () => ({ ...fixture(), unknown_users: [{ ...fixture().users[0], linked_count: 0, pending_count: 0 }] }),
    () => ({ ...fixture(), covered_players: [] }),
    () => ({ ...fixture(), guards: [pair('foreign','p1')] }),
    () => [fixture()],
  ])('не отображает некорректный или чужой снимок', async get => {
    fake.rpc.parents_roster_snapshot = get;
    render(<ParentsRoster />);
    await screen.findByText('Не удалось загрузить родителей');
    expect(screen.queryByText('Анна')).toBeNull();
    expect(screen.queryByText('Привязали ребенка (0)')).toBeNull();
  });

  it('поздний ответ старого аккаунта не виден после смены актера', async () => {
    let resolve!: (x: unknown) => void;
    let callback!: (event: string, session: unknown) => void;
    (supabase as any).auth.onAuthStateChange = (fn: typeof callback) => {
      callback = fn;
      return { data: { subscription: { unsubscribe() {} } } };
    };
    fake.rpc.parents_roster_snapshot = () => new Promise(ok => { resolve = ok; });
    render(<ParentsRoster />);
    await waitFor(() => expect(fake.rpcCalls('parents_roster_snapshot')).toHaveLength(1));
    fake.user = { id: 'new' };
    fake.rpc.parents_roster_snapshot = () => ({ ...fixture(), actor_id: 'new', users: [], guards: [], reqs: [], unknown_users: [], players: [], covered_players: [] });
    act(() => callback('SIGNED_IN', { user: { id: 'new' } }));
    expect(await screen.findByText('Привязали ребенка (0)')).toBeInTheDocument();
    await act(async () => resolve(fixture()));
    expect(screen.queryByText('Анна')).toBeNull();
    expect(screen.getByText('Привязали ребенка (0)')).toBeInTheDocument();
  });
});
