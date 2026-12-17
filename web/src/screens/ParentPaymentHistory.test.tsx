import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Payments from './Payments';

it('#698: история открывается только для выбранного ребенка и показывает отдельные фактические операции', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Игрок 1' }, { player_id: 'p2', full_name: 'Игрок 2' }];
  fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-12-01', tariff: 150, paid: 100, debt: 50 }];
  fake.rpc.parent_dues = () => [];
  fake.rpc.parent_payment_history = () => ({ snapshot: 'initial', changed: false, rows: [
    { kind: 'event', purpose: 'Экскурсия', paid_on: '2026-12-03', amount: 40, method: 'Наличные' },
    { kind: 'subscription', subscription_month: '2026-12-01', paid_on: '2026-11-27', amount: 50, method: 'Перевод' },
    { kind: 'equipment', purpose: null, paid_on: null, amount: -7, method: null },
  ] });
  render(<Payments />);
  const open = await screen.findByRole('button', { name: 'История платежей: Игрок 1' });
  expect(fake.rpcCalls('parent_payment_history')).toHaveLength(0);
  fireEvent.click(open);
  const history = await screen.findByRole('region', { name: 'История платежей: Игрок 1' });
  expect(await within(history).findByText('Мероприятие · Экскурсия')).toBeInTheDocument();
  expect(within(history).getByText('Дата платежа: 27.11.2026')).toBeInTheDocument();
  expect(within(history).getByText('Способ оплаты: Перевод')).toBeInTheDocument();
  expect(within(history).getByText('Способ оплаты: Наличные')).toBeInTheDocument();
  expect(within(history).getByText('Дата платежа: Не указано')).toBeInTheDocument();
  expect(within(history).getByText('Способ оплаты: Не указано')).toBeInTheDocument();
  const categories = [...history.querySelectorAll('details')];
  expect(categories).toHaveLength(3);
  expect(categories.every(x => !x.open)).toBe(true);
  const equipment = within(history).getByText('Экипировка', { selector: 'summary b' }).closest('summary')!;
  fireEvent.click(equipment);
  expect(equipment.parentElement).toHaveAttribute('open');
  expect(within(history).getByText('-7 ₾')).toBeInTheDocument();
  expect(screen.getByText('К оплате: 50 ₾')).toBeInTheDocument();
  expect(fake.rpcCalls('parent_payment_history')).toEqual([{ p_player: 'p1', p_limit: 31, p_offset: 0, p_snapshot: null }]);
  expect(screen.queryByRole('region', { name: 'История платежей: Игрок 2' })).toBeNull();
});

it('#698: изменение набора между страницами перезапускает историю без дублей', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Игрок 1' }];
  fake.rpc.parent_dues = () => [];
  fake.rpc.parent_debts = () => [];
  let loaded = false;
  fake.rpc.parent_payment_history = ({ p_offset, p_snapshot }) => {
    if (p_offset) {
      expect(p_snapshot).toBe('old');
      loaded = true;
      return { snapshot: 'new', changed: true, rows: [] };
    }
    const rows = loaded
      ? [{ kind: 'event', purpose: 'Новый платеж', amount: 25 }]
      : Array.from({ length: 31 }, (_, n) => ({ kind: 'event', purpose: 'Старая запись ' + n, amount: 50 }));
    return { snapshot: loaded ? 'new' : 'old', changed: false, rows };
  };
  render(<Payments />);
  fireEvent.click(await screen.findByRole('button', { name: 'История платежей: Игрок 1' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Показать еще' }));
  expect(await screen.findByText('Мероприятие · Новый платеж')).toBeInTheDocument();
  expect(screen.queryByText(/Старая запись/)).toBeNull();
  expect(screen.getByText(/История изменилась/)).toBeInTheDocument();
  expect(fake.rpcCalls('parent_payment_history').map(x => x.p_offset)).toEqual([0, 30, 0]);
});
