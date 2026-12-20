import { setLangForTests } from '../i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { useNavStore } from '../nav';
import FamilyUpcoming from './FamilyUpcoming';

const kids = [{ id: 'a', name: 'Аня' }, { id: 'b', name: 'Боря' }];
const event = (title: string, event_date: string) => ({
  event_id: title, title, event_date, event_type: 'training', event_time: '18:00', event_status: 'upcoming',
});

it('после смены ребёнка запоздалый ответ не заменяет его события', async () => {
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

it('отказ дополнений не выдаётся за пустой день, повтор возвращает только предстоящие события', async () => {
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

it.each([['Календарь', 'calendar'], ['Запись', 'booking'], ['Оплата', 'payments']])('переход %s учитывает выбранного ребёнка и раздел', async (name, tab) => {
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
