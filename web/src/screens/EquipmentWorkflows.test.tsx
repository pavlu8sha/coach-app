import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Equipment from './Equipment';

const button = (name: string) => screen.getByRole('button', { name });
const change = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function confirmAction(name: string) {
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));
}

// Ответ заменяет запись целиком, чтобы карточка получила новые значения только при повторном чтении.
async function openOrder() {
  const order = {
    id: 'target', player_id: 'p1', players: { full_name: 'Тестов Ян' },
    status: 'ready', ordered_on: '2026-09-10', total: 160, paid: 60, number: '7',
    installment: false, location: 'Зал', inscription: null,
    equipment_order_lines: ['Форма', 'Куртка'].map(kit => ({ id: kit, kit, quantity: 1, size: '128' })),
    equipment_issues: [{ kit: 'Форма', issued_on: '2026-09-14', issued_by: 'Склад' }],
    equipment_order_status_history: [],
  };
  const other = { ...order, id: 'other', player_id: 'p2', players: { full_name: 'Тестов Иван' } };
  fake.db.equipment_orders = [other, order];
  fake.db.service_payments = [{ id: 'first', kind: 'equipment', ref_id: order.id, amount: 60,
    paid_on: '2026-09-11', method: 'Перевод', op: 'payment', cancels: null, note: null }];
  render(<Equipment />);
  fireEvent.click(await screen.findByText(order.players.full_name));
  await screen.findByText(/оплачено 60 ₾ из 160 ₾/);
  return (patch: Record<string, unknown>) => {
    fake.db.equipment_orders = [other, { ...fake.db.equipment_orders[1], ...patch }];
    return null;
  };
}

describe('#1013 — действия в одной карточке заказа', () => {
  it('частичный платеж, возврат и следующий платеж меняют остаток, у каждой операции свой ключ', async () => {
    const update = await openOrder();
    fake.rpc.eq_add_payment = () => update({ paid: 100 });
    fake.rpc.eq_refund = () => update({ paid: 80 });
    change(/^Способ оплаты/, 'Наличные');
    change(/^Сумма платежа/, '40');
    fireEvent.click(button('Записать платеж'));
    await screen.findByText(/оплачено 100 ₾ из 160 ₾/);
    change(/^Причина \(для/, ' возврат части ');
    change(/^Сумма возврата/, '20');
    fireEvent.click(button('Записать возврат'));
    expect(fake.rpcCalls('eq_refund')).toHaveLength(0);
    await confirmAction('Записать возврат');
    await screen.findByText(/оплачено 80 ₾ из 160 ₾/);
    expect(screen.getByLabelText(/^Сумма возврата/)).toHaveValue('');
    change(/^Сумма платежа/, '20');
    fireEvent.click(button('Записать платеж'));
    await screen.findByText(/оплачено 100 ₾ из 160 ₾/);
    const calls = fake.calls.filter(c => ['eq_add_payment', 'eq_refund'].includes(c.name)).map(c => c.args);
    const common = { o: 'target', mth: 'Наличные', req: expect.stringMatching(/.+/) };
    expect(calls).toMatchObject([{ ...common, amt: 40 }, { ...common, amt: 20, note: 'возврат части' }, { ...common, amt: 20 }]);
    expect(new Set(calls.map(c => c.req)).size).toBe(3);
  });

  it('отмена блокирует выдачу, восстановление учитывает скидку и сохраняет платеж', async () => {
    const update = await openOrder();
    fake.rpc.eq_cancel_order = () => update({ status: 'cancelled', cancel_reason: 'дубль' });
    fake.rpc.eq_restore_preview = () => ({ fingerprint: 'version', state: 'active', changed: true,
      overpaid: 0, orders: [{ order_id: 'target', total_before: 160, total_after: 140, paid: 60 }] });
    fake.rpc.eq_restore_order = () => update({ status: 'ready', cancel_reason: null, total: 140 });
    change(/^Причина отмены$/, 'дубль');
    fireEvent.click(button('Отменить заказ'));
    await confirmAction('Отменить заказ');
    await screen.findByText('Причина: дубль');
    expect(screen.queryByRole('button', { name: 'Отметить выдачу' })).toBeNull();
    fireEvent.click(button('Восстановить заказ'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('160 ₾ → 140 ₾');
    await confirmAction('Восстановить');
    await screen.findByText(/оплачено 60 ₾ из 140 ₾/);
    expect(fake.rpcCalls('eq_restore_order')).toEqual([{ o: 'target', note: null, expect: 'version' }]);
    expect(fake.rpcCalls('eq_refund')).toHaveLength(0);
    expect(fake.rpcCalls('eq_reverse_payment')).toHaveLength(0);
    expect(await screen.findByRole('button', { name: 'Отменить оплату' })).toBeDisabled();
  });

  it('выдача последней вещи разрешает завершить заказ только после обновления карточки', async () => {
    const update = await openOrder();
    fake.rpc.eq_set_issued = () => update({ equipment_issues: ['Форма', 'Куртка'].map(kit =>
      ({ kit, issued_on: '2026-09-15', issued_by: 'Склад' })) });
    fake.rpc.eq_set_order_status = () => update({ status: 'issued' });
    expect(button('Перевести: Выдан')).toBeDisabled();
    fireEvent.click(button('Отметить выдачу'));
    await waitFor(() => expect(button('Перевести: Выдан')).toBeEnabled());
    expect(fake.rpcCalls('eq_set_issued')).toMatchObject([{ o: 'target', k: 'Куртка', on_: true }]);
    fireEvent.click(button('Перевести: Выдан'));
    await screen.findByText('Выдан');
    expect(fake.rpcCalls('eq_set_order_status')).toEqual([{ o: 'target', st: 'issued' }]);
  });

  it('после создания показывает сумму сервера и открывает именно новый заказ', async () => {
    fake.db.players = [{ id: 'p1', full_name: 'Тестов Ян' }];
    fake.db.equipment_catalog = [{ kit: 'Форма', price: 160, valid_from: '2026-01-01' }];
    fake.db.equipment_orders = [];
    fake.rpc.eq_create_order = ({ p, lines }) => {
      fake.db.equipment_orders = [{
        id: 'new', player_id: p, players: { full_name: 'Тестов Ян' }, total: 140, paid: 0,
        ordered_on: '2026-09-10', equipment_order_lines: lines, equipment_issues: [],
        status: 'new', installment: false, number: '7',
      }];
      return 'new';
    };
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    change(/^Найти игрока/, 'Тестов');
    fireEvent.click(await screen.findByText('Тестов Ян'));
    fireEvent.click(await screen.findByLabelText(/Форма/));
    change(/^Номер$/, '7');
    expect(screen.getByText('По каталогу: 160 ₾')).toBeInTheDocument();
    fireEvent.click(button('Создать заказ'));
    fireEvent.click(await screen.findByText('0 из 140 ₾'));
    await screen.findByText(/оплачено 0 ₾ из 140 ₾/);
    expect(fake.rpcCalls('eq_create_order')).toMatchObject([{ p: 'p1', custom_total: null }]);
    expect(fake.rpcCalls('eq_edit_order')).toHaveLength(0);
  });

  it('после ошибки платежа повтор с теми же данными использует прежний ключ', async () => {
    const update = await openOrder();
    fake.rpc.eq_add_payment = () => ({ error: { message: 'paid above total' } });
    change(/^Способ оплаты/, 'Перевод');
    change(/^Сумма платежа/, '30');
    fireEvent.click(button('Записать платеж'));
    await screen.findByRole('alert');
    expect(screen.getByText(/оплачено 60 ₾ из 160 ₾/)).toBeInTheDocument();
    fake.rpc.eq_add_payment = () => update({ paid: 90 });
    fireEvent.click(button('Записать платеж'));
    await screen.findByText(/оплачено 90 ₾ из 160 ₾/);
    const calls = fake.rpcCalls('eq_add_payment');
    expect(calls[0]).toMatchObject({ o: 'target', amt: 30, req: expect.stringMatching(/.+/) });
    expect(calls).toEqual([calls[0], calls[0]]);
  });

  it('после пересчета скидки при правке номера отправляется новая сумма', async () => {
    const update = await openOrder();
    fake.rpc.eq_bundle_preview = () => ({ fingerprint: 'price', state: 'active', changed: true,
      overpaid: 0, orders: [{ order_id: 'target', total_before: 160, total_after: 140, paid: 60 }] });
    fake.rpc.eq_bundle_recalc = () => update({ total: 140 });
    fake.rpc.eq_edit_order = () => null;
    fireEvent.click(button('Пересчитать по скидке на комплект'));
    await confirmAction('Применить');
    await screen.findByText(/оплачено 60 ₾ из 140 ₾/);
    change(/^Номер$/, '9');
    const total = screen.getByLabelText(/^Сумма заказа/);
    expect(total).toHaveValue("140");
    const save = screen.getAllByRole("button", { name: "Сохранить" })
      .find(b => total.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(save!);
    await screen.findByText('Сохранено.');
    expect(fake.rpcCalls('eq_edit_order')).toMatchObject([{ o: 'target', num: '9', new_total: 140 }]);
  });

  it('при неизменной стоимости платеж не сбрасывает черновик суммы', async () => {
    const update = await openOrder();
    fake.rpc.eq_add_payment = () => update({ paid: 90 });
    change(/^Сумма заказа/, '155');
    change(/^Способ оплаты/, 'Перевод');
    change(/^Сумма платежа/, '30');
    fireEvent.click(button('Записать платеж'));
    await screen.findByText(/оплачено 90 ₾ из 160 ₾/);
    expect(screen.getByLabelText(/^Сумма заказа/)).toHaveValue('155');
    expect(fake.rpcCalls('eq_edit_order')).toHaveLength(0);
  });
});
