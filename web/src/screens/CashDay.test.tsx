import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import CashDesk from './CashDesk';

// #1012. Контракт дневной кассы до разделения загрузчика и расчета.
function payment(id: string, amount: number, name: string) {
  return { id, amount, method: 'Наличные', paid_on: today(), player_id: 'p', players: { full_name: name } };
}

it('в общей сумме остаются возврат, дробные суммы и платежи без способа', async () => {
  fake.db.payments = [payment('p1', 120.25, 'Игрок А')];
  fake.db.camp_payments = [{ ...payment('c1', -20, 'Игрок Б'), method: 'Перевод', kind: 'refund' }];
  fake.rpc.cash_day_service = () => [
    { id: 's1', what: 'Экипировка', full_name: 'Игрок В', amount: 10, method: null },
    { id: 's2', what: 'Взнос матча', full_name: 'Игрок Г', amount: 40.5, method: 'Перевод' },
  ];
  render(<CashDesk />);
  await screen.findByRole('heading', { name: /Внесено сегодня.*150\.75/ });
  expect(screen.getByText('Наличные', { selector: '.ks-tile b' }).parentElement).toHaveTextContent('120.25 ₾');
  expect(screen.getByText('Перевод', { selector: '.ks-tile b' }).parentElement).toHaveTextContent('20.50 ₾');
  expect(screen.getByText('Всего', { selector: '.ks-tile b' }).parentElement).toHaveTextContent('150.75 ₾');
});

it('ссылочная отмена другого дня и старый минус блокируют ровно две из трех одинаковых оплат', async () => {
  fake.db.payments = [
    payment('a', 80, 'Первая'), payment('b', 80, 'Вторая'), payment('c', 80, 'Третья'),
    payment('d', -80, 'Коррекция'), { ...payment('e', -80, 'Позже'), cancels: 'a', paid_on: '2001-01-01' },
  ];
  fake.rpc.cash_day_service = () => [];
  render(<CashDesk />);
  await screen.findByRole('heading', { name: /Внесено сегодня.*160/ });
  expect(screen.getAllByRole('button', { name: /^Действия:/ })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Действия: Третья' })).toBeVisible();
  expect(screen.queryByText('Позже')).toBeNull();
});

it('не приписывает оплате состав одного из двух заказов, сбой подписи не скрывает сумму', async () => {
  fake.db.equipment_orders = ['Форма', 'Куртка'].map((kit, i) => ({ id: 'o' + i, player_id: 'p', equipment_order_lines: [{ kit }] }));
  fake.rpc.cash_day_service = () => [{ id: 'eq', what: 'Экипировка', full_name: 'Игрок', player_id: 'p', amount: 35, method: 'Перевод' }];
  fake.rpc.cash_report = () => ({ error: { message: 'offline' } });
  render(<CashDesk />);
  await screen.findByRole('heading', { name: /Внесено сегодня.*35/ });
  expect(screen.getByText('Экипировка, Перевод')).toBeVisible();
  expect(screen.queryByText(/Форма|Куртка/)).toBeNull();
});

it('при пустом ответе RPC скрывает итог и восстанавливает его только после успешного повтора', async () => {
  fake.db.payments = [payment('a', 20, 'Игрок А')];
  fake.rpc.cash_day_service = () => null;
  render(<CashDesk />);
  expect(await screen.findByRole('alert')).toHaveTextContent('оплаты экипировки и занятий');
  expect(screen.getByRole('heading', { name: 'Внесено сегодня' })).toBeVisible();
  expect(screen.getByText('Игрок А')).toBeVisible();
  expect(screen.queryByText('Всего')).toBeNull();
  fake.rpc.cash_day_service = () => [{ id: 'b', amount: 5, method: 'Перевод', what: 'Экипировка', full_name: 'Игрок Б' }];
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByRole('heading', { name: /Внесено сегодня.*25 ₾/ });
  expect(screen.queryByRole('alert')).toBeNull();
});
