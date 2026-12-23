import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentCalendar from './ParentCalendar';
import Sessions from './Sessions';

// Условия: docs/TRAINING_ABSENCE_ACCEPTANCE.md. Сейчас 22.12.2026 10:00 по Тбилиси (вторник).
const D = '2026-12-22';
const ev = (o: object) => ({ event_id: 'schedule:s1:' + D, event_date: D, event_time: '18:00:00', event_type: 'training', title: 'Тренировка по расписанию', location: null, event_status: 'upcoming', attendance_status: null, ...o });
const day = (o: object = {}) => ({ day: D, starts_at: '18:00:00', absent: false, until: null, can_change: true, ...o });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T06:00:00Z'));
  localStorage.clear();
  fake.reset();
  const kid = (id: string, full_name: string) => ({ user_id: 'u', player_id: id, players: { id, full_name, groups: { name: 'U9' } } });
  fake.db.player_guardians = [kid('p1', 'Аня'), kid('p2', 'Боря')];
  fake.rpc.parent_calendar = () => [ev({})];
});
afterEach(() => { vi.useRealTimers(); });

describe('«Не придем»: родитель', () => {
  it('НП-02, НП-03: предупреждает на один день, статус меняется', async () => {
    let absent = false;
    fake.rpc.training_absence_days = () => [day(absent ? { absent, until: D } : {})];
    fake.rpc.training_absence_set = () => { absent = true; return null; };
    render(<ParentCalendar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Не придем' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Не придем' }));
    await screen.findByRole('button', { name: 'Все-таки придем' });
    expect(fake.rpcCalls('training_absence_set')).toEqual([{ p_player: 'p1', p_from: D, p_to: D, p_absent: true }]);
    expect(screen.queryByText('По расписанию')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('НП-02: период требует даты в пределах 92 дней', async () => {
    fake.rpc.training_absence_days = () => [day()];
    fake.rpc.training_absence_set = () => null;
    render(<ParentCalendar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Не придем' }));
    const sheet = within(screen.getByRole('dialog'));
    // #1399: выбор дней — параметр формы, а не вкладки: группа кнопок с нажатым состоянием
    expect(within(sheet.getByRole('group', { name: 'Какие дни' })).getAllByRole('button').map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    fireEvent.click(sheet.getByText('До даты'));
    expect(sheet.getByRole('button', { name: 'До даты' })).toHaveAttribute('aria-pressed', 'true');
    const ok = sheet.getByRole('button', { name: 'Не придем' });
    expect(ok).toBeDisabled();
    expect(sheet.getByRole('button', { name: 'Назад' })).toBeEnabled(); // без даты окно можно закрыть
    const input = sheet.getByLabelText('Последний день пропуска');
    expect(input).toHaveAttribute('max', '2027-03-24');
    fireEvent.change(input, { target: { value: '2027-03-25' } });
    expect(ok).toBeDisabled();
    fireEvent.change(input, { target: { value: '2027-01-09' } });
    fireEvent.click(ok);
    await waitFor(() => expect(fake.rpcCalls('training_absence_set')).toEqual([{ p_player: 'p1', p_from: D, p_to: '2027-01-09', p_absent: true }]));
  });

  it('НП-04: один день снимается сразу, из периода можно снять все дни', async () => {
    fake.rpc.training_absence_set = () => null;
    fake.rpc.training_absence_days = () => [day({ absent: true, until: D })];
    const first = render(<ParentCalendar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Все-таки придем' }));
    await waitFor(() => expect(fake.rpcCalls('training_absence_set')).toEqual([{ p_player: 'p1', p_from: D, p_to: D, p_absent: false }]));
    first.unmount();
    fake.calls.length = 0;
    fake.rpc.training_absence_days = () => [day({ absent: true, until: '2027-01-09' })];
    render(<ParentCalendar />);
    expect(await screen.findByText('Не придем до 9 января включительно')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Все-таки придем' }));
    const sheet = within(screen.getByRole('dialog'));
    fireEvent.click(sheet.getByText('Все дни'));
    fireEvent.click(sheet.getByRole('button', { name: 'Все-таки придем' }));
    await waitFor(() => expect(fake.rpcCalls('training_absence_set')).toEqual([{ p_player: 'p1', p_from: D, p_to: '2027-01-09', p_absent: false }]));
  });

  it('НП-01, НП-05: кнопка только у предстоящей групповой, которую еще можно менять', async () => {
    fake.rpc.training_absence_days = () => [day()];
    fake.rpc.parent_calendar = () => [
      ev({}), ev({ event_id: 'schedule:s2', event_time: '16:00:00', title: 'Вратарская тренировка' }), ev({ event_id: 'individual:i', title: 'Индивидуальная тренировка' }),
      ev({ event_id: 'extra:e', title: 'Дополнительная тренировка' }), ev({ event_id: 'match:m', event_type: 'match', title: 'Матч' }), ev({ event_id: 'schedule:s3', event_status: 'cancelled', title: 'Тренировка отменена' }),
    ];
    const first = render(<ParentCalendar />);
    expect(await screen.findAllByRole('button', { name: 'Не придем' })).toHaveLength(1);
    first.unmount();
    fake.rpc.parent_calendar = () => [ev({})];
    fake.rpc.training_absence_days = () => [day({ absent: true, until: D, can_change: false })];
    render(<ParentCalendar />);
    expect(await screen.findByText('Не придем')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /придем/ })).toBeNull();
  });

  it('НП-05: отказ сервера виден, окно остается', async () => {
    fake.rpc.training_absence_days = () => [day()];
    fake.rpc.training_absence_set = () => ({ error: { code: '22023', message: 'training already started' } });
    render(<ParentCalendar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Не придем' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Не придем' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Тренировка уже началась');
  });

  it('НП-10: сбой показан рядом с расписанием и повторяется; без миграции ошибки нет', async () => {
    fake.rpc.training_absence_days = () => ({ error: { code: '500', message: 'boom' } });
    const first = render(<ParentCalendar />);
    expect(await screen.findByText(/Не удалось проверить предупреждения/)).toBeInTheDocument();
    expect(screen.getByText('Тренировка по расписанию')).toBeInTheDocument();
    fake.rpc.training_absence_days = () => [day()];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: 'Не придем' })).toBeInTheDocument();
    first.unmount();
    fake.rpc.training_absence_days = () => ({ error: { code: 'PGRST202', message: 'Could not find the function' } });
    render(<ParentCalendar />);
    expect(await screen.findByText('По расписанию')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('training_absence_days').length).toBeGreaterThan(2));
    expect(screen.queryByText(/Не удалось проверить/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Не придем' })).toBeNull();
  });

  it('НП-11: поздний ответ прежнего ребенка не показывается', async () => {
    let late: (v: unknown) => void = () => {};
    fake.rpc.training_absence_days = ({ p_player }) => p_player === 'p1' ? new Promise(r => { late = r; }) : [day()];
    render(<ParentCalendar />);
    await screen.findByText('По расписанию');
    fireEvent.change(screen.getByLabelText('Ребенок', { selector: 'select' }), { target: { value: 'p2' } });
    await screen.findByRole('button', { name: 'Не придем' });
    await act(async () => { late([day({ absent: true, until: D })]); });
    expect(screen.queryByRole('button', { name: 'Все-таки придем' })).toBeNull();
  });
});

describe('«Не придем»: тренер', () => {
  const seed = () => {
    fake.db.weekly_schedule = [{ group_id: 'g1', weekday: 2, starts_at: '18:00:00', kind: 'Групповая' }];
    fake.db.players = [{ id: 'p1', full_name: 'Аня', group_id: 'g1', status: 'active' }, { id: 'p2', full_name: 'Боря', group_id: 'g1', status: 'active' }, { id: 'p3', full_name: 'Вика', group_id: 'g1', status: 'active' }];
    fake.db.sessions = []; fake.db.attendance = []; fake.db.player_status_log = [];
  };
  it('НП-07, НП-08: видит, кого ждать, а отметки остаются пустыми', async () => {
    seed();
    fake.rpc.group_absences_on_date = () => [{ player_id: 'p1', until: D }, { player_id: 'p2', until: '2027-01-09', marked_by: 'Нина' }];
    render(<Sessions groups={[{ id: 'g1', name: 'U9' }]} />);
    expect(await screen.findByText('Ожидаем 1 из 3. Предупредили о пропуске: Аня, Боря.')).toBeInTheDocument();
    expect(fake.rpcCalls('group_absences_on_date')).toEqual([{ g: 'g1', d: D }]);
    const row = (n: RegExp) => within(screen.getByRole('group', { name: n }));
    expect(row(/Аня/).getByText('Не придет')).toBeInTheDocument();
    expect(row(/Боря/).getByText('Не придет до 9 января')).toBeInTheDocument();
    expect(row(/Боря/).getByText('Отметил родитель: Нина')).toBeInTheDocument(); // НП-07а
    expect(row(/Аня/).queryByText(/Отметил родитель/)).toBeNull(); // 0397 еще нет или аккаунт удален
    expect(row(/Вика/).queryByText(/Не придет/)).toBeNull();
    for (const b of screen.getAllByRole('button', { name: /^(Был|Не был)$/ })) expect(b).toHaveAttribute('aria-pressed', 'false');
  });
  it('НП-10: сбой предупреждений не мешает отмечать', async () => {
    seed();
    fake.rpc.group_absences_on_date = () => ({ error: { code: '500', message: 'boom' } });
    render(<Sessions groups={[{ id: 'g1', name: 'U9' }]} />);
    expect(await screen.findByText(/Не удалось проверить предупреждения/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /Аня/ })).toBeInTheDocument();
  });
});
