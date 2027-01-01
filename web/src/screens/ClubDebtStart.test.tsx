import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { clubDebtStartReset, clubDebtStartSaved, clubDebtStartScope, loadClubDebtStart, onClubDebtStartLost } from '../lib/clubDebtStart';
import { DEBT_START, DEBT_START_DEFAULT, ledgerStart, setDebtStart } from '../lib/debtSeason';
import { subscriptionDueMonths } from '../lib/cashDuesCalculation';
import ClubDebtStart, { debtStartMonths } from './ClubDebtStart';

// Начало долгов по абонементам (0486, #1107; docs/acceptance/club-debt-start-0486.md)
const calls = (name: string) => fake.calls.filter(c => c.kind === 'rpc' && c.name === name).map(c => c.args);
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T10:00:00Z') });
  fake.rpc.club_debt_start = () => ({ debt_start: '2026-09-01', can_change: true });
  fake.rpc.club_debt_start_preview = () => ({ debt_start: '2026-09-01', month: '2026-12-01', now: { debt: 470, players: 3 }, after: { debt: 200, players: 2 } });
  fake.rpc.club_debt_start_set = () => null;
});
afterEach(() => { vi.useRealTimers(); setDebtStart(DEBT_START_DEFAULT); });

const pick = async (m: string) => {
  const select = await screen.findByLabelText('Считать долги с месяца');
  fireEvent.change(select, { target: { value: m } });
  fireEvent.click(screen.getByRole('button', { name: 'Посмотреть, что изменится' }));
};

describe('экран', () => {
  it('сначала показывает, что станет с долгами, и только потом сохраняет', async () => {
    const onSaved = vi.fn();
    render(<ClubDebtStart clubId="c1" onSaved={onSaved} />);
    await pick('2026-12-01');
    expect(await screen.findByText('Долги сейчас: 470 ₾, игроков: 3.')).toBeInTheDocument();
    expect(screen.getByText('После смены: 200 ₾, игроков: 2.')).toBeInTheDocument();
    expect(calls('club_debt_start_preview')).toEqual([{ p_club: 'c1', p_month: '2026-12-01' }]);
    expect(calls('club_debt_start_set')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /^Считать с месяца/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Сохранено');
    expect(calls('club_debt_start_set')).toEqual([{ p_club: 'c1', p_month: '2026-12-01', p_expected: '2026-09-01' }]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(DEBT_START).toBe('2026-12-01');
  });

  it('другой выбор после предпросмотра: прежние суммы сохранить нельзя', async () => {
    render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    await pick('2026-12-01');
    await screen.findByText('После смены: 200 ₾, игроков: 2.');
    fireEvent.change(screen.getByLabelText('Считать долги с месяца'), { target: { value: '2026-11-01' } });
    expect(screen.queryByText('После смены: 200 ₾, игроков: 2.')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Считать с месяца/ })).toBeNull();
  });

  it('предпросмотр не посчитан: сохранить нельзя', async () => {
    fake.rpc.club_debt_start_preview = () => ({ error: { code: 'XX000', message: 'boom' } });
    render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    await pick('2026-12-01');
    expect(await screen.findByRole('alert')).toHaveTextContent('Ничего не изменилось');
    expect(screen.queryByRole('button', { name: /^Считать с месяца/ })).toBeNull();
  });

  it.each([['другой месяц', { month: '2026-11-01' }], ['неверная дата', { debt_start: 'x' }], ['отрицательная сумма', { after: { debt: -1, players: 2 } }],
    ['нет числа игроков', { after: { debt: 200, players: null } }], ['пустое число игроков', { now: { debt: 470, players: '' } }], ['не число', { now: { debt: 470, players: false } }]])('предпросмотр не сходится с выбором (%s): сохранить нельзя', async (_name, v) => {
    fake.rpc.club_debt_start_preview = () => ({ debt_start: '2026-09-01', month: '2026-12-01', now: { debt: 470, players: 3 }, after: { debt: 200, players: 2 }, ...v });
    render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    await pick('2026-12-01');
    expect(await screen.findByRole('alert')).toHaveTextContent('Ничего не изменилось');
    expect(screen.queryByRole('button', { name: /^Считать с месяца/ })).toBeNull();
  });

  it('месяц уже сменил другой администратор: прежний выбор не сохраняется, месяц перечитан', async () => {
    fake.rpc.club_debt_start_set = () => ({ error: { code: '55000', message: 'debt start changed' } });
    render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    await pick('2026-12-01');
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-10-01', can_change: true });
    fireEvent.click(await screen.findByRole('button', { name: /^Считать с месяца/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('другой администратор');
    await waitFor(() => expect(screen.getByLabelText('Считать долги с месяца')).toHaveValue('2026-10-01'));
    expect(DEBT_START).toBe('2026-10-01'); // остальные экраны долгов тоже считают с нового месяца
  });

  it('отказ при сохранении и сбой повторного чтения: приложение закрывает разделы, долги по старому месяцу не показаны', async () => {
    const lost = vi.fn();
    const off = onClubDebtStartLost(lost);
    fake.rpc.club_debt_start_set = () => ({ error: { code: '55000', message: 'debt start changed' } });
    render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    await pick('2026-12-01');
    fake.rpc.club_debt_start = () => ({ error: { code: '500', message: 'нет связи' } });
    expect(lost).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /^Считать с месяца/ }));
    await waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
    off();
  });

  it('ответ о сохранении потерялся, но месяц записан: показано «Сохранено», а не ошибка', async () => {
    fake.rpc.club_debt_start_set = () => ({ error: { code: '', message: 'Failed to fetch' } });
    render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    await pick('2026-12-01');
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-12-01', can_change: true });
    fireEvent.click(await screen.findByRole('button', { name: /^Считать с месяца/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Сохранено');
    expect(DEBT_START).toBe('2026-12-01');
  });

  it('0486 еще не применена: блока нет; без права месяц только виден', async () => {
    fake.rpc.club_debt_start = () => ({ error: { code: 'PGRST202', message: 'no function' } });
    const { container, unmount } = render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    unmount();
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-09-01' });
    render(<ClubDebtStart clubId="c1" onSaved={() => undefined} />);
    expect(await screen.findByLabelText('Считать долги с месяца')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Посмотреть, что изменится' })).toBeNull();
  });

  it('список: от текущего месяца до января 2020, как разрешает сервер', () => {
    const months = debtStartMonths('2027-01-15');
    expect(months).toHaveLength(85);
    expect([months[0], months[1], months[84]]).toEqual(['2027-01-01', '2026-12-01', '2020-01-01']);
  });
});

describe('месяц при входе', () => {
  const failing = () => ({ error: { code: '500', message: 'нет связи' } });
  it('берется с сервера, без 0486 обычный; разовый сбой повторяется', async () => {
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-11-01' });
    expect(await loadClubDebtStart()).toBeNull();
    expect(DEBT_START).toBe('2026-11-01');
    fake.rpc.club_debt_start = () => ({ error: { code: 'PGRST202', message: 'no function' } });
    expect(await loadClubDebtStart()).toBeNull();
    expect(DEBT_START).toBe(DEBT_START_DEFAULT);
    let n = 0;
    fake.rpc.club_debt_start = () => (n++ ? { debt_start: '2026-10-01' } : failing());
    expect(await loadClubDebtStart()).toBeNull();
    expect(DEBT_START).toBe('2026-10-01');
  });

  it('тот же человек перешел в другой клуб, чтение упало: месяц прежнего клуба не используется и на устройстве не хранится', async () => {
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-11-01' });
    await loadClubDebtStart(); // клуб А
    fake.rpc.club_debt_start = failing;
    expect(await loadClubDebtStart()).toBeTruthy(); // клуб Б
    expect(DEBT_START).toBe(DEBT_START_DEFAULT);
    expect(localStorage).toHaveLength(0);
  });

  it('сохранение в клубе А завершилось после перехода в клуб Б: месяц Б не меняется', async () => {
    let answer: (v: unknown) => void = () => undefined;
    fake.rpc.club_debt_start_set = (() => new Promise(r => { answer = r; })) as never;
    const onSaved = vi.fn();
    render(<ClubDebtStart clubId="c1" onSaved={onSaved} />);
    await pick('2026-12-01');
    fireEvent.click(await screen.findByRole('button', { name: /^Считать с месяца/ }));
    await waitFor(() => expect(calls('club_debt_start_set')).toHaveLength(1));
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-10-01' });
    clubDebtStartReset();
    await loadClubDebtStart();
    await act(async () => { answer(null); });
    expect(DEBT_START).toBe('2026-10-01');
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('сохранение во время загрузки не затирается старым ответом', async () => {
    let answer: (v: unknown) => void = () => undefined;
    fake.rpc.club_debt_start = (() => new Promise(r => { answer = r; })) as never;
    const loading = loadClubDebtStart();
    await waitFor(() => expect(calls('club_debt_start')).toHaveLength(1)); // запрос ушел, ответа еще нет
    expect(clubDebtStartSaved('2026-12-01', clubDebtStartScope())).toBe(true);
    answer({ debt_start: '2026-09-01' });
    await loading;
    expect(DEBT_START).toBe('2026-12-01');
  });
});

it('расчет долгов начинается с выбранного месяца, а платежи раньше него остаются видны', () => {
  const months = () => subscriptionDueMonths({
    prices: [{ group_id: 'g1', amount: 100, valid_from: '2026-01-01', valid_to: null }], pays: [],
    subs: ['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'].map(month => ({ month, group_id: 'g1', discount: false, written_off: false })),
    groupId: 'g1', status: 'left', payMode: null, isPausedMonth: () => false, afterLeft: () => false, cur: '2027-01-01',
  }).map(x => x.month);
  expect(months()).toEqual(['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']);
  setDebtStart('2026-11-01');
  expect(months()).toEqual(['2026-11-01', '2026-12-01']);
  expect(ledgerStart()).toBe('2026-09-01');
  setDebtStart('2026-05-01');
  expect(ledgerStart()).toBe('2026-05-01');
});
