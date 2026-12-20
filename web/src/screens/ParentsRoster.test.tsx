import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Admin from './Admin';

describe('Запросы → Родители', () => {
  it('показывает, кто привязал ребенка, кто ждет подтверждения, кто нет и детей без родителя', async () => {
    fake.db.link_requests = [];
    fake.db.data_requests = [];
    fake.db.users = [
      { id: 'u1', display_name: 'Анна', telegram_id: 1, chosen_role: 'parent', is_admin: false },
      { id: 'u2', display_name: 'Борис', telegram_id: 2, chosen_role: 'parent', is_admin: false },
      { id: 'u3', display_name: 'Вера', telegram_id: 3, chosen_role: 'parent', is_admin: false },
      { id: 'u4', display_name: 'Тренер', telegram_id: 4, chosen_role: 'coach', is_admin: false },
    ];
    fake.db.players = [
      { id: 'p1', full_name: 'Алексей Петров', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Мария Сидорова', group_id: 'g1', status: 'active' },
      { id: 'p3', full_name: 'Олег Иванов', group_id: null, status: 'active' },
    ];
    fake.db.player_guardians = [{ user_id: 'u1', player_id: 'p1' }];
    fake.db.groups = [{ id: 'g1', name: 'U9' }];
    render(<Admin />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Родители' }));
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
    expect(screen.getByText('Анна')).toBeInTheDocument();
    expect(screen.getByText('Алексей Петров')).toBeInTheDocument();
    expect(screen.getByText('Вошли, но ребенка не привязали')).toBeInTheDocument();
    expect(screen.getByText('Борис')).toBeInTheDocument();
    expect(screen.queryByText('Тренер')).toBeNull();
    expect(screen.getByText('Дети без привязанного родителя (2)')).toBeInTheDocument();
    expect(screen.getByText('Олег Иванов')).toBeInTheDocument();
  });

  // #1331: «Привязан» только при действующем доступе (parent_access_ok на сервере), а не по наличию строки связи
  const base = () => {
    fake.db.link_requests = [];
    fake.db.data_requests = [];
    fake.db.users = [
      { id: 'u1', display_name: 'Анна', telegram_id: 1, chosen_role: 'parent', is_admin: false },
      { id: 'u2', display_name: 'Борис', telegram_id: 2, chosen_role: 'parent', is_admin: false },
    ];
    fake.db.players = [
      { id: 'p1', full_name: 'Алексей Петров', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Мария Сидорова', group_id: 'g1', status: 'active' },
    ];
    fake.db.groups = [{ id: 'g1', name: 'U9' }];
  };
  const open = async () => {
    render(<Admin />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Родители' }));
  };

  it('#1331: отозванная связь не показывается как «Привязан», смешанный аккаунт видит только доступного ребенка', async () => {
    base();
    fake.db.player_guardians = [
      { user_id: 'u1', player_id: 'p1', consent_revoked_at: null },
      { user_id: 'u1', player_id: 'p2', consent_revoked_at: '2026-12-01T10:00:00Z' },
      { user_id: 'u2', player_id: 'p2', consent_revoked_at: '2026-12-01T10:00:00Z' },
    ];
    // сервер (parent_access_ok) отдает только действующую связь
    fake.rpc.parents_roster_links = () => [{ user_id: 'u1', player_id: 'p1' }];
    await open();
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
    expect(screen.getAllByText('Привязан')).toHaveLength(1);
    expect(screen.getByText('Алексей Петров')).toBeInTheDocument();
    // у Анны в строке только доступный ребенок; Мария без доступного родителя попадает в список детей без родителя
    expect(screen.queryByText('Алексей Петров, Мария Сидорова')).toBeNull();
    expect(screen.getByText('Дети без привязанного родителя (1)')).toBeInTheDocument();
    expect(screen.getByText('Мария Сидорова')).toBeInTheDocument();
    // Борис только с отозванной связью: в группе «не привязали»
    expect(screen.getByText('Борис')).toBeInTheDocument();
    expect(screen.getByText('Не привязан')).toBeInTheDocument();
    expect(fake.rpcCalls('parents_roster_links')).toHaveLength(1);
  });

  it('#1331: доступ решает сервер (новая модель согласий): строка связи без доступа не дает «Привязан»', async () => {
    base();
    fake.db.player_guardians = [
      { user_id: 'u1', player_id: 'p1', consent_revoked_at: null },
      { user_id: 'u2', player_id: 'p2', consent_revoked_at: null },
    ];
    fake.rpc.parents_roster_links = () => [{ user_id: 'u1', player_id: 'p1' }];
    await open();
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
    expect(screen.getAllByText('Привязан')).toHaveLength(1);
    expect(screen.getByText('Дети без привязанного родителя (1)')).toBeInTheDocument();
    expect(screen.getByText('Мария Сидорова')).toBeInTheDocument();
  });

  it('#1331: ошибка загрузки связей показывается ошибкой с повтором, а не пустым списком', async () => {
    base();
    fake.db.player_guardians = [{ user_id: 'u1', player_id: 'p1', consent_revoked_at: null }];
    fake.rpc.parents_roster_links = () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.parents_roster_links in the schema cache' } });
    await open();
    expect(await screen.findByText('Не удалось загрузить родителей')).toBeInTheDocument();
    expect(screen.queryByText(/Привязали ребенка/)).toBeNull();
    expect(screen.queryByText(/Дети без привязанного родителя/)).toBeNull();
    // повтор после исправления сервера загружает список
    fake.rpc.parents_roster_links = () => [{ user_id: 'u1', player_id: 'p1' }];
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
  });
});
