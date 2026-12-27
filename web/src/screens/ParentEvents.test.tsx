// #1353: запись на мероприятия родителем. Условия: docs/acceptance/parent-event-signup-1353.md.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentEvents from './ParentEvents';
import ClubEvents from './ClubEvents';

const row = (o: Record<string, unknown> = {}) => ({
  event_id: 'e1', name: 'Пикник', description: 'Берем воду', starts_on: '2099-05-10', starts_time: '12:00:00', place: 'Парк', event_status: 'active', price: 50,
  signup_deadline: '2099-05-08T18:00:00', cancel_deadline: '2099-05-09T18:00:00', free_places: 3, player_id: 'p1', player_name: 'Аня М',
  state: 'none', can_join: true, can_leave: false, block: null, ...o,
});
const kid = (name: string) => screen.findByRole('group', { name });

describe('Мероприятия родителя', () => {
  it('условия, запись с подтверждением и обновление списка', async () => {
    let joined = false;
    fake.rpc.parent_events = () => [joined ? row({ state: 'joined', can_join: false, can_leave: true, free_places: 2 }) : row()];
    fake.rpc.parent_event_join = () => { joined = true; return { applied: true }; };
    render(<ParentEvents onBack={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Пикник' });
    expect(within(card).getByText('10.05.2099 · 12:00 · Парк')).toBeInTheDocument();
    expect(within(card).getByText('запись до 08.05.2099 18:00 · отмена до 09.05.2099 18:00 · свободно мест: 3')).toBeInTheDocument();
    fireEvent.click(within(await kid('Аня М')).getByRole('button', { name: 'Записать' }));
    const dlg = await screen.findByRole('dialog', { name: 'Записать на мероприятие?' });
    expect(within(dlg).getByText('50 ₾')).toBeInTheDocument();
    expect(fake.rpcCalls('parent_event_join')).toEqual([]);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('parent_event_join')).toEqual([{ p_event: 'e1', p_player: 'p1' }]));
    expect(await screen.findByText('Записан(а)')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Аня М: запись на «Пикник» есть.');
  });

  it('отмена предупреждает, что деньги автоматически не возвращаются', async () => {
    fake.rpc.parent_events = () => [row({ state: 'joined', can_join: false, can_leave: true })];
    fake.rpc.parent_event_leave = () => ({ applied: true });
    render(<ParentEvents onBack={() => {}} />);
    fireEvent.click(within(await kid('Аня М')).getByRole('button', { name: 'Отменить запись' }));
    const dlg = await screen.findByRole('dialog', { name: 'Отменить запись?' });
    expect(within(dlg).getByText(/автоматически не возвращаются/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Отменить запись' }));
    await waitFor(() => expect(fake.rpcCalls('parent_event_leave')).toEqual([{ p_event: 'e1', p_player: 'p1' }]));
  });

  it('Р6, #1493: своя отмена видна после повторного открытия, записать можно снова', async () => {
    let state = 'left';
    fake.rpc.parent_events = () => [state === 'left' ? row({ state: 'left' }) : row({ state, can_join: false, can_leave: true }),
      row({ player_id: 'p2', player_name: 'Боря М', state: 'cancelled_by_club', can_join: false, block: 'cancelled by club' }), row({ player_id: 'p3', player_name: 'Вера М' })];
    fake.rpc.parent_event_join = () => { state = 'joined'; return { applied: true }; };
    render(<ParentEvents onBack={() => {}} />);
    expect(within(await kid('Аня М')).getByText('Запись отменена')).toBeInTheDocument();
    expect(within(await kid('Боря М')).queryByText('Запись отменена')).toBeNull();
    expect(within(await kid('Вера М')).queryByText('Запись отменена')).toBeNull();
    fireEvent.click(within(await kid('Аня М')).getByRole('button', { name: 'Записать' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Записан(а)')).toBeInTheDocument();
    expect(screen.queryByText('Запись отменена')).toBeNull();
  });

  it('место заняли раньше: понятный отказ и свежий список', async () => {
    let full = false;
    fake.rpc.parent_events = () => [full ? row({ can_join: false, block: 'event full', free_places: 0 }) : row({ free_places: 1 })];
    fake.rpc.parent_event_join = () => { full = true; return { error: { message: 'event full' } }; };
    render(<ParentEvents onBack={() => {}} />);
    fireEvent.click(within(await kid('Аня М')).getByRole('button', { name: 'Записать' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Свободных мест нет.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Записать' })).not.toBeInTheDocument();
  });

  it('двое детей у одного мероприятия, причины без кнопок, отмененное мероприятие', async () => {
    fake.rpc.parent_events = () => [
      row({ can_join: false, block: 'cancelled by club', state: 'cancelled_by_club' }), row({ player_id: 'p2', player_name: 'Боря М', state: 'joined', can_join: false, block: 'deadline passed' }),
      row({ event_id: 'e2', name: 'Выезд', event_status: 'cancelled', state: 'joined', can_join: false, block: 'event not active' }),
    ];
    render(<ParentEvents onBack={() => {}} />);
    expect(await screen.findAllByRole('region')).toHaveLength(2);
    expect(screen.getByText('Запись отменил клуб. Напишите администратору.')).toBeInTheDocument();
    expect(screen.getByText('Отменить запись уже нельзя. Напишите администратору клуба.')).toBeInTheDocument();
    expect(screen.getByText('Мероприятие отменено')).toBeInTheDocument();
  });

  it('сбой загрузки не показывается как пустой список; повтор', async () => {
    let bad = true;
    fake.rpc.parent_events = () => (bad ? { error: { message: 'boom' } } : []);
    render(<ParentEvents onBack={() => {}} />);
    expect(await screen.findByText('Не удалось загрузить мероприятия')).toBeInTheDocument();
    expect(screen.queryByText('Мероприятий с записью пока нет')).not.toBeInTheDocument();
    bad = false;
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Мероприятий с записью пока нет')).toBeInTheDocument();
  });
});

describe('Настройка у администратора', () => {
  const ev = { id: 'e1', name: 'Пикник', description: null, starts_on: '2099-05-10', starts_time: null, place: null, base_price: 50, signup_deadline: null, capacity: null, status: 'active',
    active_count: 0, free_places: null, over_limit: false, club_wide: true, group_ids: [], group_names: [], finance: { counted: 0, debt: 0, overpay: 0 } };
  const seed = () => {
    fake.db.groups = []; fake.db.players = []; fake.db.service_payments = [];
    fake.rpc.club_event_list = () => [ev]; fake.rpc.club_event_get = () => ev; fake.rpc.club_event_participants_list = () => [];
  };
  it('выключено по умолчанию, включается, срок отмены сохраняется', async () => {
    seed();
    fake.db.club_events = [{ id: 'e1', parent_signup: false, cancel_deadline: null }];
    fake.rpc.club_event_signup_set = () => ({ changed: true });
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Пикник'));
    const sw = await screen.findByRole('switch', { name: 'Родители записывают детей сами' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByLabelText('Отмена родителем до')).not.toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_event_signup_set')).toEqual([{ p_id: 'e1', p_open: true, p_cancel_deadline: null }]));
    fireEvent.change(await screen.findByLabelText('Отмена родителем до'), { target: { value: '2099-05-09T18:00' } });
    fireEvent.click(within(screen.getByRole('region', { name: 'Запись родителями' })).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_signup_set')[1]).toEqual({ p_id: 'e1', p_open: true, p_cancel_deadline: '2099-05-09T18:00' }));
  });
  it('отказ сервера: переключатель остается прежним', async () => {
    seed();
    fake.db.club_events = [{ id: 'e1', parent_signup: false, cancel_deadline: null }];
    fake.rpc.club_event_signup_set = () => ({ error: { message: 'forbidden' } });
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Пикник'));
    const sw = await screen.findByRole('switch', { name: 'Родители записывают детей сами' });
    fireEvent.click(sw);
    expect(await screen.findByText('Нет доступа.')).toBeInTheDocument();
    expect(sw).toHaveAttribute('aria-checked', 'false');
  });
});
