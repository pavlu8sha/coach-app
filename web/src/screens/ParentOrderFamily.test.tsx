import { setLangForTests } from '../i18n';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentEquipment, { type ParentOrder } from './ParentEquipment';

// #652, AC-12: заказ нескольким детям одной формой. Условия: docs/acceptance/eq-652-ac12-family-order-2026-12-10.md (Э1–Э7).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kid = (id: string, name: string) => ({ player_id: id, full_name: name, group_id: null, group_name: null });
const KIDS = [kid('p1', 'Аня'), kid('p2', 'Боря'), kid('p3', 'Вера')];
function setup(kids = KIDS, orders: ParentOrder[] = []) {
  fake.rpc.eq_parent_orders = () => ({ enabled: true, orders });
  fake.rpc.my_children = () => kids;
  // Обычная семейная форма без загруженных фото: список фото успешно прочитан.
  fake.rpc.eq_product_list = () => [];
  fake.rpc.eq_kit_sizes = () => [
    { kit: 'Игровая форма', size: 'S', sort: 1 }, { kit: 'Игровая форма', size: 'M', sort: 2 }, { kit: 'Дождевик', size: 'L', sort: 1 },
  ];
  fake.db.equipment_catalog = [
    { kit: 'Игровая форма', price: 150, valid_from: '2026-01-01' }, { kit: 'Дождевик', price: 110, valid_from: '2026-01-01' },
  ];
}
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openCreate = async () => { render(<ParentEquipment onBack={() => {}} />); fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' })); await screen.findByRole('form', { name: 'Новый заказ' }); };
const confirmCreate = () => {
  const review = screen.getByRole('dialog', { name: 'Подтверждение' });
  fireEvent.click(within(review).getByRole('button', { name: 'Подтвердить' }));
};
const addKid = () => fireEvent.click(screen.getByRole('button', { name: 'Добавить еще ребенка' }));
const fillFirst = () => { pick('Позиция 1', 'Игровая форма'); pick('Размер 1', 'M'); };
const fillSecond = () => { pick('Боря: Позиция 1', 'Дождевик'); pick('Боря: Размер 1', 'L'); pick('Боря: Количество 1', '2'); };

describe('Э1. Один ребенок', () => {
  it('кнопки «Добавить еще ребенка» нет, отправка идет через eq_parent_create_order', async () => {
    setup([KIDS[0]]);
    await openCreate();
    expect(screen.queryByRole('button', { name: 'Добавить еще ребенка' })).toBeNull();
    fillFirst();
    fake.rpc.eq_parent_create_order = () => ({ order_id: 'o1', location_missing: false, duplicate: false });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByText('Заказ оформлен')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(1);
    expect(fake.rpcCalls('eq_parent_create_batch')).toHaveLength(0);
  });
});

describe('Э2–Э3. Несколько детей', () => {
  it('блок второго ребенка со своими позициями; один вызов eq_parent_create_batch с ключом; итог по обоим', async () => {
    setup();
    await openCreate();
    fillFirst();
    fireEvent.change(screen.getByLabelText('Надпись'), { target: { value: 'Аня' } });
    addKid();
    // второй ребенок по умолчанию первый свободный (Боря), свое имя в метках
    expect((screen.getByLabelText('Ребенок 2') as HTMLSelectElement).value).toBe('p2');
    expect(screen.getByTestId('first-kid')).toHaveTextContent('Аня'); // у первого ребенка свой заголовок, когда детей несколько
    fillSecond();
    fireEvent.change(screen.getByLabelText('Боря: Надпись'), { target: { value: 'Боря' } });
    fireEvent.change(screen.getByLabelText('Боря: Номер'), { target: { value: '7' } });
    expect(screen.getByRole('form')).toHaveTextContent('370 ₾'); // 150 + 2 × 110
    fake.rpc.eq_parent_create_batch = () => ({ orders: [{ player_id: 'p1', order_id: 'o1' }, { player_id: 'p2', order_id: 'o2' }], duplicate: false });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByText('Заказы оформлены')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
    const calls = fake.rpcCalls('eq_parent_create_batch');
    expect(calls).toHaveLength(1);
    expect(Object.keys(calls[0]).sort()).toEqual(['items', 'req']);
    expect(calls[0].req).toMatch(UUID);
    expect(calls[0].items).toEqual([
      { player_id: 'p1', lines: [{ kit: 'Игровая форма', size: 'M', quantity: 1 }], inscription: 'Аня', number: '' },
      { player_id: 'p2', lines: [{ kit: 'Дождевик', size: 'L', quantity: 2 }], inscription: 'Боря', number: '7' },
    ]);
  });

  it('один ребенок не выбирается дважды; кнопка исчезает, когда дети кончились; «Убрать ребенка» возвращает один вызов create_order', async () => {
    setup([KIDS[0], KIDS[1]]);
    await openCreate();
    addKid();
    expect(screen.queryByRole('button', { name: 'Добавить еще ребенка' })).toBeNull(); // оба ребенка уже в заказе
    const first = screen.getByLabelText('Ребенок') as HTMLSelectElement;
    expect(within(first).getByRole('option', { name: 'Боря' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Убрать ребенка Боря' }));
    expect(screen.getByRole('button', { name: 'Добавить еще ребенка' })).toBeInTheDocument();
    fillFirst();
    fake.rpc.eq_parent_create_order = () => ({ order_id: 'o1', location_missing: false, duplicate: false });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByText('Заказ оформлен')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_parent_create_batch')).toHaveLength(0);
  });

  it('сбой сети: данные обоих детей остались, повтор идет с тем же ключом', async () => {
    setup();
    await openCreate();
    fillFirst(); addKid(); fillSecond();
    fake.rpc.eq_parent_create_batch = () => ({ error: { message: 'Failed to fetch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось отправить, повторите');
    expect((screen.getByLabelText('Боря: Размер 1') as HTMLSelectElement).value).toBe('L');
    fake.rpc.eq_parent_create_batch = () => ({ orders: [], duplicate: true });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByText('Заказы оформлены')).toBeInTheDocument();
    const [a, b] = fake.rpcCalls('eq_parent_create_batch');
    expect(a.req).toBe(b.req);
  });
});

describe('Э4–Э5. Проверка и ошибки', () => {
  it('пока у любого ребенка не выбран размер, отправить нельзя', async () => {
    setup();
    await openCreate();
    fillFirst();
    const submit = screen.getByRole('button', { name: 'Оформить заказ' });
    expect(submit).not.toBeDisabled();
    addKid();
    expect(submit).toBeDisabled(); // у Бори пустая позиция
    expect(screen.getByRole('status')).toHaveTextContent('Заполните вещи и размеры: Боря.'); // подсказка называет ребенка
    pick('Боря: Позиция 1', 'Дождевик');
    expect(submit).toBeDisabled(); // размер не выбран
    expect(screen.getByRole('status')).toHaveTextContent('Боря');
    pick('Боря: Размер 1', 'L');
    expect(submit).not.toBeDisabled();
    expect(screen.queryByRole('status')).toBeNull();
    pick('Позиция 1', '');
    expect(screen.getByRole('status')).toHaveTextContent('Заполните вещи и размеры: Аня.'); // первый ребенок тоже называется
  });

  it('too many children и duplicate player: понятный текст без сырой ошибки', async () => {
    setup();
    await openCreate();
    fillFirst(); addKid(); fillSecond();
    fake.rpc.eq_parent_create_batch = () => ({ error: { message: 'duplicate player', code: '22023' } });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByRole('alert')).toHaveTextContent('Один ребенок указан в заказе дважды.');
    fake.rpc.eq_parent_create_batch = () => ({ error: { message: 'too many children', code: '22023' } });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('не больше 10 детей'));
  });
});

describe('Э6. Правка', () => {
  it('форма правки заказа не предлагает добавить ребенка', async () => {
    const o: ParentOrder = {
      id: 'o1', player_id: 'p1', player_name: 'Аня', status: 'new', source: 'parent', ordered_on: '2026-12-04', created_at: '2026-12-04T08:00:00Z',
      total: 150, paid: 0, due: 150, bundle_adjustment: 0, inscription: null, number: null, location: 'Исани', cancel_reason: null, can_edit: true,
      lines: [{ kit: 'Игровая форма', size: 'M', quantity: 1, unit_price: 150 }], statuses: [{ status: 'new', at: '2026-12-04T08:00:00Z' }], events: [], payments: [],
    };
    setup(KIDS, [o]);
    render(<ParentEquipment onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
    await screen.findByRole('form', { name: 'Изменить заказ' });
    expect(screen.queryByRole('button', { name: 'Добавить еще ребенка' })).toBeNull();
  });
});

describe('#1267 · черновик принадлежит ребенку', () => {
  it('смена ребенка, возврат с подтверждения и отправка только выбранного заказа', async () => {
    setup();
    await openCreate();
    fillFirst();
    pick('Надпись', 'AAA'); pick('Номер', '12');
    pick('Ребенок', 'p2');
    expect(screen.getByLabelText('Позиция 1')).toHaveValue('');
    expect(screen.getByLabelText('Надпись')).toHaveValue('');
    expect(screen.getByLabelText('Номер')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Оформить заказ' })).toBeDisabled();
    pick('Позиция 1', 'Дождевик'); pick('Размер 1', 'L');
    pick('Ребенок', 'p1');
    expect(screen.getByLabelText('Размер 1')).toHaveValue('M');
    expect(screen.getByLabelText('Надпись')).toHaveValue('AAA');
    expect(screen.getByLabelText('Номер')).toHaveValue('12');
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Назад' }));
    pick('Ребенок', 'p2');
    expect(screen.getByLabelText('Размер 1')).toHaveValue('L');
    fake.rpc.eq_parent_create_order = () => ({ order_id: 'o2' });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    expect(screen.getByRole('dialog')).not.toHaveTextContent('AAA');
    confirmCreate();
    await screen.findByText('Заказ оформлен');
    expect(fake.rpcCalls('eq_parent_create_order')).toEqual([expect.objectContaining({
      p: 'p2', insc: '', num: '', lines: [{ kit: 'Дождевик', size: 'L', quantity: 1 }],
    })]);
  });

  it('переносит черновик между секциями по ID и исключает скрытого ребенка из суммы и отправки', async () => {
    setup();
    await openCreate();
    fillFirst(); addKid(); fillSecond();
    pick('Боря: Номер', '7');
    pick('Ребенок 2', 'p3');
    expect(screen.getByLabelText('Вера: Позиция 1')).toHaveValue('');
    expect(screen.getByLabelText('Вера: Номер')).toHaveValue('');
    pick('Вера: Позиция 1', 'Игровая форма'); pick('Вера: Размер 1', 'S');
    pick('Ребенок', 'p2');
    expect(screen.getByLabelText('Номер')).toHaveValue('7');
    expect(screen.getByRole('form')).toHaveTextContent('370 ₾');
    fake.rpc.eq_parent_create_batch = () => ({ orders: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    await screen.findByText('Заказы оформлены');
    expect(fake.rpcCalls('eq_parent_create_batch')[0].items).toEqual([
      { player_id: 'p2', inscription: '', number: '7', lines: [{ kit: 'Дождевик', size: 'L', quantity: 2 }] },
      { player_id: 'p3', inscription: '', number: '', lines: [{ kit: 'Игровая форма', size: 'S', quantity: 1 }] },
    ]);
  });

  it('добавление восстанавливает черновик, явное удаление и закрытие очищают его', async () => {
    setup();
    await openCreate();
    fillFirst(); pick('Ребенок', 'p2'); addKid();
    expect(screen.getByLabelText('Аня: Размер 1')).toHaveValue('M');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать ребенка Аня' }));
    addKid();
    expect(screen.getByLabelText('Аня: Позиция 1')).toHaveValue('');
    pick('Ребенок 2', 'p3');
    pick('Ребенок', 'p1'); fillFirst(); pick('Ребенок', 'p2');
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' }));
    expect(await screen.findByLabelText('Позиция 1')).toHaveValue('');
  });
});

it('#1267 · одинаковые имена не смешивают черновики в английской форме', async () => {
  setLangForTests('en');
  try {
    setup([kid('p1', 'Alex'), kid('p2', 'Alex')]);
    render(<ParentEquipment onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Order equipment' }));
    await screen.findByRole('form', { name: 'New order' });
    pick('Item 1', 'Игровая форма');
    pick('Child', 'p2');
    expect(screen.getByLabelText('Item 1')).toHaveValue('');
    pick('Item 1', 'Дождевик');
    pick('Child', 'p1');
    expect(screen.getByLabelText('Item 1')).toHaveValue('Игровая форма');
  } finally {
    setLangForTests(null);
  }
});
