import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import Schedule from './Schedule';
import { DirtyGuardHost } from '../nav';

describe('расписание групп родителя', () => {
  beforeEach(() => {
    fake.reset();
    fake.db.player_guardians = [{
      user_id: 'u',
      players: { id: 'p1', full_name: 'Тимофей', group_id: 'g1', groups: { name: 'U10-A' } },
    }];
    fake.db.weekly_schedule = [{ id: 's1', group_id: 'g1', weekday: 2, starts_at: '17:00', ends_at: '18:30', location: 'Красный парк', kind: 'Групповая', coaches: null }];
  });

  it('у U10-A видны ближайшие матчи команды U10 (без суффикса группы)', async () => {
    const future = new Date(Date.now() + 5 * 86400000).toLocaleDateString('en-CA');
    fake.db.matches = [
      { id: 'm1', team: 'U10', played_on: future, opponent: 'FC Morkinali', goals_for: null, goals_against: null },
      { id: 'm2', team: 'U11', played_on: future, opponent: 'Чужой', goals_for: null, goals_against: null },
    ];
    render(<Schedule />);
    expect(await screen.findByText('FC Morkinali')).toBeInTheDocument();
    expect(screen.queryByText('Чужой')).toBeNull();
  });

  it('правка 4: «Последние результаты» видны родителю с детьми и скрыты, если results=false (гость)', async () => {
    const past = new Date(Date.now() - 5 * 86400000).toLocaleDateString('en-CA');
    fake.db.matches = [{ id: 'm3', team: 'U10', played_on: past, opponent: 'FC Прошлый', goals_for: 2, goals_against: 1 }];
    const { unmount } = render(<Schedule />);
    expect(await screen.findByText('Последние результаты')).toBeInTheDocument();
    unmount();
    render(<Schedule results={false} />);
    await screen.findByText('Red Garden');
    expect(screen.queryByText('Последние результаты')).toBeNull();
    expect(screen.queryByText('FC Прошлый')).toBeNull();
  });
});

// #733: привязанный ребенок без группы отличается от «нет привязанных детей»
describe('расписание групп родителя: ребенок без группы (#733)', () => {
  const kid = (name: string, group: string | null) => ({
    user_id: 'u',
    consent_revoked_at: null,
    players: { id: `k-${name}`, full_name: name, group_id: group ? `g-${group}` : null, groups: group ? { name: group } : null },
  });
  const noLink = /подтвердит связь/;

  beforeEach(() => {
    fake.reset();
    fake.db.weekly_schedule = [{ id: 's1', group_id: 'g-U10-A', weekday: 2, starts_at: '17:00', ends_at: '18:30', location: 'Красный парк', kind: 'Групповая', coaches: null }];
    fake.db.matches = [];
  });

  it('нет привязанных детей: прежнее пустое состояние (#730 не меняется)', async () => {
    fake.db.player_guardians = [];
    render(<Schedule />);
    expect(await screen.findByText('Пока пусто')).toBeInTheDocument();
    expect(screen.getByText(noLink)).toBeInTheDocument();
    expect(screen.queryByText('Группа еще не назначена')).toBeNull();
  });

  it('один ребенок без группы: состояние «Группа еще не назначена», без слов о неподтвержденной связи', async () => {
    fake.db.player_guardians = [kid('Тимофей Иванов', null)];
    render(<Schedule />);
    expect(await screen.findByText('Группа еще не назначена')).toBeInTheDocument();
    expect(screen.getByText(/Тимофей Иванов/)).toBeInTheDocument();
    expect(screen.queryByText(noLink)).toBeNull();
    expect(screen.queryByText('Пока пусто')).toBeNull();
  });

  it('несколько детей, один без группы: группа показана, ребенок без группы не исчезает и не получает чужое расписание', async () => {
    fake.db.player_guardians = [kid('Тимофей Иванов', 'U10-A'), kid('Мария Иванова', null)];
    render(<Schedule />);
    expect(await screen.findByText('Red Garden')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'U10-A' })).toBeInTheDocument();
    const card = screen.getByText('Группа еще не назначена').closest('section')!;
    expect(card).toHaveTextContent('Мария Иванова');
    expect(card).not.toHaveTextContent('Красный парк');
    expect(card).not.toHaveTextContent('Тимофей Иванов');
    expect(screen.queryByText(noLink)).toBeNull();
  });

  it('все дети с группами: карточки групп как раньше, заметки нет', async () => {
    fake.db.player_guardians = [kid('Тимофей Иванов', 'U10-A')];
    render(<Schedule />);
    expect(await screen.findByText('Red Garden')).toBeInTheDocument();
    expect(screen.queryByText('Группа еще не назначена')).toBeNull();
  });

  it('администратор (all): карточка «Группа еще не назначена» не показывается', async () => {
    fake.db.groups = [{ id: 'g-U10-A', name: 'U10-A' }];
    fake.db.player_guardians = [kid('Мария Иванова', null)];
    render(<Schedule all editable={false} />);
    expect(await screen.findByText('Red Garden')).toBeInTheDocument();
    expect(screen.queryByText('Группа еще не назначена')).toBeNull();
  });
  it('ДС-21: при двух групповых слотах в день кнопка «На один день» только у первого', async () => {
    fake.db.groups = [{ id: 'g-U10-A', name: 'U10-A' }];
    fake.db.weekly_schedule = [
      { id: 's1', group_id: 'g-U10-A', weekday: 2, starts_at: '17:00', ends_at: '18:30', location: 'Красный парк', kind: 'Групповая', coaches: null },
      { id: 's9', group_id: 'g-U10-A', weekday: 2, starts_at: '19:00', ends_at: '20:30', location: 'Красный парк', kind: 'Групповая', coaches: null },
    ];
    render(<><Schedule all editable /><DirtyGuardHost /></>);
    await screen.findByRole('button', { name: /На один день: U10-A, Вт 17:00/ });
    expect(screen.queryByRole('button', { name: /На один день: U10-A, Вт 19:00/ })).toBeNull();
  });
  it('ДС-15: у администратора на групповой тренировке кнопка «На один день» открывает форму на ближайшую дату этого дня недели; родитель кнопки не видит', async () => {
    fake.db.groups = [{ id: 'g-U10-A', name: 'U10-A' }];
    fake.rpc.schedule_day_changes_list = () => [];
    const { unmount } = render(<><Schedule all editable /><DirtyGuardHost /></>);
    fireEvent.click(await screen.findByRole('button', { name: /На один день: U10-A, Вт 17:00/ }));
    const date = (await screen.findByLabelText('Дата')) as HTMLInputElement;
    expect(new Date(date.value + 'T12:00:00').getDay()).toBe(2); // вторник
    expect(date.value >= new Date().toLocaleDateString('en-CA')).toBe(true);
    unmount();
    fake.db.player_guardians = [kid('Мария Иванова', 'U10-A')];
    render(<Schedule />);
    await screen.findByText('Red Garden');
    expect(screen.queryByRole('button', { name: /На один день/ })).toBeNull();
  });
});


describe('расписание: ограниченная параллельность (#1516)', () => {
  const seed = () => {
    fake.db.groups = Array.from({ length: 5 }, (_, i) => ({ id: 'g' + i, name: 'Test-' + i }));
    fake.db.weekly_schedule = fake.db.groups.map((g, i) => ({ id: 's' + i, group_id: g.id, weekday: 2, starts_at: '17:00', ends_at: null, location: 'Synthetic place ' + i, kind: 'Групповая', coaches: null }));
    fake.db.matches = [];
  };

  it('слоты и матчи независимы, не более четырех чтений одновременно; не рисуется частично пустой экран', async () => {
    seed();
    const slots = fake.hold('weekly_schedule');
    const matches = Array.from({ length: 5 }, () => fake.hold('matches'));
    const from = vi.spyOn(supabase, 'from');
    render(<Schedule all editable={false} />);
    const count = (name: string) => from.mock.calls.filter(c => c[0] === name).length;
    await waitFor(() => { expect(count('weekly_schedule')).toBe(1); expect(count('matches')).toBe(3); });
    expect(screen.queryByText('Synthetic place 0')).toBeNull();
    await act(async () => slots.release());
    await waitFor(() => expect(count('matches')).toBe(4));
    expect(screen.queryByText('Synthetic place 0')).toBeNull();
    await act(async () => matches[0].release());
    await waitFor(() => expect(count('matches')).toBe(5));
    await act(async () => matches.slice(1).forEach(m => m.release()));
    for (let i = 0; i < 5; i++) expect(await screen.findByText('Synthetic place ' + i)).toBeInTheDocument();
  });

  it.each(['weekly_schedule', 'matches'])('при ошибке %s не показывает неполные группы, повтор восстанавливает расписание', async table => {
    seed();
    fake.errors[table] = 'offline';
    render(<Schedule all editable={false} />);
    expect(await screen.findByText('Не удалось загрузить расписание')).toBeInTheDocument();
    expect(screen.queryByText('Synthetic place 0')).toBeNull();
    delete fake.errors[table];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Synthetic place 0')).toBeInTheDocument();
    expect(await screen.findByText('Synthetic place 4')).toBeInTheDocument();
  });

  it('отменяет чтение слотов и матчей при уходе или ошибке соседнего запроса', async () => {
    seed();
    const pending = fake.hold('weekly_schedule');
    const signals: AbortSignal[] = [];
    const original = supabase.from;
    const spy = vi.spyOn(supabase, 'from').mockImplementation((name: unknown) => {
      const query = original(name);
      query.abortSignal = (signal: AbortSignal) => { signals.push(signal); return query; };
      return query;
    });
    try {
      const view = render(<Schedule all editable={false} />);
      await waitFor(() => expect(signals.length).toBeGreaterThanOrEqual(5));
      expect(signals.every(s => !s.aborted)).toBe(true);
      await act(async () => pending.release({ error: { message: 'offline' } }));
      expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
      expect(signals.every(s => s.aborted)).toBe(true);
      const count = signals.length;
      const retry = fake.hold('weekly_schedule');
      fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
      await waitFor(() => expect(signals.length).toBeGreaterThan(count + 1));
      expect(signals.slice(count).every(s => !s.aborted)).toBe(true);
      view.unmount();
      expect(signals.every(s => s.aborted)).toBe(true);
      retry.release();
    } finally {
      spy.mockRestore();
    }
  });

  it('после ухода с экрана завершение запросов не начинает новые чтения', async () => {
    seed();
    const slots = fake.hold('weekly_schedule');
    const matches = Array.from({ length: 3 }, () => fake.hold('matches'));
    const from = vi.spyOn(supabase, 'from');
    const { unmount } = render(<Schedule all editable={false} />);
    const count = (name: string) => from.mock.calls.filter(c => c[0] === name).length;
    await waitFor(() => { expect(count('weekly_schedule')).toBe(1); expect(count('matches')).toBe(3); });
    unmount();
    await act(async () => { slots.release(); matches.forEach(m => m.release()); });
    expect(count('weekly_schedule')).toBe(1);
    expect(count('matches')).toBe(3);
  });

  it('при повторном открытии читает данные заново и не использует старые строки', async () => {
    seed();
    const { unmount } = render(<Schedule all editable={false} />);
    expect(await screen.findByText('Synthetic place 0')).toBeInTheDocument();
    unmount();
    fake.db.weekly_schedule[0].location = 'Updated test place';
    render(<Schedule all editable={false} />);
    expect(await screen.findByText('Updated test place')).toBeInTheDocument();
    expect(screen.queryByText('Synthetic place 0')).toBeNull();
  });
});
