import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import AttendanceSeriesCard from './AttendanceSeriesCard';

const series = (over: Record<string, unknown> = {}) => ({
  current: 4, record: 8, next_threshold: '6', next_bonus: '1', remaining: 2, ...over,
});
const earnedSeries = (over: Record<string, unknown> = {}) => series({ current: 12, record: 15, current_from: '2026-12-02', next_threshold: '24', next_bonus: '4', remaining: 12, ...over });
const award = (over: Record<string, unknown> = {}) => ({ id: 'a1', player_id: 'p1', event_date: '2026-12-16', points: 2, source_type: 'series_bonus', components: { threshold: 12 }, status: 'active', ...over });
const metric = (label: string) => screen.getByText(label).parentElement?.querySelector('b');

afterEach(() => setLangForTests(null));

describe('серия на главной (#1111)', () => {
  it('использует показатели сервера, показывает цель и остаток без чтения журнала', async () => {
    fake.errors.points_ledger = 'не читать журнал';
    fake.rpc.points_series_info = () => series();
    render(<AttendanceSeriesCard playerId="p1" />);
    expect(screen.getByRole('status')).toHaveTextContent('Загрузка');
    expect(await screen.findByText('До бонуса за 6 тренировок (+1)')).toBeInTheDocument();
    expect(metric('Посещено подряд')).toHaveTextContent(/^4$/);
    expect(metric('Личный рекорд')).toHaveTextContent(/^8$/);
    expect(screen.getByText('осталось 2')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', '6');
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '4');
    expect(fake.rpcCalls('points_series_info')).toEqual([{ p: 'p1' }]);
  });
  it('сбой и пустой ответ не превращаются в нулевую серию, повтор читает реальный ноль', async () => {
    fake.rpc.points_series_info = () => ({ error: { message: 'offline' } });
    render(<AttendanceSeriesCard playerId="p1" />);
    expect(await screen.findByText('Не удалось загрузить серию посещений.')).toBeInTheDocument();
    expect(screen.queryByText('Посещено подряд')).toBeNull();
    fake.rpc.points_series_info = () => null;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку серии' }));
    expect(await screen.findByText('Не удалось загрузить серию посещений.')).toBeInTheDocument();
    expect(screen.queryByText('Посещено подряд')).toBeNull();
    fake.rpc.points_series_info = () => series({ current: 0, record: 8, remaining: 6 });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку серии' }));
    expect(await screen.findByText('Новая серия начнется с ближайшего занятия.')).toBeInTheDocument();
    expect(metric('Посещено подряд')).toHaveTextContent(/^0$/);
  });
  it('следующая цель отсутствует по ответу сервера, не выдумывается следующий порог', async () => {
    fake.rpc.points_series_info = () => series({ current: 48, record: 48, next_threshold: null, next_bonus: null, remaining: null });
    render(<AttendanceSeriesCard playerId="p1" />);
    await screen.findByText('Посещено подряд');
    expect(metric('Посещено подряд')).toHaveTextContent(/^48$/);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText(/До бонуса/)).toBeNull();
  });
  it('при смене ребенка предыдущий показатель исчезает, поздний ответ не подменяет новый', async () => {
    const pending: Record<string, (v: unknown) => void> = {};
    fake.rpc.points_series_info = ({ p }: { p: string }) => new Promise(r => { pending[p] = r; });
    const { rerender } = render(<AttendanceSeriesCard playerId="p1" />);
    await waitFor(() => expect(pending.p1).toBeDefined());
    rerender(<AttendanceSeriesCard playerId="p2" />);
    await waitFor(() => expect(pending.p2).toBeDefined());
    await act(async () => pending.p2(series({ current: 3, remaining: 3 })));
    expect(metric('Посещено подряд')).toHaveTextContent(/^3$/);
    await act(async () => pending.p1(series()));
    expect(metric('Посещено подряд')).toHaveTextContent(/^3$/);
  });
  it('поздравление только за последнюю действующую запись текущей серии, с фактической суммой и датой', async () => {
    fake.rpc.points_series_info = () => earnedSeries();
    fake.db.points_ledger = [
      award({ points: 3 }), // не угадываем сумму по рубежу
      award({ id: 'a0', event_date: '2026-12-08', points: 1, components: { threshold: 6 } }),
      award({ id: 'a2', event_date: '2026-12-17', points: 50, status: 'cancelled' }),
      award({ id: 'a3', event_date: '2026-12-18', points: 51, status: 'superseded' }),
      award({ id: 'a4', event_date: '2026-12-19', points: 99, player_id: 'p2' }),
      award({ id: 'a5', event_date: '2026-12-20', points: 20, source_type: 'manual' }),
    ];
    render(<AttendanceSeriesCard playerId="p1" />);
    expect(await screen.findByText('Поздравляем! Бонус +3')).toBeInTheDocument();
    expect(screen.getByText('Серия: 12 тренировок подряд · 16.12.2026')).toBeInTheDocument();
    expect(screen.getAllByText(/Поздравляем!/)).toHaveLength(1);
    expect(fake.writes('points_ledger')).toEqual([]);
  });

  it('достигнутый рубеж без подтвержденного начисления не создает поздравление, старые и отмененные записи не подходят', async () => {
    fake.rpc.points_series_info = () => earnedSeries();
    fake.db.points_ledger = [
      award({ event_date: '2026-12-01' }),
      award({ id: 'a2', status: 'cancelled' }),
      award({ id: 'a3', player_id: 'p2' }),
    ];
    await act(async () => { render(<AttendanceSeriesCard playerId="p1" />); });
    expect(metric('Посещено подряд')).toHaveTextContent(/^12$/);
    expect(screen.queryByText(/Поздравляем!/)).toBeNull();
  });

  it('ошибка и несогласованный рубеж не скрывают серию и не показывают неподтвержденный бонус', async () => {
    fake.rpc.points_series_info = () => earnedSeries();
    fake.errors.points_ledger = 'offline';
    const first = render(<AttendanceSeriesCard playerId="p1" />);
    await act(async () => {});
    expect(metric('Посещено подряд')).toHaveTextContent(/^12$/);
    expect(screen.queryByText(/Поздравляем!/)).toBeNull();
    first.unmount();
    delete fake.errors.points_ledger;
    fake.db.points_ledger = [award({ components: { threshold: 24 } })];
    await act(async () => { render(<AttendanceSeriesCard playerId="p1" />); });
    expect(screen.queryByText(/Поздравляем!/)).toBeNull();
    expect(metric('Посещено подряд')).toHaveTextContent(/^12$/);
  });

  it('позднее начисление первого ребенка не появляется у второго после смены', async () => {
    fake.rpc.points_series_info = () => earnedSeries();
    fake.db.points_ledger = [award(), award({ id: 'b1', player_id: 'p2', points: 5 })];
    const pending = fake.hold('points_ledger');
    const { rerender } = render(<AttendanceSeriesCard playerId="p1" />);
    await screen.findByText('Посещено подряд');
    await waitFor(() => expect(fake.holds.points_ledger).toHaveLength(0));
    rerender(<AttendanceSeriesCard playerId="p2" />);
    expect(await screen.findByText('Поздравляем! Бонус +5')).toBeInTheDocument();
    await act(async () => { pending.release(); });
    expect(screen.queryByText('Поздравляем! Бонус +2')).toBeNull();
    expect(screen.getByText('Поздравляем! Бонус +5')).toBeInTheDocument();
  });

  it('английские подписи и тот же серверный прогресс', async () => {
    setLangForTests('en');
    fake.rpc.points_series_info = () => series({ current: 11, record: 12, current_from: '2026-12-01', next_threshold: '12', next_bonus: '2', remaining: 1 });
    fake.db.points_ledger = [award({ points: 1, components: { threshold: 6 } })];
    render(<AttendanceSeriesCard playerId="p1" />);
    expect(await screen.findByText('Until the bonus for 12 sessions (+2)')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Attendance streak' })).toBeInTheDocument();
    expect(metric('Attended in a row')).toHaveTextContent(/^11$/);
    expect(metric('Personal best')).toHaveTextContent(/^12$/);
    expect(screen.getByText('1 left')).toBeInTheDocument();
    expect(await screen.findByText('Congratulations! Bonus +1')).toBeInTheDocument();
  });
});
