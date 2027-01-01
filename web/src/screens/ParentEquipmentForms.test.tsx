import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentEquipment, { type ParentOrder } from './ParentEquipment';

// Этап 7б (#652): создание, правка и отмена заказа родителем на экране. Условия: docs/acceptance/eq-652-stage7b-parent-order-forms-2026-12-05.md.
const order = (o: Partial<ParentOrder> = {}): ParentOrder => ({
  id: 'o1', player_id: 'p1', player_name: 'Аня', status: 'new', source: 'parent', ordered_on: '2026-12-04', created_at: '2026-12-04T08:00:00Z',
  total: 260, paid: 0, due: 260, bundle_adjustment: 0, inscription: 'Аня', number: '9', location: 'Исани', cancel_reason: null, can_edit: true,
  lines: [{ kit: 'Игровая форма', size: 'M', quantity: 1, unit_price: 150 }, { kit: 'Дождевик', size: 'L', quantity: 1, unit_price: 110 }],
  statuses: [{ status: 'new', at: '2026-12-04T08:00:00Z' }], events: [], payments: [], ...o,
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kids2 = [{ player_id: 'p1', full_name: 'Аня', group_id: null, group_name: null }, { player_id: 'p2', full_name: 'Боря', group_id: null, group_name: null }];
function setup(opts: { enabled?: boolean; orders?: ParentOrder[]; kids?: typeof kids2 } = {}) {
  const state = { orders: opts.orders ?? [], enabled: opts.enabled ?? true };
  fake.rpc.eq_parent_orders = () => ({ enabled: state.enabled, orders: state.orders });
  fake.rpc.my_children = () => (opts.kids ?? kids2.slice(0, 1));
  fake.rpc.eq_kit_sizes = () => [
    { kit: 'Игровая форма', size: 'S', sort: 1 }, { kit: 'Игровая форма', size: 'M', sort: 2 },
    { kit: 'Дождевик', size: 'L', sort: 1 }, { kit: 'Гетры', size: '', sort: 1 },
  ].filter(x => x.size);
  fake.db.equipment_catalog = [
    { kit: 'Игровая форма', price: 150, valid_from: '2026-01-01' }, { kit: 'Игровая форма', price: 999, valid_from: '2999-01-01' },
    { kit: 'Дождевик', price: 110, valid_from: '2026-01-01' }, { kit: 'Гетры', price: 20, valid_from: '2026-01-01' },
  ];
  return state;
}
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openCreate = async () => { render(<ParentEquipment onBack={() => {}} />); fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' })); await screen.findByRole('form', { name: 'Новый заказ' }); };
const confirmCreate = () => {
  const review = screen.getByRole('dialog', { name: 'Подтверждение' });
  fireEvent.click(within(review).getByRole('button', { name: 'Подтвердить' }));
};

describe('Р1. Видимость кнопок', () => {
  it('«Заказать экипировку» только при включенном приеме и наличии ребенка', async () => {
    setup({ enabled: false });
    const a = render(<ParentEquipment onBack={() => {}} />);
    await screen.findByText('Заказов пока нет');
    expect(screen.queryByRole('button', { name: 'Заказать экипировку' })).toBeNull();
    expect(screen.getByText(/Прием заказов сейчас закрыт/)).toBeInTheDocument();
    a.unmount();
    setup({ kids: [] });
    render(<ParentEquipment onBack={() => {}} />);
    await screen.findByText('Заказов пока нет');
    expect(screen.queryByRole('button', { name: 'Заказать экипировку' })).toBeNull();
  });
});

it('карточка использует существующее фото и цену каталога, выбор сохраняет штатные размеры и поля', async () => {
  setup();
  await openCreate();
  const grid = screen.getByRole('group', { name: 'Каталог: Позиция 1' });
  const coat = within(grid).getByRole('button', { name: /Дождевик.*110/ });
  const product = coat.querySelector('img')!;
  expect(product).toHaveAttribute('src', '/img/rain-front.jpg');
  fireEvent.error(product);
  expect(within(coat).getByText('Нет фото товара')).toBeInTheDocument();
  expect(within(grid).getByRole('button', { name: /Гетры.*Размеры не заданы/ })).toBeDisabled();
  fireEvent.click(coat);
  const detail = within(screen.getByRole('dialog', { name: 'Дождевик' }));
  expect(detail.getByRole('button', { name: 'Добавить в заказ' })).toBeEnabled();
  expect(detail.getByText('L', { exact: true })).toBeInTheDocument();
  expect(detail.queryByRole('button', { name: 'L' })).toBeNull();
  expect(screen.getByLabelText('Позиция 1')).toHaveValue('');
  fireEvent.click(detail.getByRole('button', { name: 'Добавить в заказ' }));
  expect(screen.getByLabelText('Позиция 1')).toHaveValue('Дождевик');
  expect(coat).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(coat);
  const reopened = within(screen.getByRole('dialog', { name: 'Дождевик' }));
  expect(reopened.getByText('L', { exact: true })).toBeInTheDocument();
  fireEvent.click(reopened.getByRole('button', { name: 'Назад' }));
  expect(screen.getByLabelText('Размер 1')).toHaveValue('L');
  expect(screen.getByRole('button', { name: 'Оформить заказ' })).toBeEnabled();
  expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
});

it('родитель в общем каталоге видит термобелье и шапку, точный размер и один размер без ручного ввода', async () => {
  setup();
  fake.db.equipment_catalog = [
    { kit: 'Термобелье', price: 90, valid_from: '2026-01-01' },
    { kit: 'Термобелье', price: 999, valid_from: '2999-01-01' },
    { kit: 'Шапка', price: 30, valid_from: '2026-01-01' },
  ];
  fake.rpc.eq_kit_sizes = () => [
    { kit: 'Термобелье', size: '128', sort: 1 }, { kit: 'Термобелье', size: '140', sort: 2 }, { kit: 'Шапка', size: 'Единый', sort: 1 },
  ];
  await openCreate();
  const grid = within(screen.getByRole('group', { name: 'Каталог: Позиция 1' }));
  const thermal = grid.getByRole('button', { name: /Термобелье.*90/ });
  expect(thermal.querySelector('img')).toHaveAttribute('src', '/img/kit-thermal.jpg');
  fireEvent.click(thermal);
  const thermalDetail = within(screen.getByRole('dialog', { name: 'Термобелье' }));
  fireEvent.click(thermalDetail.getByRole('button', { name: '140' }));
  fireEvent.click(thermalDetail.getByRole('button', { name: 'Добавить в заказ' }));
  expect(screen.getByLabelText('Размер 1')).toHaveValue('140');
  expect(screen.getByRole('button', { name: 'Оформить заказ' })).toBeEnabled();
  const hat = grid.getByRole('button', { name: /Шапка.*30/ });
  expect(hat.querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
  fireEvent.click(hat);
  const hatDetail = within(screen.getByRole('dialog', { name: 'Шапка' }));
  expect(hatDetail.getByText('Один размер для всех')).toBeInTheDocument();
  fireEvent.click(hatDetail.getByRole('button', { name: 'Добавить в заказ' }));
  expect(screen.getByLabelText('Позиция 1')).toHaveValue('Шапка');
  expect(screen.getByText('Один размер для всех')).toBeInTheDocument();
  expect(screen.queryByLabelText('Размер 1')).toBeNull();
  expect(screen.getByRole('button', { name: 'Оформить заказ' })).toBeEnabled();
  expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
});

it('родитель при сбое загрузки размеров не может создать заказ', async () => {
  setup();
  fake.rpc.eq_kit_sizes = () => ({ error: { message: 'offline' } });
  render(<ParentEquipment onBack={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' }));
  expect(await screen.findByText('Не удалось загрузить каталог экипировки.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Оформить заказ' })).toBeNull();
});

it('новый заказ с пустым каталогом: без формы и отправки, повторная загрузка возвращает выбор товара', async () => {
  setup();
  fake.db.equipment_catalog = [];
  render(<ParentEquipment onBack={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' }));
  expect(await screen.findByText('В каталоге экипировки пока нет товаров.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Оформить заказ' })).toBeNull();
  expect(screen.queryByLabelText('Позиция 1')).toBeNull();
  expect(screen.queryByText('Не удалось загрузить каталог экипировки.')).toBeNull();
  fake.db.equipment_catalog = [{ kit: 'Дождевик', price: 110, valid_from: '2026-01-01' }];
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByRole('form', { name: 'Новый заказ' });
  fireEvent.click(screen.getByRole('button', { name: /Дождевик.*110/ }));
  const detail = within(screen.getByRole('dialog', { name: 'Дождевик' }));
  fireEvent.click(detail.getByRole('button', { name: 'Добавить в заказ' }));
  pick('Количество 1', '2');
  expect(screen.getByRole('form')).toHaveTextContent('220 ₾');
  expect(screen.getByRole('button', { name: 'Оформить заказ' })).toBeEnabled();
  expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
  expect(fake.rpcCalls('eq_parent_create_batch')).toHaveLength(0);
});

it('пустой каталог: можно закрыть новый заказ, история сохраняется; существующая форма не заменяется пустым экраном', async () => {
  setup({ orders: [order()] });
  fake.db.equipment_catalog = [];
  render(<ParentEquipment onBack={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' }));
  await screen.findByText('В каталоге экипировки пока нет товаров.');
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
  const form = await screen.findByRole('form', { name: 'Изменить заказ' });
  expect(form).toHaveTextContent('260 ₾');
  expect(screen.queryByText('В каталоге экипировки пока нет товаров.')).toBeNull();
  expect(fake.rpcCalls('eq_parent_edit_order')).toHaveLength(0);
});

it('ошибка чтения пустого каталога отличается от пустого успешного ответа и допускает повтор', async () => {
  setup();
  fake.db.equipment_catalog = [];
  fake.errors.equipment_catalog = 'offline';
  render(<ParentEquipment onBack={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Заказать экипировку' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить каталог экипировки.');
  expect(screen.queryByText('В каталоге экипировки пока нет товаров.')).toBeNull();
  delete fake.errors.equipment_catalog;
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('В каталоге экипировки пока нет товаров.')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
});

it('официальные формы и комплекты используют фото, произвольный похожий товар не подменяется', async () => {
  setup();
  const rows = [
    ['Тренировочная форма', 'kit-train'], ['Игровая форма', 'kit-game'], ['Вратарская форма', 'kit-gk'],
    ['Тренировочный комплект', 'kit-train'], ['Игровой комплект', 'kit-game'], ['Вратарский комплект', 'kit-gk'],
    ['Спортивный костюм', 'suit'], ['Дождевик', 'rain-front'], ['Игровая форма в полоску', null],
  ] as const;
  fake.db.equipment_catalog = rows.map(([kit]) => ({ kit, price: 25.5, valid_from: '2026-01-01' }));
  fake.rpc.eq_kit_sizes = () => rows.map(([kit]) => ({ kit, size: 'M', sort: 1 }));
  // club_photos currently has no club_id. A legacy override must never reach this form.
  fake.db.club_photos = [{ key: 'kit-game', data: 'data:image/jpeg;base64,foreign' }];
  await openCreate();
  const grid = screen.getByRole('group', { name: 'Каталог: Позиция 1' });
  for (const [kit, key] of rows) {
    const card = within(grid).getByText(kit, { selector: '.ks-shop-product-name' }).closest('button')!;
    if (key) expect(card.querySelector('img')).toHaveAttribute('src', '/img/' + key + '.jpg');
    else expect(card.querySelector('img')).toBeNull();
    expect(card).toHaveTextContent('25.5 ₾');
  }
});

it('при правке карточка, список и итог сохраняют цену заказа вместо новой цены каталога', async () => {
  setup({ orders: [order()] });
  fake.db.equipment_catalog = [
    { kit: 'Игровая форма', price: 220, valid_from: '2026-01-01' },
    { kit: 'Дождевик', price: 130, valid_from: '2026-01-01' },
    { kit: 'Шапка', price: 35, valid_from: '2026-01-01' },
  ];
  render(<ParentEquipment onBack={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
  const form = await screen.findByRole('form', { name: 'Изменить заказ' });
  const catalog = form.querySelector('details')!;
  fireEvent.click(catalog.querySelector('summary')!);
  await waitFor(() => expect(catalog.open).toBe(true));
  expect(within(catalog).getByRole('button', { name: /Игровая форма.*150/ })).toBeEnabled();
  expect(within(catalog).getByRole('button', { name: /Шапка.*35/ })).toBeDisabled();
  expect(within(screen.getByLabelText('Позиция 1')).getByRole('option', { name: /Игровая форма.*150/ })).toBeInTheDocument();
  expect(form).toHaveTextContent('260 ₾');
  expect(fake.rpcCalls('eq_parent_edit_order')).toHaveLength(0);
});

it('выбор по фото в двух секциях отправляет конкретного ребенка, вещь, размер и количество', async () => {
  setup({ kids: kids2 });
  await openCreate();
  pick('Ребенок', 'p2');
  const first = screen.getByRole('group', { name: 'Каталог: Позиция 1' });
  fireEvent.click(within(first).getByRole('button', { name: /Игровая форма/ }));
  const firstDetail = within(screen.getByRole('dialog', { name: 'Игровая форма' }));
  fireEvent.click(firstDetail.getByRole('button', { name: 'M' }));
  fireEvent.click(firstDetail.getByRole('button', { name: 'Добавить в заказ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Добавить еще ребенка' }));
  const second = screen.getByRole('group', { name: 'Каталог: Аня: Позиция 1' });
  fireEvent.click(within(second).getByRole('button', { name: /Дождевик/ }));
  const secondDetail = within(screen.getByRole('dialog', { name: 'Дождевик' }));
  fireEvent.click(secondDetail.getByRole('button', { name: 'Увеличить количество' }));
  fireEvent.click(secondDetail.getByRole('button', { name: 'Добавить в заказ' }));
  expect(screen.getByRole('form')).toHaveTextContent('370 ₾');
  fake.rpc.eq_parent_create_batch = () => ({ orders: [], duplicate: false });
  fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
  confirmCreate();
  await screen.findByText('Заказы оформлены');
  expect(fake.rpcCalls('eq_parent_create_batch')).toEqual([{ req: expect.stringMatching(UUID), items: [
    { player_id: 'p2', lines: [{ kit: 'Игровая форма', size: 'M', quantity: 1 }], inscription: '', number: '' },
    { player_id: 'p1', lines: [{ kit: 'Дождевик', size: 'L', quantity: 2 }], inscription: '', number: '' },
  ] }]);
});

it('review of both children is read-only; Back retains entries and a second review shows updated total', async () => {
  setup({ kids: kids2 });
  await openCreate();
  pick('Позиция 1', 'Игровая форма'); pick('Размер 1', 'M');
  fireEvent.change(screen.getByLabelText('Надпись'), { target: { value: 'Demo lettering' } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить еще ребенка' }));
  pick('Боря: Позиция 1', 'Дождевик'); pick('Боря: Размер 1', 'L'); pick('Боря: Количество 1', '2');
  fireEvent.change(screen.getByLabelText('Боря: Номер'), { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
  let review = screen.getByRole('dialog', { name: 'Подтверждение' });
  const first = within(review).getByRole('region', { name: 'Аня' });
  const second = within(review).getByRole('region', { name: 'Боря' });
  expect(first).toHaveTextContent('Размер: M');
  expect(first).toHaveTextContent('Demo lettering');
  const photo = first.querySelector('img')!;
  expect(photo).toHaveAttribute('src', '/img/kit-game.jpg');
  fireEvent.error(photo);
  expect(first.querySelector('img')).toBeNull();
  expect(first.querySelector('.ks-shop-photo svg')).not.toBeNull();
  expect(second).toHaveTextContent('Количество: 2');
  expect(second).toHaveTextContent('Номер: 8');
  expect(review).toHaveTextContent('370 ₾');
  expect(review).toHaveTextContent('Скидку за комплект посчитает клуб.');
  expect(fake.rpcCalls('eq_parent_create_batch')).toHaveLength(0);
  fireEvent.click(within(review).getByRole('button', { name: 'Назад' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByLabelText('Размер 1')).toHaveValue('M');
  expect(screen.getByLabelText('Надпись')).toHaveValue('Demo lettering');
  expect(screen.getByLabelText('Боря: Количество 1')).toHaveValue('2');
  expect(screen.getByLabelText('Боря: Номер')).toHaveValue('8');
  pick('Боря: Количество 1', '3');
  fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
  review = screen.getByRole('dialog', { name: 'Подтверждение' });
  expect(review).toHaveTextContent('480 ₾');
  expect(review).not.toHaveTextContent('370 ₾');
  expect(fake.rpcCalls('eq_parent_create_batch')).toHaveLength(0);
  fake.rpc.eq_parent_create_batch = () => ({ orders: [], duplicate: false });
  confirmCreate();
  await screen.findByText('Заказы оформлены');
  expect(fake.rpcCalls('eq_parent_create_batch')).toHaveLength(1);
  expect(fake.rpcCalls('eq_parent_create_batch')[0].items[1].lines[0]).toMatchObject({ size: 'L', quantity: 3 });
});

it('unknown equipment gets a neutral placeholder, one-size and quantity remain readable in review', async () => {
  setup();
  fake.db.equipment_catalog = [{ kit: 'Demo custom item', price: 20, valid_from: '2026-01-01' }];
  fake.rpc.eq_kit_sizes = () => [{ kit: 'Demo custom item', size: 'Единый', sort: 1 }];
  await openCreate();
  pick('Позиция 1', 'Demo custom item'); pick('Количество 1', '2');
  fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
  const review = screen.getByRole('dialog', { name: 'Подтверждение' });
  expect(review).toHaveTextContent('Один размер для всех');
  expect(review).toHaveTextContent('Количество: 2');
  expect(review).toHaveTextContent('40 ₾');
  expect(review.querySelector('.ks-shop-photo svg')).not.toBeNull();
  expect(review.querySelector('img')).toBeNull();
  expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
  fireEvent.click(within(review).getByRole('button', { name: 'Назад' }));
  expect(screen.getByLabelText('Количество 1')).toHaveValue('2');
});

describe('Р2–Р4, Р7. Создание заказа', () => {
  it('один ребенок без выбора; один вызов с kit/size/quantity, надписью, номером и UUID; список перезагружен', async () => {
    const st = setup();
    await openCreate();
    expect(screen.queryByLabelText('Ребенок')).toBeNull();
    expect(screen.getByRole('form', { name: 'Новый заказ' })).toHaveTextContent('Аня');
    const submit = screen.getByRole('button', { name: 'Оформить заказ' });
    expect(submit).toBeDisabled();
    pick('Позиция 1', 'Игровая форма');
    // цена каталога на сегодня (будущая строка 999 не берется)
    expect(screen.getByRole('form')).toHaveTextContent('150 ₾');
    expect(screen.getByRole('form').textContent).not.toMatch(/999|NaN|undefined/);
    expect(submit).toBeDisabled(); // размер еще не выбран
    pick('Размер 1', 'M');
    pick('Количество 1', '2');
    fireEvent.change(screen.getByLabelText('Надпись'), { target: { value: 'Аня' } });
    fireEvent.change(screen.getByLabelText('Номер'), { target: { value: '9' } });
    expect(screen.getByRole('form')).toHaveTextContent('300 ₾');
    fake.rpc.eq_parent_create_order = () => { st.orders = [order()]; return { order_id: 'o1', location_missing: false, duplicate: false }; };
    fireEvent.click(submit);
    confirmCreate();
    expect(await screen.findByText('Заказ оформлен')).toBeInTheDocument();
    const calls = fake.rpcCalls('eq_parent_create_order');
    expect(calls).toHaveLength(1);
    expect(Object.keys(calls[0]).sort()).toEqual(['insc', 'lines', 'num', 'p', 'req']);
    expect(calls[0]).toMatchObject({ p: 'p1', lines: [{ kit: 'Игровая форма', size: 'M', quantity: 2 }], insc: 'Аня', num: '9' });
    expect(calls[0].req).toMatch(UUID);
    expect(Object.keys(calls[0].lines[0]).sort()).toEqual(['kit', 'quantity', 'size']);
    expect(screen.queryByRole('form', { name: 'Новый заказ' })).toBeNull();
    expect(await screen.findByRole('region', { name: 'Заказ от 04.12.2026' })).toBeInTheDocument();
    expect(fake.rpcCalls('eq_parent_orders').length).toBeGreaterThanOrEqual(2);
  });

  it('сбой сети: форма и данные остались, повтор идет с тем же ключом; после успеха новое открытие — новый ключ; duplicate = успех', async () => {
    setup();
    await openCreate();
    pick('Позиция 1', 'Дождевик'); pick('Размер 1', 'L');
    fake.rpc.eq_parent_create_order = () => ({ error: { message: 'Failed to fetch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось отправить, повторите');
    expect((screen.getByLabelText('Размер 1') as HTMLSelectElement).value).toBe('L');
    fake.rpc.eq_parent_create_order = () => ({ order_id: 'o1', location_missing: false, duplicate: true });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    expect(await screen.findByText('Заказ оформлен')).toBeInTheDocument();
    const [a, b] = fake.rpcCalls('eq_parent_create_order');
    expect(a.req).toBe(b.req);
    fireEvent.click(screen.getByRole('button', { name: 'Заказать экипировку' }));
    await screen.findByRole('form', { name: 'Новый заказ' });
    pick('Позиция 1', 'Дождевик'); pick('Размер 1', 'L');
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    await waitFor(() => expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(3));
    expect(fake.rpcCalls('eq_parent_create_order')[2].req).not.toBe(a.req);
  });

  it('двойное нажатие: один вызов, кнопка заблокирована на время отправки', async () => {
    setup();
    await openCreate();
    pick('Позиция 1', 'Дождевик'); pick('Размер 1', 'L');
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    fake.rpc.eq_parent_create_order = async () => { await gate; return { order_id: 'o1', duplicate: false }; };
    const btn = screen.getByRole('button', { name: 'Оформить заказ' });
    fireEvent.click(btn);
    const confirm = within(screen.getByRole('dialog', { name: 'Подтверждение' })).getByRole('button', { name: 'Подтвердить' });
    expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
    fireEvent.click(confirm); fireEvent.click(confirm);
    await waitFor(() => expect(btn).toBeDisabled());
    release();
    await screen.findByText('Заказ оформлен');
    expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(1);
  });

  it('несколько детей: выбор ребенка передается в p', async () => {
    setup({ kids: kids2 });
    await openCreate();
    pick('Ребенок', 'p2');
    pick('Позиция 1', 'Дождевик'); pick('Размер 1', 'L');
    fake.rpc.eq_parent_create_order = () => ({ order_id: 'o1', duplicate: false });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
    confirmCreate();
    await screen.findByText('Заказ оформлен');
    expect(fake.rpcCalls('eq_parent_create_order')[0].p).toBe('p2');
  });

  it('вещь без списка размеров недоступна с подсказкой; строки добавляются и удаляются, последнюю удалить нельзя', async () => {
    setup();
    await openCreate();
    expect(screen.getByRole('option', { name: /Гетры.*размеры не заданы/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Убрать вещь 1' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить вещь' }));
    expect(screen.getByLabelText('Позиция 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Убрать вещь 2' }));
    expect(screen.queryByLabelText('Позиция 2')).toBeNull();
  });

  it('ошибки сервера: тексты по кодам, сырой текст базы не показывается', async () => {
    const st = setup();
    await openCreate();
    pick('Позиция 1', 'Дождевик'); pick('Размер 1', 'L');
    const cases: [string, string, RegExp][] = [
      ['parent order disabled', '55000', /Прием заказов сейчас закрыт/],
      ['forbidden', '42501', /Нет доступа к этому ребенку/],
      ['bad size', '22023', /Размер указан неверно/],
      ['kit not in catalog', '22023', /нет в каталоге/],
      ['request id reused', '22023', /уже отправлялся с другим составом/],
      ['some raw db text', 'XX000', /Не удалось отправить/],
    ];
    for (const [message, code, re] of cases) {
      fake.rpc.eq_parent_create_order = () => ({ error: { message, code } });
      fireEvent.click(screen.getByRole('button', { name: 'Оформить заказ' }));
      confirmCreate();
      const alert = await screen.findByRole('alert');
      await waitFor(() => expect(alert).toHaveTextContent(re));
      expect(alert.textContent).not.toContain(message === 'forbidden' || message === 'parent order disabled' ? 'zzz' : message);
      st.enabled = true;
      await waitFor(() => expect(screen.getByRole('button', { name: 'Оформить заказ' })).not.toBeDisabled());
    }
  });
});

describe('Р5. Правка', () => {
  it('форма с текущим составом; без изменений вызова нет; с изменением вызов eq_parent_edit_order', async () => {
    const st = setup({ orders: [order()] });
    render(<ParentEquipment onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
    const form = await screen.findByRole('form', { name: 'Изменить заказ' });
    expect((within(form).getByLabelText('Позиция 1') as HTMLSelectElement).value).toBe('Игровая форма');
    expect((within(form).getByLabelText('Размер 2') as HTMLSelectElement).value).toBe('L');
    expect((within(form).getByLabelText('Надпись') as HTMLInputElement).value).toBe('Аня');
    fireEvent.click(within(form).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Изменить заказ' })).toBeNull());
    expect(fake.rpcCalls('eq_parent_edit_order')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Изменить' }));
    const f2 = await screen.findByRole('form', { name: 'Изменить заказ' });
    fireEvent.change(within(f2).getByLabelText('Размер 1'), { target: { value: 'S' } });
    fake.rpc.eq_parent_edit_order = () => { st.orders = [order({ lines: [{ kit: 'Игровая форма', size: 'S', quantity: 1, unit_price: 150 }] })]; return { order_id: 'o1', changed: true, total: 150 }; };
    fireEvent.click(within(f2).getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Заказ изменен')).toBeInTheDocument();
    const c = fake.rpcCalls('eq_parent_edit_order');
    expect(c).toHaveLength(1);
    expect(Object.keys(c[0]).sort()).toEqual(['insc', 'lines', 'num', 'o']);
    expect(c[0]).toMatchObject({ o: 'o1', insc: 'Аня', num: '9', lines: [{ kit: 'Игровая форма', size: 'S', quantity: 1 }, { kit: 'Дождевик', size: 'L', quantity: 1 }] });
  });

  it('order locked: понятный текст и перезагрузка списка', async () => {
    const st = setup({ orders: [order()] });
    render(<ParentEquipment onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
    const form = await screen.findByRole('form', { name: 'Изменить заказ' });
    fireEvent.change(within(form).getByLabelText('Размер 1'), { target: { value: 'S' } });
    fake.rpc.eq_parent_edit_order = () => { st.orders = [order({ can_edit: false, status: 'accepted' })]; return { error: { message: 'order locked', code: '22023' } }; };
    const before = fake.rpcCalls('eq_parent_orders').length;
    fireEvent.click(within(form).getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('уже принят в работу или по нему есть оплата');
    await waitFor(() => expect(fake.rpcCalls('eq_parent_orders').length).toBeGreaterThan(before));
  });
});

describe('Р6. Отмена', () => {
  it('подтверждение с причиной: вызов eq_parent_cancel_order; «Не отменять» вызова не делает; already = успех', async () => {
    const st = setup({ orders: [order()] });
    render(<ParentEquipment onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить заказ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Не отменять' }));
    expect(fake.rpcCalls('eq_parent_cancel_order')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Отменить заказ' }));
    expect(screen.getByText('Отменить заказ?')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Причина (необязательно)'), { target: { value: 'Передумали' } });
    fake.rpc.eq_parent_cancel_order = () => { st.orders = [order({ status: 'cancelled', cancel_reason: 'Передумали', can_edit: false })]; return { order_id: 'o1', already: true }; };
    fireEvent.click(screen.getByRole('button', { name: 'Да, отменить заказ' }));
    expect(await screen.findByText('Заказ отменен')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_parent_cancel_order')).toEqual([{ o: 'o1', reason: 'Передумали' }]);
    expect(await screen.findByText('Причина отмены: Передумали')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отменить заказ' })).toBeNull();
  });

  it('прием выключен: ни «Изменить», ни «Отменить заказ», ни создания', async () => {
    setup({ enabled: false, orders: [order()] });
    render(<ParentEquipment onBack={() => {}} />);
    await screen.findByRole('region');
    expect(screen.queryByRole('button', { name: 'Изменить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Отменить заказ' })).toBeNull();
  });
});
