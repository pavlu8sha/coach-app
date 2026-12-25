import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { supabase } from '../lib/supabase';
import ParentCalendar from './ParentCalendar';

const day = '2027-01-01';
const child = (id: string, name: string) => ({ player_id: id, full_name: name });
const match = (id: string, title: string, event_time: string | null = null) => ({
  event_id: `match:${id}`, event_date: day, event_time, event_type: 'match', title, location: null,
  event_status: 'upcoming', attendance_status: null,
});
const camp = { ...match('camp1', 'Тестовый сбор'), event_id: `camp:c1:${day}`, event_type: 'camp' };
const kind = (id: string, tournament_kind: string) => ({ match_id: id, tournament_name: 'Тестовый турнир', tournament_kind, match_kind: null });
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T21:30:00Z'));
  fake.rpc.my_children = () => [child('p1', 'Анна')];
});
afterEach(() => vi.useRealTimers());

describe('#1516: независимая загрузка календаря и сведений о матчах', () => {
  it('поздние сборы не отменяют уже начатые чтения тех же матчей; время и вид появляются из первого ответа', async () => {
    fake.rpc.parent_calendar = () => [match('m1', 'Первый матч'), match('m2', 'Второй матч')];
    const additions = deferred<unknown>();
    const labels = deferred<unknown>();
    fake.rpc.parent_calendar_additions = () => additions.promise;
    fake.rpc.match_tournaments = () => labels.promise;
    fake.db.matches = [{ id: 'm1', starts_at: `${day}T14:30:00+04:00` }];
    const times = fake.hold('matches');
    const from = vi.spyOn(supabase, 'from');
    const matchReads = () => from.mock.calls.filter(([table]) => table === 'matches').length;
    render(<ParentCalendar />);
    expect(await screen.findByText('Первый матч')).toBeInTheDocument();
    await waitFor(() => {
      expect(fake.rpcCalls('match_tournaments')).toEqual([{ p_match_ids: ['m1', 'm2'] }]);
      expect(matchReads()).toBe(1);
    });
    await act(async () => additions.resolve([camp]));
    expect(screen.getByText('Тестовый сбор')).toBeInTheDocument();
    expect(fake.rpcCalls('match_tournaments')).toHaveLength(1);
    expect(matchReads()).toBe(1);
    await act(async () => {
      times.release();
      labels.resolve([kind('m2', 'cup')]);
    });
    expect(within(screen.getByText('Первый матч').closest('article')!).getByText('14:30')).toBeInTheDocument();
    expect(within(screen.getByText('Второй матч').closest('article')!).getByText('Матч кубка')).toBeInTheDocument();
    expect(fake.rpcCalls('match_tournaments')).toHaveLength(1);
    expect(matchReads()).toBe(1);
  });

  it('при смене выбранного ребенка с тем же матчем сведения перечитываются, новые события и выбор сохранены', async () => {
    fake.rpc.my_children = () => [child('p1', 'Анна'), child('p2', 'Борис')];
    fake.rpc.parent_calendar = ({ p_player }) => [match('m1', p_player === 'p1' ? 'Матч Анны' : 'Матч Бориса')];
    let reads = 0;
    fake.rpc.match_tournaments = () => [kind('m1', ++reads === 1 ? 'cup' : 'championship')];
    render(<ParentCalendar />);
    expect(await screen.findByText('Матч кубка')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Ребенок' }), { target: { value: 'p2' } });
    expect(await screen.findByText('Матч Бориса')).toBeInTheDocument();
    expect(await screen.findByText('Матч чемпионата')).toBeInTheDocument();
    expect(screen.queryByText('Матч Анны')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Ребенок' })).toHaveValue('p2');
    expect(screen.getByRole('button', { name: /^1 января 2027/ })).toHaveAttribute('aria-pressed', 'true');
    expect(fake.rpcCalls('match_tournaments')).toEqual([{ p_match_ids: ['m1'] }, { p_match_ids: ['m1'] }]);
  });

  it('повтор дополнений после ошибки не скрывает матч и не повторяет чтение его метаданных', async () => {
    fake.rpc.parent_calendar = () => [match('m1', 'Первый матч')];
    fake.rpc.match_tournaments = () => [kind('m1', 'cup')];
    let failed = true;
    fake.rpc.parent_calendar_additions = () => failed ? { error: { message: 'network' } } : [camp];
    render(<ParentCalendar />);
    expect(await screen.findByText('Не удалось загрузить мероприятия и сборы')).toBeInTheDocument();
    expect(await screen.findByText('Матч кубка')).toBeInTheDocument();
    failed = false;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Тестовый сбор')).toBeInTheDocument();
    expect(screen.getByText('Матч кубка')).toBeInTheDocument();
    expect(fake.rpcCalls('parent_calendar_additions')).toHaveLength(2);
    expect(fake.rpcCalls('match_tournaments')).toHaveLength(1);
  });

  it('нет матчей — не запрашиваем их время и вид, событие тренировки остается', async () => {
    fake.rpc.parent_calendar = () => [{ ...match('t1', 'Тестовая тренировка', '17:00:00'), event_id: 'training:t1', event_type: 'training' }];
    const from = vi.spyOn(supabase, 'from');
    render(<ParentCalendar />);
    expect(await screen.findByText('Тестовая тренировка')).toBeInTheDocument();
    expect(fake.rpcCalls('match_tournaments')).toEqual([]);
    expect(from.mock.calls.filter(([table]) => table === 'matches')).toEqual([]);
  });
});
