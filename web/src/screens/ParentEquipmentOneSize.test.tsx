import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentEquipment, { type ParentOrder } from './ParentEquipment';

// #652: позиции без размера (шапка, носки, гетры): единственный размер «Единый» скрыт. Условия: docs/acceptance/eq-652-one-size-kits-2026-12-10.md (О1–О5).
const order = (o: Partial<ParentOrder> = {}): ParentOrder => ({
  id: 'o1', player_id: 'p1', player_name: 'Аня', status: 'new', source: 'parent', ordered_on: '2026-12-04', created_at: '2026-12-04T08:00:00Z',
  total: 130, paid: 0, due: 130, bundle_adjustment: 0, inscription: null, number: null, location: 'Исани', cancel_reason: null, can_edit: true,
  lines: [{ kit: 'Шапка', size: 'Единый', quantity: 1, unit_price: 20 }, { kit: 'Дождевик', size: 'L', quantity: 1, unit_price: 110 }],
  statuses: [{ status: 'new', at: '2026-12-04T08:00:00Z' }], events: [], payments: [], ...o,
});
function setup(orders: ParentOrder[] = []) {
  fake.rpc.eq_parent_orders = () => ({ enabled: true, orders });
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня', group_id: null, group_name: null }];
  fake.rpc.eq_kit_sizes = () => [
    { kit: 'Дождевик', size: 'L', sort: 1 }, { kit: 'Дождевик', size: 'M', sort: 2 }, { kit: 'Шапка', size: 'Единый', sort: 1 },
  ];
  fake.db.equipment_catalog = [
    { kit: 'Дождевик', price: 110, valid_from: '2026-01-01' }, { kit: 'Шапка', price: 20, valid_from: '2026-01-01' }, { kit: 'Носки', price: 15, valid_from: '2026-01-01' },
  ];
}
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openCreate = async () => { render(<ParentEquipment onBack={() => {}} />); fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' })); await screen.findByRole('form', { name: 'Новый заказ' }); };
const confirmCreate = () => {
  const review = screen.getByRole('dialog', { name: 'Подтверждение' });
  fireEvent.click(within(review).getByRole('button', { name: 'Подтвердить' }));
};

describe('Позиции без размера', () => {
  it('О1–О3: шапка заказывается без выбора размера, размер «Единый» уходит на сервер; смена на обычную позицию требует размер', async () => {
    setup();
    await openCreate();
    const submit = screen.getByRole('button', { name: 'Оформить заказ' });
    pick('Позиция 1', 'Шапка');
    expect(screen.queryByLabelText('Размер 1')).toBeNull();
    expect(screen.getByRole('form')).toHaveTextContent('Один размер для всех');
    expect(submit).not.toBeDisabled();
    pick('Позиция 1', 'Дождевик');
    expect(screen.getByLabelText('Размер 1')).toBeInTheDocument();
    expect(submit).toBeDisabled();
    pick('Позиция 1', 'Шапка');
    expect(submit).not.toBeDisabled();
    fake.rpc.eq_parent_create_order = () => ({ order_id: 'o1', location_missing: false, duplicate: false });
    fireEvent.click(submit);
    confirmCreate();
    await screen.findByText('Заказ оформлен');
    expect(fake.rpcCalls('eq_parent_create_order')[0]).toMatchObject({ p: 'p1', lines: [{ kit: 'Шапка', size: 'Единый', quantity: 1 }] });
  });

  it('О6: позиция без списка размеров по-прежнему недоступна', async () => {
    setup();
    await openCreate();
    const opt = screen.getByRole('option', { name: /Носки/ }) as HTMLOptionElement;
    expect(opt.disabled).toBe(true);
    expect(opt.textContent).toMatch(/размеры не заданы/);
  });

  it('О4: в списке заказов «Шапка» без слов «размер Единый», обычный размер выводится', async () => {
    setup([order()]);
    render(<ParentEquipment onBack={() => {}} />);
    const region = await screen.findByRole('region', { name: 'Заказ от 04.12.2026' });
    expect(region).toHaveTextContent('Шапка');
    expect(region.textContent).not.toMatch(/Единый/);
    expect(region.textContent).toMatch(/Дождевик, размер.L/);
  });

  it('О5: правка заказа с шапкой открывается с подставленным размером, сохранение без выбора размера', async () => {
    setup([order()]);
    render(<ParentEquipment onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Изменить/ }));
    await screen.findByRole('form', { name: 'Изменить заказ' });
    expect(screen.queryByLabelText('Размер 1')).toBeNull();
    pick('Количество 1', '2');
    fake.rpc.eq_parent_edit_order = () => ({ ok: true });
    fireEvent.click(screen.getByRole('button', { name: /Сохранить/ }));
    await screen.findByText(/Заказ изменен|Изменения сохранены/);
    expect(fake.rpcCalls('eq_parent_edit_order')[0].lines[0]).toMatchObject({ kit: 'Шапка', size: 'Единый', quantity: 2 });
  });
});
