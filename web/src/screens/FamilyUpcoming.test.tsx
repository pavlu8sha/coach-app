import { setLangForTests } from '../i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { useNavStore } from '../nav';
import FamilyUpcoming, { ChildUpcoming } from './FamilyUpcoming';

const kids = [{ id: 'a', name: 'Аня' }, { id: 'b', name: 'Боря' }];
const event = (title: string, event_date: string) => ({
  event_id: title, title, event_date, event_type: 'training', event_time: '23:59:59', event_status: 'upcoming',
});

it('после смены ребенка запоздалый ответ не заменяет его события', async () => {
  let finish!: () => void;
  fake.rpc.parent_calendar = ({ p_player, p_from }) => p_player === 'a'
    ? new Promise(resolve => { finish = () => resolve([event('Занятие Ани', p_from)]); })
    : [event('Занятие Бори', p_from)];
  render(<FamilyUpcoming kids={kids} />);
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } });
  await screen.findByText('Занятие Бори');
  await act(async () => finish());
  expect(screen.queryByText('Занятие Ани')).toBeNull();
  expect(screen.getByText('Занятие Бори')).toBeVisible();
});

it('отказ дополнений не выдается за пустой день, повтор возвращает только предстоящие события', async () => {
  fake.rpc.parent_calendar_additions = () => Promise.reject(new Error('offline'));
  render(<FamilyUpcoming kids={kids} />);
  await screen.findByRole('alert');
  expect(screen.queryByText('Нет запланированных событий')).toBeNull();
  fake.rpc.parent_calendar_additions = ({ p_from, p_to }) => [
    event('Последний день', p_to), { ...event('Отмена', p_from), event_status: 'cancelled' },
  ];
  fireEvent.click(screen.getByText('Повторить'));
  await screen.findByText('Последний день');
  expect(screen.queryByText('Отмена')).toBeNull();
  expect(screen.getByText('Нет запланированных событий')).toBeVisible();
});

it.each([['Календарь', 'calendar'], ['Запись', 'booking'], ['Оплата', 'payments']])('переход %s учитывает выбранного ребенка и раздел', async (name, tab) => {
  let store!: ReturnType<typeof useNavStore>;
  function Probe() { store = useNavStore(); return null; }
  render(<><Probe /><FamilyUpcoming kids={kids} /></>);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } });
  await screen.findAllByText('Нет запланированных событий');
  fireEvent.click(screen.getByText(name));
  expect(store.getActive()).toBe(tab === 'payments' ? 'payments' : 'schedule');
  if (tab !== 'payments') {
    expect(store.getUi('schedule', 0, 'ps.tab')).toBe(tab);
    expect(store.getUi('schedule', 0, 'pc.child')).toBe('b');
    if (tab === 'booking') expect(store.getUi('schedule', 0, 'booking.child')).toBe('b');
  }
});

it('для бывшего игрока сохраняет календарь и оплату без перехода к новой записи', async () => {
  render(<FamilyUpcoming kids={[{ ...kids[0], former: true }]} />);
  await screen.findAllByText('Нет запланированных событий');
  expect(screen.queryByText('Запись')).toBeNull();
  expect(screen.getByText('Календарь')).toBeVisible();
  expect(screen.getByText('Оплата')).toBeVisible();
});

it.each([
  ['ru', 'День соревнования'],
  ['en', 'Competition day'],
] as const)('показывает приглашение #1188 по дням и не теряет площадку (%s)', async (lang, label) => {
  setLangForTests(lang);
  try {
    fake.rpc.parent_calendar_additions = ({ p_player, p_from, p_to }) => {
      if (p_player !== 'a') return [];
      return [p_from, p_to].map((day, index) => ({
        event_id: 'competition:cup:' + day, event_type: 'competition', event_date: day,
        event_time: index ? null : '13:00:00', title: 'Winter Cup',
        event_status: 'upcoming', location: index ? null : 'Isani',
      }));
    };
    render(<FamilyUpcoming kids={kids} />);
    expect(await screen.findAllByText('Winter Cup')).toHaveLength(2);
    expect(screen.getByText('13:00 · ' + label + ' · Isani')).toBeVisible();
    expect(screen.getByText(new RegExp(' · ' + label + '$'))).toBeVisible();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } });
    expect(screen.queryByText('Winter Cup')).toBeNull();
    await waitFor(() => expect(fake.rpcCalls('parent_calendar_additions')).toHaveLength(2));
  } finally {
    setLangForTests(null);
  }
});


it('ошибка времени матча оставляет разрешенные события, а чужие матчи не добавляются', async () => {
  fake.rpc.parent_calendar = ({ p_from }) => [
    { ...event('Личный матч', p_from), event_type: 'match', event_id: 'match:mine', event_time: null },
    event('Тренировка', p_from),
  ];
  fake.db.matches = [{ id: 'foreign', starts_at: '2026-12-30T12:00:00Z', title: 'Чужой матч' }];
  fake.errors.matches = 'offline';
  render(<FamilyUpcoming kids={kids} />);
  expect(await screen.findByText('Личный матч')).toBeVisible();
  expect(screen.getByText('Тренировка', { selector: 'strong' })).toBeVisible();
  expect(screen.queryByText('Чужой матч')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('границы сегодня плюс семь дней определяются по Тбилиси, а не по локальной зоне', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-12-31T20:01:00Z'));
    fake.rpc.parent_calendar = ({ p_from, p_to }) => [
      event('Сегодняшнее', p_from), event('Последний день', p_to),
      event('Вне периода', '2027-01-09'),
    ];
    render(<FamilyUpcoming kids={kids} />);
    expect(await screen.findByText('Сегодняшнее')).toBeVisible();
    expect(screen.getByText('Последний день')).toBeVisible();
    expect(screen.queryByText('Вне периода')).toBeNull();
    expect(fake.rpcCalls('parent_calendar')).toEqual([{ p_player: 'a', p_from: '2027-01-01', p_to: '2027-01-08' }]);
  } finally { vi.useRealTimers(); }
});


it.each(['ru', 'en'] as const)('ребенок открывает точный день ближайшего занятия (%s), включая следующий месяц', async lang => {
  setLangForTests(lang);
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
    fake.rpc.child_calendar = ({ p_from }) => [event('Training Today', p_from), event('Training in January', '2027-01-02')];
    let store!: ReturnType<typeof useNavStore>;
    function Probe() { store = useNavStore(); return null; }
    render(<><Probe /><ChildUpcoming player="a" /></>);
    const future = await screen.findByRole('button', { name: /Training in January/ });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(fake.rpcCalls('child_calendar')).toEqual([{ p_from: '2026-12-30', p_to: '2027-01-06' }]);
    fireEvent.click(future);
    expect(store.getActive()).toBe('schedule');
    expect(store.getUi('schedule', 0, 'childcal.tab')).toBe('calendar');
    expect(store.getUi('schedule', 0, 'childcal.month')).toBe('2027-01-01');
    expect(store.getUi('schedule', 0, 'childcal.day')).toBe('2027-01-02');
    fireEvent.click(screen.getByRole('button', { name: /^(Календарь|Calendar)$/ }));
    expect(store.getUi('schedule', 0, 'childcal.month')).toBe('2026-12-01');
    expect(store.getUi('schedule', 0, 'childcal.day')).toBe('2026-12-30');
  } finally {
    vi.useRealTimers();
    setLangForTests(null);
  }
});

it('ребенок различает ошибку и пустой календарь, повтор возвращает событие', async () => {
  fake.rpc.child_calendar = () => Promise.reject(new Error('offline'));
  render(<ChildUpcoming player="a" />);
  await screen.findByRole('alert');
  expect(screen.queryByText('Нет запланированных событий')).toBeNull();
  fake.rpc.child_calendar = ({ p_from }) => [event('Ближайшее занятие', p_from)];
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByRole('button', { name: /Ближайшее занятие/ })).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Нет запланированных событий')).toBeVisible();
});

// docs/acceptance/calendar-titles-i18n-2026-12-25.md
it.each([['en', 'Scheduled training'], ['ka', 'ვარჯიში განრიგის მიხედვით']] as const)('НТ5: «Тренировка по расписанию» переведена у родителя и ребенка (%s)', async (l, text) => {
  setLangForTests(l);
  try {
    const rows = ({ p_from }: { p_from: string }) => [event('Тренировка по расписанию', p_from)];
    fake.rpc.parent_calendar = rows;
    fake.rpc.child_calendar = rows;
    const parent = render(<FamilyUpcoming kids={kids} />);
    expect(await screen.findByText(text)).toBeVisible();
    parent.unmount();
    render(<ChildUpcoming player="a" />);
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByText('Тренировка по расписанию')).toBeNull();
  } finally { setLangForTests(null); }
});
