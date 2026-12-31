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
const count = () => screen.getByText(/^\d+$/, { selector: '.ks-series-count' });

afterEach(() => setLangForTests(null));

describe('серия на главной (#1111)', () => {
  it('использует показатели сервера, показывает цель и остаток без чтения журнала', async () => {
    fake.errors.points_ledger = 'не читать журнал';
    fake.rpc.points_series_info = () => series();
    render(<AttendanceSeriesCard playerId="p1" />);
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(await screen.findByText('Еще 2 до бонуса')).toBeInTheDocument();
    expect(count()).toHaveTextContent(/^4$/);
    expect(screen.getByText('Рекорд 8')).toBeInTheDocument();
    expect(screen.getByText('4 из 6 тренировок')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', '6');
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '4');
    expect(fake.rpcCalls('points_series_info')).toEqual([{ p: 'p1' }]);
  });
  it('сбой и пустой ответ не превращаются в нулевую серию, повтор читает реальный ноль', async () => {
    fake.rpc.points_series_info = () => ({ error: { message: 'offline' } });
    render(<AttendanceSeriesCard playerId="p1" />);
    expect(await screen.findByText('Не удалось загрузить серию посещений.')).toBeInTheDocument();
    expect(screen.queryByText(/^\d+$/, { selector: '.ks-series-count' })).toBeNull();
    fake.rpc.points_series_info = () => null;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку серии' }));
    expect(await screen.findByText('Не удалось загрузить серию посещений.')).toBeInTheDocument();
    expect(screen.queryByText(/^\d+$/, { selector: '.ks-series-count' })).toBeNull();
    fake.rpc.points_series_info = () => series({ current: 0, record: 8, remaining: 6 });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку серии' }));
    expect(await screen.findByText('Новая серия начнется с ближайшего занятия.')).toBeInTheDocument();
    expect(count()).toHaveTextContent(/^0$/);
  });
  it('следующая цель отсутствует по ответу сервера, не выдумывается следующий порог', async () => {
    fake.rpc.points_series_info = () => series({ current: 48, record: 48, next_threshold: null, next_bonus: null, remaining: null });
    render(<AttendanceSeriesCard playerId="p1" />);
    await screen.findByText(/^\d+$/, { selector: '.ks-series-count' });
    expect(count()).toHaveTextContent(/^48$/);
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
    expect(count()).toHaveTextContent(/^3$/);
    await act(async () => pending.p1(series()));
    expect(count()).toHaveTextContent(/^3$/);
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
    expect(count()).toHaveTextContent(/^12$/);
    expect(screen.queryByText(/Поздравляем!/)).toBeNull();
  });

  it('ошибка и несогласованный рубеж не скрывают серию и не показывают неподтвержденный бонус', async () => {
    fake.rpc.points_series_info = () => earnedSeries();
    fake.errors.points_ledger = 'offline';
    const first = render(<AttendanceSeriesCard playerId="p1" />);
    await act(async () => {});
    expect(count()).toHaveTextContent(/^12$/);
    expect(screen.queryByText(/Поздравляем!/)).toBeNull();
    first.unmount();
    delete fake.errors.points_ledger;
    fake.db.points_ledger = [award({ components: { threshold: 24 } })];
    await act(async () => { render(<AttendanceSeriesCard playerId="p1" />); });
    expect(screen.queryByText(/Поздравляем!/)).toBeNull();
    expect(count()).toHaveTextContent(/^12$/);
  });

  it('позднее начисление первого ребенка не появляется у второго после смены', async () => {
    fake.rpc.points_series_info = () => earnedSeries();
    fake.db.points_ledger = [award(), award({ id: 'b1', player_id: 'p2', points: 5 })];
    const pending = fake.hold('points_ledger');
    const { rerender } = render(<AttendanceSeriesCard playerId="p1" />);
    await screen.findByText(/^\d+$/, { selector: '.ks-series-count' });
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
    expect(await screen.findByText('1 to the bonus')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Training streak' })).toBeInTheDocument();
    expect(count()).toHaveTextContent(/^11$/);
    expect(screen.getByText('Best 12')).toBeInTheDocument();
    expect(screen.getByText('11 of 12 sessions')).toBeInTheDocument();
    expect(await screen.findByText('Congratulations! Bonus +1')).toBeInTheDocument();
  });
});

describe('мотивационная карточка (#1517)', () => {
  it('макет 3/6: шесть сегментов и три заполнены, цель, бонус, рекорд и подпись из ответа', async () => {
    fake.rpc.points_series_info = () => series({ current: 3, record: 3, remaining: 3 });
    const { container } = render(<AttendanceSeriesCard playerId="p1" embedded />);
    expect(await screen.findByText('Еще 3 до бонуса')).toBeInTheDocument();
    expect(count()).toHaveTextContent(/^3$/);
    expect(screen.getByText('Рекорд 3')).toBeInTheDocument();
    expect(screen.getByText('тренировки подряд')).toBeInTheDocument();
    expect(screen.getByText('Отличный старт!')).toBeInTheDocument();
    expect(screen.getByText('+1 балл')).toBeInTheDocument();
    expect(screen.getByText('3 из 6 тренировок')).toBeInTheDocument();
    expect(screen.getByText('Ближайшая цель: 6')).toBeInTheDocument();
    expect(container.querySelectorAll('.ks-series-segments span')).toHaveLength(6);
    expect(container.querySelectorAll('.ks-series-segments [data-filled="true"]')).toHaveLength(3);
    expect(screen.getByRole('progressbar', { name: 'До бонуса за 6 тренировок (+1)' })).toHaveAttribute('value','3');
  });

  it.each([12, 24, 48, 101])('порог %s: компактная полоса, точный прогресс; не выдумывает начисление', async threshold => {
    fake.rpc.points_series_info = () => series({ current: 6, record: 6, next_threshold: String(threshold), next_bonus: '17', remaining: threshold - 6 });
    const { container } = render(<AttendanceSeriesCard playerId="p1"/>);
    expect(await screen.findByText('Еще ' + (threshold - 6) + ' до бонуса')).toBeVisible();
    expect(screen.getByText('+17 баллов')).toBeVisible();
    expect(screen.getByText('Ближайшая цель: ' + threshold)).toBeVisible();
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', String(threshold));
    expect(container.querySelector('.ks-series-segments')).toBeNull();
    expect((container.querySelector('.ks-series-track span') as HTMLElement).style.width).toBe(100 * 6 / threshold + '%');
    expect(screen.queryByText(/Поздравляем/)).toBeNull();
  });

  it('единственное занятие и единственный балл в обеих локалях', async () => {
    fake.rpc.points_series_info = () => series({ current: 1, record: 1, remaining: 5 });
    const view = render(<AttendanceSeriesCard playerId="p1"/>);
    expect(await screen.findByText('тренировка подряд')).toBeVisible();
    expect(screen.getByText('+1 балл')).toBeVisible();
    view.unmount();
    setLangForTests('en');
    render(<AttendanceSeriesCard playerId="p1"/>);
    expect(await screen.findByText('training session in a row')).toBeVisible();
    expect(screen.getByText('+1 point')).toBeVisible();
  });

  it('при максимуме сохраняет рекорд и позитивную подпись; не рисует пустой выдуманный бонус', async () => {
    fake.rpc.points_series_info = () => series({ current: 48, record: 50, next_threshold: null, next_bonus: null, remaining: null });
    render(<AttendanceSeriesCard playerId="p1"/>);
    expect(await screen.findByText('Следующей цели пока нет.')).toBeVisible();
    expect(screen.getByText('Рекорд 50')).toBeVisible();
    expect(count()).toHaveTextContent('48');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText(/^\+\d+ /)).toBeNull();
  });
});
