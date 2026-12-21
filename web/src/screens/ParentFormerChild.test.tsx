import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Booking from './Booking';
import MyKids from './MyKids';
import ParentEquipment from './ParentEquipment';

// #707, С6: родитель бывшего игрока видит ребенка и историю, но не записывает и не заказывает (сервер все равно отказывает, 0340).
const kid = (id: string, name: string, status?: string) => ({ player_id: id, full_name: name, group_id: 'g1', group_name: 'U9', ...(status ? { status } : {}) });
const board = () => [{ kind: 'individual', session_id: 's1', starts_at: '2099-01-10T10:00:00', title: 'Индивидуальная', place: null, cap: 4, booked: [], mine: [], price: 40 }];

describe('Родитель бывшего игрока (#707)', () => {
  it('«Мои дети»: бывший ребенок остается в списке с пометкой «Бывший игрок» вместо группы', async () => {
    fake.rpc.my_children = () => [kid('p1', 'Аня', 'active'), kid('p2', 'Боря', 'inactive')];
    fake.rpc.child_linked = () => false;
    render(<MyKids onBack={() => {}} />);
    expect(await screen.findByText('Боря')).toBeInTheDocument();
    expect(screen.getByText('Бывший игрок')).toBeInTheDocument();
    expect(screen.getAllByText('U9')).toHaveLength(1); // группа только у активной Ани
  });

  it('запись на занятия: кнопки записи для бывшего нет, для активного есть', async () => {
    fake.rpc.my_children = () => [kid('p1', 'Аня', 'active'), kid('p2', 'Боря', 'inactive')];
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByRole('button', { name: /Записать: Аня/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Записать: Боря/ })).toBeNull();
  });

  it('до 0340 статуса в ответе нет: ребенок считается активным, как раньше', async () => {
    fake.rpc.my_children = () => [kid('p1', 'Аня')];
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByRole('button', { name: /Записать: Аня/ })).toBeInTheDocument();
  });

  it('экипировка: если все дети бывшие, кнопки «Заказать экипировку» нет', async () => {
    fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
    fake.rpc.my_children = () => [kid('p2', 'Боря', 'inactive')];
    render(<ParentEquipment onBack={() => {}} />);
    await waitFor(() => expect(fake.rpcCalls('my_children')).toHaveLength(1));
    await waitFor(() => expect(fake.rpcCalls('eq_parent_orders')).toHaveLength(1));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: 'Заказать экипировку' })).toBeNull();
  });

  it('экипировка: активный ребенок рядом с бывшим — заказать можно', async () => {
    fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
    fake.rpc.my_children = () => [kid('p1', 'Аня', 'active'), kid('p2', 'Боря', 'inactive')];
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByRole('button', { name: 'Заказать экипировку' })).toBeInTheDocument();
  });
});
