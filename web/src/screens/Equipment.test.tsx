import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { seedClubProfile } from '../lib/clubProfile';
import { KICKSTART_PROFILE } from '../test/clubProfileFixture';
import Equipment from './Equipment';
import { playerTeam, today } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import { useNav } from '../nav';

const order = (id: string, name: string, total: number, paid: number, issued: string[] = []) => ({
  id, ordered_on: '2026-09-10', total, paid, installment: false, number: '7', inscription: null, location: 'Зал',
  players: { full_name: name },
  equipment_order_lines: [{ id: `${id}-f`, kit: 'Форма', size: '128', quantity: 1 }, { id: `${id}-k`, kit: 'Куртка', size: '128', quantity: 1 }],
  equipment_issues: issued.map(kit => ({ kit, issued_on: '2026-09-20', issued_by: 'Павел' })),
});
function seed() {
  fake.db.equipment_orders = [order('o1', 'Иванов Петр', 160, 160, ['Форма', 'Куртка']), order('o2', 'Сидоров Ян', 160, 60), order('o3', 'Петров Иван', 160, 160, ['Форма'])];
  fake.db.equipment_catalog = [
    { kit: 'Форма', price: 100, valid_from: '2026-08-01' },
    { kit: 'Куртка', price: 60, valid_from: '2026-08-01' },
  ];
  fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр' }];
}

// docs/EQUIPMENT_LINK_ACCEPTANCE.md, Э6
describe('ссылка на экипировку для родителя', () => {
  const URL = 'https://t.me/kicksapp?startapp=equipment';
  const button = () => screen.findByRole('button', { name: 'Скопировать ссылку для родителя' });
  const clipboard = (writeText: (t: string) => Promise<void>) => vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });

  it('копирует ссылку с ботом клуба', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard(writeText);
    seed();
    render(<Equipment />);
    fireEvent.click(await button());
    expect(await screen.findByRole('button', { name: 'Ссылка скопирована' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(URL);
  });
  it('буфер недоступен: ссылка показана текстом', async () => {
    clipboard(() => Promise.reject(new Error('нет доступа')));
    seed();
    render(<Equipment />);
    fireEvent.click(await button());
    expect(await screen.findByText(URL)).toBeInTheDocument();
  });
  it('без бота в паспорте кнопки нет', async () => {
    seedClubProfile({ ...KICKSTART_PROFILE, botUsername: null });
    seed();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByRole('button', { name: 'Скопировать ссылку для родителя' })).toBeNull();
  });
});

describe('«Экипировка»', () => {
  it('различает фильтры и команды перехода в одной группе (#1018)', async () => {
    seed();
    render(<Equipment />);
    const group = within(await screen.findByRole('group', { name: 'Раздел' }));
    expect(group.queryByRole('tab')).toBeNull();
    expect(group.getByRole('button', { pressed: true })).toHaveTextContent('Все');
    expect(group.getAllByRole('button', { pressed: false })).toHaveLength(3);
    for (const name of ['Каталог', 'Текст']) {
      expect(group.getByRole('button', { name })).not.toHaveAttribute('aria-pressed');
    }
    fireEvent.click(group.getByRole('button', { name: 'Не выданы' }));
    expect(group.getByRole('button', { pressed: true })).toHaveTextContent('Не выданы');
  });

  it('список: оплата и выдача; фильтры «Не оплачены» и «Не выданы»', async () => {
    seed();
    render(<Equipment />);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByText('60 из 160 ₾')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Не оплачены' }));
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Не выданы' }));
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument(); // выдан полностью
    expect(screen.getByText('Петров Иван')).toBeInTheDocument(); // выдана часть
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
  });

  it('фильтр «Неполные»: нет размера или номера, у гетр и носков номер не нужен', async () => {
    seed();
    const o = fake.db.equipment_orders as ReturnType<typeof order>[];
    o[1].equipment_order_lines = [{ id: 'o2-f', kit: 'Форма', size: '', quantity: 1 }];
    o[2].number = '';
    o.push({ ...order('o4', 'Носков Олег', 35, 35), number: '', equipment_order_lines: [{ id: 'o4-g', kit: 'Гетры', size: '30', quantity: 1 }] });
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Неполные' }));
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    expect(screen.queryByText('Носков Олег')).not.toBeInTheDocument();
    expect(screen.getByText(/не заполнено: размер/)).toBeInTheDocument();
    expect(screen.getByText(/не заполнено: номер/)).toBeInTheDocument();
  });

  it('номер из другого заказа игрока: подсказка в «Неполных» и кнопка «Подставить»', async () => {
    seed();
    const o = fake.db.equipment_orders as (ReturnType<typeof order> & { player_id?: string })[];
    o[0].player_id = 'p1'; o[0].number = '7';
    o.push({ ...order('o5', 'Иванов Петр', 100, 100), number: '', player_id: 'p1' });
    render(<Equipment />);
    await screen.findAllByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Неполные' }));
    expect(await screen.findByText(/номер 7 есть в другом заказе/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Иванов Петр'));
    fireEvent.click(await screen.findByRole('button', { name: /Подставить номер 7/ }));
    expect(screen.getByLabelText('Номер')).toHaveValue('7');
  });

  it('поиск по имени', async () => {
    seed();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'сидор' } });
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
  });

  it('платеж по заказу и понятное сообщение о переплате', async () => {
    seed();
    fake.rpc.eq_add_payment = () => ({ error: { message: 'paid above total' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.change(await screen.findByLabelText(/^Способ оплаты/), { target: { value: 'Наличные' } });
    fireEvent.change(await screen.findByLabelText(/Сумма платежа, ₾/), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    expect(await screen.findByText('Оплата больше суммы заказа.')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_add_payment')).toEqual([{ o: 'o2', amt: 500, d: today(), mth: 'Наличные', req: expect.any(String) }]);
  });

  it('#474: в оплате заказа дата по умолчанию сегодня, предыдущую можно выбрать, в RPC уходит она', async () => {
    seed();
    fake.rpc.eq_add_payment = () => 160;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    const dateInput = await screen.findByLabelText('Дата платежа') as HTMLInputElement;
    expect(dateInput.value).toBe(today());
    expect(dateInput).toHaveAttribute('max', today());
    fireEvent.change(dateInput, { target: { value: '2026-10-13' } });
    fireEvent.change(await screen.findByLabelText(/^Способ оплаты/), { target: { value: 'Перевод' } });
    fireEvent.change(await screen.findByLabelText(/Сумма платежа, ₾/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toEqual([{ o: 'o2', amt: 100, d: '2026-10-13', mth: 'Перевод', req: expect.any(String) }]));
    await waitFor(() => expect((screen.getByLabelText('Дата платежа') as HTMLInputElement).value).toBe(today()));
  });

  it('#474: будущая дата в оплате заказа отклоняется до вызова RPC', async () => {
    seed();
    fake.rpc.eq_add_payment = () => 160;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.change(await screen.findByLabelText('Дата платежа'), { target: { value: '2999-01-05' } });
    fireEvent.change(await screen.findByLabelText(/^Способ оплаты/), { target: { value: 'Наличные' } });
    fireEvent.change(await screen.findByLabelText(/Сумма платежа, ₾/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    expect(await screen.findByText('Дата платежа не может быть в будущем.')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_add_payment')).toHaveLength(0);
  });

  it('выдача вещи отмечается по позиции', async () => {
    seed();
    fake.rpc.eq_set_issued = () => null;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    const kit = (await screen.findByText('Форма')).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(kit).getByRole('button', { name: 'Отметить выдачу' }));
    await waitFor(() => expect(fake.rpcCalls('eq_set_issued')[0]).toMatchObject({ o: 'o2', k: 'Форма', on_: true }));
  });

  it('новый заказ: позиции из каталога, сумма по каталогу, вызов eq_create_order', async () => {
    seed();
    fake.rpc.eq_create_order = () => 'new-order';
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.click(await screen.findByLabelText(/Форма/));
    fireEvent.click(screen.getByLabelText(/Куртка/));
    expect(screen.getByText('По каталогу: 160 ₾')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Размер: Форма'), { target: { value: '128' } });
    fireEvent.change(screen.getByLabelText('Номер'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')).toHaveLength(1));
    const call = fake.rpcCalls('eq_create_order')[0];
    expect(call.p).toBe('p1');
    expect(call.lines).toEqual([{ kit: 'Форма', size: '128', quantity: 1 }, { kit: 'Куртка', size: '', quantity: 1 }]);
    expect(call.custom_total).toBeNull();
  });

  it('общий фотокаталог администратора выбирает товар и его точные размеры, сохраняя ручные и пустые значения', async () => {
    seed();
    fake.db.equipment_catalog = [
      { kit: 'Термобелье', price: 90, valid_from: '2026-01-01' },
      { kit: 'Термобелье', price: 999, valid_from: '2999-01-01' },
      { kit: 'Шапка', price: 30, valid_from: '2026-01-01' },
      { kit: 'Новая позиция', price: 20, valid_from: '2026-01-01' },
    ];
    fake.rpc.eq_kit_sizes = () => [
      { kit: 'Термобелье', size: '128', sort: 1 },
      { kit: 'Термобелье', size: '140', sort: 2 },
      { kit: 'Шапка', size: 'Единый', sort: 1 },
    ];
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const grid = within(await screen.findByRole('group', { name: 'Каталог: Что заказываем' }));
    const thermal = grid.getByRole('button', { name: /Термобелье.*90/ });
    expect(thermal.querySelector('img')).toHaveAttribute('src', '/img/kit-thermal.jpg');
    fireEvent.click(thermal);
    expect(thermal).toHaveAttribute('aria-pressed', 'true');
    const size = screen.getByRole('combobox', { name: 'Размер: Термобелье' });
    fireEvent.change(size, { target: { value: '140' } });
    expect(screen.getByLabelText('Размер: Термобелье')).toHaveValue('140');
    expect(screen.getByText('По каталогу: 90 ₾')).toBeInTheDocument();
    const hat = grid.getByRole('button', { name: /Шапка.*30/ });
    expect(hat.querySelector('img')).toHaveAttribute('src', '/img/kit-beanie.jpg');
    fireEvent.click(hat);
    expect(screen.getByLabelText('Размер: Шапка')).toHaveValue('');
    expect(within(screen.getByRole('combobox', { name: 'Размер: Шапка' })).getByRole('option', { name: 'Единый' })).toBeInTheDocument();
    const custom = grid.getByRole('button', { name: /Новая позиция.*Размеры не заданы/ });
    expect(custom).toBeEnabled();
    fireEvent.click(custom);
    const manual = screen.getByLabelText('Размер: Новая позиция');
    expect(manual).toHaveValue('');
    fireEvent.change(manual, { target: { value: 'архивный' } });
    expect(manual).toHaveValue('архивный');
    expect(screen.getByText('По каталогу: 140 ₾')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_create_order')).toHaveLength(0);
  });

  it('Р1, Р4–Р6: одна вещь в четырех размерах одним заказом; лишний размер убирается, галочка снимает все', async () => {
    seed();
    fake.db.equipment_catalog = [{ kit: 'Термобелье', price: 90, valid_from: '2026-01-01' }, { kit: 'Шапка', price: 20, valid_from: '2026-01-01' }];
    fake.rpc.eq_kit_sizes = () => [...['128', '140', '152', '164'].map((size, sort) => ({ kit: 'Термобелье', size, sort })), { kit: 'Шапка', size: 'Единый', sort: 1 }];
    fake.rpc.eq_create_order = () => 'new-order';
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const box = await screen.findByRole('checkbox', { name: /Термобелье/ });
    fireEvent.click(box);
    const first = await screen.findByRole('combobox', { name: 'Размер: Термобелье' });
    expect(first.closest('.field')).not.toBeNull(); // общий стиль полей
    expect(screen.queryByRole('button', { name: /^Убрать размер/ })).toBeNull();
    fireEvent.change(first, { target: { value: '128' } });
    const add = () => fireEvent.click(screen.getByRole('button', { name: 'Добавить размер: Термобелье' }));
    ['140', 'лишний', '152', '164'].forEach((size, i) => {
      add();
      if (size !== 'лишний') fireEvent.change(screen.getByLabelText(`Размер: Термобелье, ${i + 2}`), { target: { value: size } });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Убрать размер: Термобелье, 3' }));
    expect(screen.getByLabelText('Размер: Термобелье, 3')).toHaveValue('152');
    fireEvent.change(screen.getByLabelText('Количество: Термобелье, 2'), { target: { value: '2' } });
    expect(screen.getByText('По каталогу: 450 ₾')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Шапка/ }));
    expect(screen.queryByRole('button', { name: 'Добавить размер: Шапка' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Шапка/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')).toHaveLength(1));
    expect(fake.rpcCalls('eq_create_order')[0].lines).toEqual([
      { kit: 'Термобелье', size: '128', quantity: 1 }, { kit: 'Термобелье', size: '140', quantity: 2 },
      { kit: 'Термобелье', size: '152', quantity: 1 }, { kit: 'Термобелье', size: '164', quantity: 1 },
    ]);
  });

  it('Р6: снятая галочка убирает все размеры вещи', async () => {
    seed();
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    const box = await screen.findByRole('checkbox', { name: /Форма/ });
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить размер: Форма' }));
    expect(screen.getByText('По каталогу: 200 ₾')).toBeInTheDocument();
    fireEvent.click(box);
    expect(screen.getByText('По каталогу: 0 ₾')).toBeInTheDocument();
    fireEvent.click(box);
    expect(screen.getByText('По каталогу: 100 ₾')).toBeInTheDocument();
  });

  it('при добавлении вещи смена товара очищает только новый размер, не меняя историческую строку и оплату', async () => {
    seed();
    fake.db.equipment_catalog.push({ kit: 'Термобелье', price: 90, valid_from: '2026-01-01' }, { kit: 'Шапка', price: 30, valid_from: '2026-01-01' });
    fake.rpc.eq_kit_sizes = () => [{ kit: 'Термобелье', size: '140', sort: 1 }, { kit: 'Шапка', size: 'Единый', sort: 1 }];
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    await screen.findByText('Добавить вещь');
    fireEvent.click(screen.getByText('Каталог с фото'));
    const grid = within(await screen.findByRole('group', { name: 'Каталог: Вещь' }));
    fireEvent.click(grid.getByRole('button', { name: /Термобелье/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Размер новой вещи' }), { target: { value: '140' } });
    expect(screen.getByLabelText('Размер новой вещи')).toHaveValue('140');
    fireEvent.click(grid.getByRole('button', { name: /Шапка/ }));
    expect(screen.getByLabelText('Размер новой вещи')).toHaveValue('');
    expect(screen.getByLabelText('Размер: Форма')).toHaveValue('128');
    expect(fake.db.equipment_orders[1].total).toBe(160);
    expect(fake.db.equipment_orders[1].paid).toBe(60);
    expect(fake.rpcCalls('eq_add_line')).toHaveLength(0);
    expect(fake.rpcCalls('eq_edit_line')).toHaveLength(0);
  });

  it('администратор сохраняет ручной размер при сбое загрузки подсказок', async () => {
    seed();
    fake.db.equipment_catalog = [{ kit: 'Термобелье', price: 90, valid_from: '2026-01-01' }];
    fake.rpc.eq_kit_sizes = () => ({ error: { message: 'offline' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const grid = within(await screen.findByRole('group', { name: 'Каталог: Что заказываем' }));
    fireEvent.click(grid.getByRole('button', { name: /Термобелье.*90/ }));
    expect(await screen.findByText('Не удалось загрузить размеры. Введите размер вручную или повторите.')).toBeInTheDocument();
    expect(grid.queryByText('Размеры не заданы')).toBeNull();
    const manual = screen.getByLabelText('Размер: Термобелье');
    expect(manual).toHaveValue('');
    fireEvent.change(manual, { target: { value: 'старый' } });
    expect(manual).toHaveValue('старый');
    expect(screen.getByText('По каталогу: 90 ₾')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_create_order')).toHaveLength(0);
  });

  it('после повтора каталога новый заказ блокируется до явного удаления исчезнувших вещей; ручной размер оставшейся сохранен', async () => {
    seed();
    fake.rpc.eq_kit_sizes = () => ({ error: { message: 'offline' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const group = () => within(screen.getByRole('group', { name: 'Каталог: Что заказываем' }));
    fireEvent.click(group().getByRole('button', { name: /Форма.*100/ }));
    fireEvent.click(group().getByRole('button', { name: /Куртка.*60/ }));
    fireEvent.change(screen.getByLabelText('Размер: Куртка'), { target: { value: 'ручной-128' } });
    fake.db.equipment_catalog = [{ kit: 'Куртка', price: 70, valid_from: '2026-08-01' }, { kit: 'Шапка', price: 20, valid_from: '2026-08-01' }];
    fake.rpc.eq_kit_sizes = () => [{ kit: 'Куртка', size: '140', sort: 1 }];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText(/В каталоге больше нет выбранных вещей: Форма/)).toBeInTheDocument();
    expect(group().queryByRole('button', { name: /Форма/ })).toBeNull();
    expect(screen.getByLabelText('Размер: Куртка — Другой')).toHaveValue('ручной-128');
    expect(screen.getByText('По каталогу: 70 ₾')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Создать заказ' });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(fake.rpcCalls('eq_create_order')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Убрать недоступные вещи' }));
    expect(save).toBeEnabled();
    expect(screen.getByLabelText('Размер: Куртка — Другой')).toHaveValue('ручной-128');
    fake.rpc.eq_create_order = () => 'new-order';
    fireEvent.click(save);
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')).toHaveLength(1));
    expect(fake.rpcCalls('eq_create_order')[0].lines).toEqual([{ kit: 'Куртка', size: 'ручной-128', quantity: 1 }]);
  });

  it('после повтора каталога исчезнувшая единственная вещь не оставляет доступной кнопку создания', async () => {
    seed();
    fake.rpc.eq_kit_sizes = () => ({ error: { message: 'offline' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.click(within(await screen.findByRole('group', { name: 'Каталог: Что заказываем' })).getByRole('button', { name: /Форма.*100/ }));
    fake.db.equipment_catalog = [{ kit: 'Шапка', price: 20, valid_from: '2026-08-01' }];
    fake.rpc.eq_kit_sizes = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать недоступные вещи' }));
    expect(screen.getByRole('button', { name: 'Создать заказ' })).toBeDisabled();
    expect(screen.getByText('По каталогу: 0 ₾')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_create_order')).toHaveLength(0);
  });

  it('повтор каталога при добавлении вещи сохраняет ручной размер пока вещь доступна и сбрасывает исчезнувшую', async () => {
    seed();
    fake.rpc.eq_kit_sizes = () => ({ error: { message: 'offline' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    const choose = await screen.findByLabelText('Вещь');
    await waitFor(() => expect(within(choose).getByRole('option', { name: /Форма/ })).toBeInTheDocument());
    fireEvent.change(choose, { target: { value: 'Форма' } });
    fireEvent.change(screen.getByLabelText('Размер новой вещи'), { target: { value: 'ручной' } });
    const add = screen.getByRole('button', { name: 'Добавить в заказ' });
    // Successful catalogue refresh, size lookup still unavailable: existing choice and manual size stay.
    fake.db.equipment_catalog = [{ kit: 'Форма', price: 111, valid_from: '2026-08-01' }];
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(within(choose).getByRole('option', { name: /Форма.*111/ })).toBeInTheDocument());
    expect(choose).toHaveValue('Форма');
    expect(screen.getByLabelText('Размер новой вещи')).toHaveValue('ручной');
    fake.db.equipment_catalog = [{ kit: 'Шапка', price: 20, valid_from: '2026-08-01' }];
    fake.rpc.eq_kit_sizes = () => [{ kit: 'Шапка', size: 'Единый', sort: 1 }];
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Выбранная вещь больше недоступна. Выберите другую вещь.')).toBeInTheDocument();
    expect(choose).toHaveValue('');
    expect(screen.getByLabelText('Размер новой вещи')).toHaveValue('');
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(fake.rpcCalls('eq_add_line')).toHaveLength(0);
    expect(screen.getByLabelText('Размер: Форма')).toHaveValue('128');
    fireEvent.change(choose, { target: { value: 'Шапка' } });
    expect(add).toBeEnabled();
    expect(screen.getByLabelText('Размер новой вещи')).toHaveValue('');
    expect(fake.rpcCalls('eq_edit_line')).toHaveLength(0);
  });

  it('исчезнувшая вещь: выбор, сделанный сразу после появления сообщения, не стирается отложенным сбросом', async () => {
    seed();
    fake.rpc.eq_kit_sizes = () => ({ error: { message: 'offline' } }); // показывает кнопку «Повторить»
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    const choose = await screen.findByLabelText<HTMLSelectElement>('Вещь');
    await waitFor(() => expect(within(choose).getByRole('option', { name: /Форма/ })).toBeInTheDocument());
    fireEvent.change(choose, { target: { value: 'Форма' } });
    fake.db.equipment_catalog = [{ kit: 'Шапка', price: 20, valid_from: '2026-08-01' }];
    const gone = 'Выбранная вещь больше недоступна. Выберите другую вещь.';
    // Наблюдатель срабатывает сразу после отрисовки сообщения, раньше отложенных эффектов React.
    // Событие отправляем без fireEvent: он обернут в act и сам выполнил бы эти эффекты до выбора.
    let picked = false;
    const observer = new MutationObserver(() => {
      if (picked || !screen.queryByText(gone)) return;
      picked = true;
      choose.value = 'Шапка';
      choose.dispatchEvent(new Event('change', { bubbles: true }));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
      await waitFor(() => expect(picked).toBe(true));
    } finally { observer.disconnect(); }
    await waitFor(() => expect(screen.queryByText(gone)).not.toBeInTheDocument());
    expect(choose).toHaveValue('Шапка');
    expect(screen.getByRole('button', { name: 'Добавить в заказ' })).toBeEnabled();
  });

  it('после создания заказа остаемся на списке экипировки, а не уходим на «Еще» (правка 24.11)', async () => {
    seed();
    fake.rpc.eq_create_order = () => 'new-order';
    let nav: ReturnType<typeof useNav> | undefined;
    const Probe = () => { nav = useNav(); return null; };
    render(<><Probe /><Equipment /></>);
    await screen.findByText('Иванов Петр');
    act(() => nav!.push('under')); // как в приложении: под экраном экипировки лежит «Еще»
    const depth = nav!.depth;
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.click(await screen.findByLabelText(/Форма/));
    fireEvent.change(screen.getByLabelText('Размер: Форма'), { target: { value: '128' } });
    fireEvent.change(screen.getByLabelText('Номер'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')).toHaveLength(1));
    expect(await screen.findByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
    expect(nav!.depth).toBe(depth);
    expect(nav!.top.screen).toBe('under');
  });

  it('новый заказ: клиент не считает скидку и не шлет сумму, скидку посчитает база (#652, 0208)', async () => {
    seed();
    fake.db.equipment_catalog = [
      { kit: 'Тренировочная форма', price: 160, valid_from: '2026-01-01' },
      { kit: 'Спортивный костюм', price: 150, valid_from: '2026-01-01' },
      { kit: 'Дождевик', price: 110, valid_from: '2026-01-01' },
    ];
    fake.db.equipment_orders = [{ id: 'o9', player_id: 'p1', ordered_on: '2026-09-01', total: 200, paid: 200, installment: false, number: '7', inscription: null, location: null, status: 'issued', equipment_order_status_history: [], players: { full_name: 'Иванов Петр' }, equipment_order_lines: [{ kit: 'Игровая форма', size: '128', quantity: 1 }], equipment_issues: [] }];
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [];
    fake.rpc.eq_create_order = () => 'o10';
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.click(await screen.findByLabelText(/Тренировочная форма/));
    fireEvent.click(screen.getByLabelText(/Спортивный костюм/));
    fireEvent.click(screen.getByLabelText(/Дождевик/));
    expect(screen.getByText('По каталогу: 420 ₾')).toBeInTheDocument();
    expect(screen.queryByText(/К оплате/)).not.toBeInTheDocument();
    expect(screen.getByText(/система посчитает сама/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')[0]).toMatchObject({ p: 'p1', custom_total: null }));
  });

  it('новый заказ: ключ идемпотентности сохраняется при ошибке и повторе (#652, 0203)', async () => {
    seed();
    let n = 0;
    fake.rpc.eq_create_order = () => (++n === 1 ? { error: { message: 'network error' } } : 'new-order');
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.click(await screen.findByLabelText(/Форма/));
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('eq_create_order');
    expect(a.req).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(b.req).toBe(a.req);
  });

  it('номер занят: подсказка называет только игрока из той же возрастной группы и не мешает создать заказ', async () => {
    seed();
    const ord = (id: string, pid: string, name: string, grp: string, number: string) => ({ id, player_id: pid, number, players: { full_name: name, groups: { name: grp } }, equipment_order_lines: [], equipment_issues: [], equipment_order_status_history: [] });
    fake.db.equipment_orders = [
      ...fake.db.equipment_orders,
      ord('o7', 'p7', 'Тот Же Возраст', 'U9-B', '19'),
      ord('o8', 'p8', 'Другая Группа', 'U11', '19'),
      ord('o9', 'p9', 'Площадка Исани', 'Isani', '19'),
    ];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', groups: { location: null, name: 'U9-A' } }];
    fake.rpc.eq_create_order = () => 'new-order';
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.click(await screen.findByLabelText(/Форма/));
    fireEvent.change(screen.getByLabelText('Номер'), { target: { value: '19' } });
    const msg = await screen.findByText(/Номер 19 уже есть в группе U9-A/);
    expect(msg.textContent).not.toContain('объедините');
    expect(msg.textContent).toContain('Тот Же Возраст (U9-B)');
    expect(msg.textContent).not.toContain('Другая Группа');
    expect(msg.textContent).not.toContain('Площадка Исани');
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_create_order')).toHaveLength(1));
  });

  it('размер правится отдельно по каждой вещи (eq_edit_line)', async () => {
    seed();
    fake.rpc.eq_edit_line = () => null;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.change(await screen.findByLabelText('Размер: Куртка'), { target: { value: '140' } });
    const card = screen.getByLabelText('Размер: Куртка').closest('.ks-card') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('eq_edit_line')).toEqual([{ l: 'o2-k', sz: '140', qty: 1 }]));
  });

  it('выданной вещи количество не меняется, размер можно', async () => {
    seed();
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Петров Иван'));
    expect(await screen.findByLabelText('Количество: Форма')).toBeDisabled();
    expect(screen.getByLabelText('Количество: Куртка')).not.toBeDisabled();
    expect(screen.getByLabelText('Размер: Форма')).not.toBeDisabled();
  });

  it('добавить вещь и убрать вещь', async () => {
    seed();
    fake.rpc.eq_add_line = () => 'new';
    fake.rpc.eq_delete_line = () => null;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.change(await screen.findByLabelText('Вещь'), { target: { value: 'Форма' } });
    fireEvent.change(screen.getByLabelText('Размер новой вещи'), { target: { value: '134' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_add_line')).toEqual([{ o: 'o2', k: 'Форма', sz: '134', qty: 1 }]));
    const card = screen.getByLabelText('Размер: Куртка').closest('.ks-card') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Убрать' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(fake.rpcCalls('eq_delete_line')).toEqual([{ l: 'o2-k' }]));
  });


  it('вещь, добавленная в заказ, остается после выхода через «Назад» стека навигации и повторного входа', async () => {
    seed();
    fake.db.equipment_catalog = [...(fake.db.equipment_catalog as object[]), { kit: 'Дождевик', price: 150, valid_from: '2026-08-01' }];
    fake.rpc.eq_add_line = (a: { o: string; k: string; sz: string; qty: number }) => {
      const o = (fake.db.equipment_orders as ReturnType<typeof order>[]).find(x => x.id === a.o)!;
      o.equipment_order_lines = [...o.equipment_order_lines, { id: 'new-1', kit: a.k, size: a.sz === '' ? (null as unknown as string) : a.sz, quantity: a.qty }];
      return 'new-1';
    };
    let back: () => void = () => {};
    const Probe = () => { back = useNav().back; return null; };
    render(<><Probe /><Equipment /></>);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.change(await screen.findByLabelText('Вещь'), { target: { value: 'Дождевик' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в заказ' }));
    expect(await screen.findByLabelText('Размер: Дождевик')).toBeInTheDocument();
    act(() => back());
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    expect(await screen.findByLabelText('Размер: Дождевик')).toBeInTheDocument();
  });

  const bundleSeed = () => {
    seed();
    fake.db.equipment_catalog = [{ kit: 'Игровая форма', price: 200, valid_from: '2026-01-01' }, { kit: 'Дождевик', price: 110, valid_from: '2026-01-01' }];
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [];
    fake.db.equipment_orders = [{ id: 'k1', player_id: 'p7', ordered_on: '2026-10-01', total: 545, paid: 300, installment: false, number: '7', inscription: null, location: null, status: 'accepted', equipment_order_status_history: [], players: { full_name: 'Котов Родион' },
      equipment_order_lines: [{ id: 'k1-a', kit: 'Игровая форма', size: '152', quantity: 1, unit_price: 200 }], equipment_issues: [] }];
  };

  it('после добавления вещи клиент не предлагает пересчет и не пишет сумму: скидку считает база (0208)', async () => {
    bundleSeed();
    fake.rpc.eq_add_line = () => 'k1-d';
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Котов Родион'));
    fireEvent.change(await screen.findByLabelText('Вещь'), { target: { value: 'Дождевик' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_add_line')).toHaveLength(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.rpcCalls('eq_edit_order')).toHaveLength(0);
    expect(fake.rpcCalls('eq_bundle_preview')).toHaveLength(0);
  });

  it('кнопка «Пересчитать по скидке на комплект»: предпросмотр сервера, подтверждение, eq_bundle_recalc', async () => {
    bundleSeed();
    fake.rpc.eq_bundle_preview = () => ({ fingerprint: 'fp-1', state: 'active', changed: true, overpaid: 0, orders: [{ order_id: 'k1', total_before: 545, total_after: 525, paid: 300 }] });
    fake.rpc.eq_bundle_recalc = () => ({ state: 'active', changed: true });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Котов Родион'));
    fireEvent.click(await screen.findByRole('button', { name: 'Пересчитать по скидке на комплект' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('545 ₾ → 525 ₾')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_bundle_recalc')).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Применить' }));
    await waitFor(() => expect(fake.rpcCalls('eq_bundle_recalc')).toEqual([{ p: 'p7', mode: 'manual', expect: 'fp-1' }]));
    expect(fake.rpcCalls('eq_edit_order')).toHaveLength(0);
  });

  it('«Пересчитать»: если данные изменились после предпросмотра, сервер отказывает и сообщение просит подтвердить заново', async () => {
    bundleSeed();
    fake.rpc.eq_bundle_preview = () => ({ fingerprint: 'fp-old', state: 'active', changed: true, overpaid: 0, orders: [{ order_id: 'k1', total_before: 545, total_after: 525, paid: 300 }] });
    fake.rpc.eq_bundle_recalc = () => ({ error: { message: 'preview changed' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Котов Родион'));
    fireEvent.click(await screen.findByRole('button', { name: 'Пересчитать по скидке на комплект' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Применить' }));
    expect(await screen.findByText(/Ничего не применено: нажмите кнопку еще раз/)).toBeInTheDocument();
  });

  it('«Пересчитать»: если суммы уже верные, подтверждения нет', async () => {
    bundleSeed();
    fake.rpc.eq_bundle_preview = () => ({ state: 'none', changed: false, overpaid: 0, orders: [] });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Котов Родион'));
    fireEvent.click(await screen.findByRole('button', { name: 'Пересчитать по скидке на комплект' }));
    expect(await screen.findByText('Суммы заказов игрока уже верные.')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_bundle_recalc')).toHaveLength(0);
  });

  it('дата заказа сохраняется (eq_set_order_date)', async () => {
    seed();
    fake.rpc.eq_set_order_date = () => null;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.change(await screen.findByLabelText('Дата заказа'), { target: { value: '2026-09-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить дату' }));
    await waitFor(() => expect(fake.rpcCalls('eq_set_order_date')).toEqual([{ o: 'o2', d: '2026-09-01' }]));
  });

  it('заказ с оплатой: ошибка удаления объясняет, что делать', async () => {
    seed();
    fake.rpc.eq_delete_order = () => ({ error: { message: 'order has payments' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить заказ' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByText(/удалить его нельзя, его можно отменить/)).toBeInTheDocument();
  });

  it('заказ с историей правок не удаляется: понятная ошибка', async () => {
    seed();
    fake.rpc.eq_delete_order = () => ({ error: { message: 'order has events' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить заказ' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByText(/правки\): удалить его нельзя, его можно отменить/)).toBeInTheDocument();
  });
});

describe('Экипировка: фильтры как в старом приложении', () => {
  it('фильтры по группе, товару и выдаче сужают список, сводка считает по видимому', async () => {
    fake.db.equipment_orders = [
      { id: 'o1', ordered_on: '2026-09-10', total: 160, paid: 60, installment: false, number: null, inscription: null, location: 'Красный парк', players: { full_name: 'Иванов Петр', groups: { name: 'U9-A' } }, equipment_order_lines: [{ kit: 'Форма', size: 'M', quantity: 1 }], equipment_issues: [] },
      { id: 'o2', ordered_on: '2026-09-11', total: 100, paid: 100, installment: false, number: null, inscription: null, location: 'Исани', players: { full_name: 'Сидоров Ян', groups: { name: 'U11' } }, equipment_order_lines: [{ kit: 'Куртка', size: 'L', quantity: 1 }], equipment_issues: [{ kit: 'Куртка', issued_on: '2026-09-12', issued_by: null }] },
    ];
    render(<Equipment />);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'U11' } });
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Выдача'), { target: { value: 'no' } });
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByText('100 ₾')).toBeInTheDocument(); // долг по видимому заказу: 160 − 60
  });
});

describe('Экипировка: «Выдача» считается по вещи (условия docs/acceptance/eq-issue-filter-per-kit-2026-11-11.md)', () => {
  it('условия 1-2: Товар «Форма» + «Не выдано» не включает того, кому форму выдали, а куртку нет', async () => {
    seed(); // o1: все выдано; o2: ничего; o3: выдана форма, куртка нет
    render(<Equipment />);
    expect(await screen.findByText('Петров Иван')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Товар'), { target: { value: 'Форма' } });
    fireEvent.change(screen.getByLabelText('Выдача'), { target: { value: 'no' } });
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.queryByText('Петров Иван')).toBeNull();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    fireEvent.change(screen.getByLabelText('Выдача'), { target: { value: 'yes' } });
    expect(screen.getByText('Петров Иван')).toBeInTheDocument();
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
  });
  it('условие 3: вкладка «Не выданы» вместе с «Товар» тоже смотрит на вещь', async () => {
    seed();
    render(<Equipment />);
    expect(await screen.findByText('Петров Иван')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Товар'), { target: { value: 'Форма' } });
    fireEvent.click(screen.getByRole('button', { name: /Не выданы/ }));
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.queryByText('Петров Иван')).toBeNull();
  });
  it('условие 4: без «Товар» заказ целиком (частично выданный остается в «Не выдано»)', async () => {
    seed();
    render(<Equipment />);
    expect(await screen.findByText('Петров Иван')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Выдача'), { target: { value: 'no' } });
    expect(screen.getByText('Петров Иван')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
  });
});

describe('Новый заказ: локация', () => {
  it('локация подставляется из группы выбранного игрока и остается редактируемой', async () => {
    fake.db.equipment_orders = [];
    fake.db.equipment_catalog = [{ kit: 'Носки', price: 15, valid_from: '2026-08-01' }];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', groups: { location: 'Красный парк' } }];
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(await screen.findByLabelText(/Найти игрока/), { target: { value: 'Иван' } });
    fireEvent.click(await screen.findByText('Иванов Петр'));
    expect(await screen.findByLabelText('Локация')).toHaveValue('Красный парк');
  });
});

describe('Новый заказ: номер из профиля (docs/EQUIPMENT_NUMBER_PROFILE_ACCEPTANCE.md, П2)', () => {
  const season = () => seasonStart(today());
  const startOrder = async (player: Record<string, unknown>, failProfile = false) => {
    fake.db.equipment_orders = [{ id: 'o-old', player_id: 'p1', ordered_on: '2026-01-10', number: '5', status: 'accepted', equipment_order_lines: [], equipment_issues: [] }];
    fake.db.equipment_catalog = [{ kit: 'Носки', price: 15, valid_from: '2026-08-01' }];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', groups: { location: 'Красный парк', name: 'U10-A' }, ...player }];
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(await screen.findByLabelText(/Найти игрока/), { target: { value: 'Иван' } });
    const row = await screen.findByText('Иванов Петр');
    if (failProfile) fake.errorsNext.players = 'permission denied for table player_profiles';
    fireEvent.click(row);
  };

  it('П2.1: действующий игровой номер профиля подставляется в пустое поле и важнее номера из прежнего заказа', async () => {
    await startOrder({ player_profiles: { jersey_number: 23, jersey_team: playerTeam('U10-A'), jersey_season_start: season() } });
    await waitFor(() => expect(screen.getAllByLabelText('Номер').at(-1)).toHaveValue('23'));
  });

  it('П2.1: номер профиля прошлого сезона не подставляется, берется номер из прежнего заказа', async () => {
    await startOrder({ player_profiles: [{ jersey_number: 23, jersey_team: playerTeam('U10-A'), jersey_season_start: '2001-09-01' }] });
    await waitFor(() => expect(screen.getAllByLabelText('Номер').at(-1)).toHaveValue('5'));
  });

  it('П2.2: номер, введенный вручную до ответа профиля, не затирается', async () => {
    fake.db.equipment_orders = [];
    fake.db.equipment_catalog = [{ kit: 'Носки', price: 15, valid_from: '2026-08-01' }];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', groups: { location: 'Красный парк', name: 'U10-A' }, player_profiles: { jersey_number: 23, jersey_team: playerTeam('U10-A'), jersey_season_start: season() } }];
    render(<Equipment />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }));
    fireEvent.change(await screen.findByLabelText(/Найти игрока/), { target: { value: 'Иван' } });
    const row = await screen.findByText('Иванов Петр');
    const held = fake.hold('players');
    fireEvent.click(row);
    const field = (await screen.findAllByLabelText('Номер')).at(-1) as HTMLInputElement;
    fireEvent.change(field, { target: { value: '9' } });
    held.release();
    await new Promise(r => setTimeout(r, 50));
    expect((screen.getAllByLabelText('Номер').at(-1) as HTMLInputElement).value).toBe('9');
  });

  it('П2.3: ошибка чтения профиля не мешает заказу: номер берется из прежнего заказа', async () => {
    await startOrder({}, true);
    await waitFor(() => expect(screen.getAllByLabelText('Номер').at(-1)).toHaveValue('5'));
    expect(screen.queryByText(/permission denied/)).toBeNull();
  });
});

describe('Экипировка: выгрузка в CSV (docs/acceptance/eq-export-csv-2026-11-09.md)', () => {
  const ord = (id: string, name: string, date: string, lines: { kit: string; size: string | null }[], extra: Record<string, unknown> = {}) => ({
    id, ordered_on: date, total: 100, paid: 100, installment: false, number: '7', inscription: null, location: 'Исани', status: 'accepted',
    players: { full_name: name, groups: { name: 'U9-A' } },
    equipment_order_lines: lines.map((l, n) => ({ id: `${id}-${n}`, kit: l.kit, size: l.size, quantity: 1 })), equipment_issues: [], ...extra,
  });
  const seedExport = () => {
    fake.db.equipment_orders = [
      ord('o1', 'Иванов Петр', '2026-09-10', [{ kit: 'Дождевик', size: '140' }, { kit: 'Форма', size: 'M' }]),
      ord('o2', 'Сидоров Ян', '2026-09-11', [{ kit: 'Форма', size: 'L' }]),
    ];
  };
  const writeText = vi.fn(() => Promise.resolve());
  afterEach(() => {
    vi.restoreAllMocks(); writeText.mockClear();
    delete (window as unknown as { Telegram?: unknown }).Telegram;
    delete (navigator as unknown as { share?: unknown }).share; delete (navigator as unknown as { canShare?: unknown }).canShare;
  });
  const mockClipboard = () => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const copied = () => (writeText.mock.calls[0] as unknown as [string])[0];

  it('условия 1, 3, 4, 13: «Скопировать» отдает строки только выбранного товара в колонках эталонного запроса', async () => {
    seedExport(); mockClipboard();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Товар'), { target: { value: 'Дождевик' } });
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(copied().startsWith('﻿')).toBe(false); // в буфер без BOM
    expect(copied().split('\r\n')).toEqual([
      'дата заказа;номер;игрок;группа;локация;вещь;размер;количество;id заказа',
      '2026-09-10;7;Иванов Петр;U9-A;Исани;Дождевик;140;1;o1',
    ]);
    expect(await screen.findByText('Список скопирован.')).toBeInTheDocument();
  });

  // условие 2 (все заказы клуба, а не 500 с экрана, 1100+ строк): useEquipmentExport.test.tsx (#1283), без отрисовки сотен карточек в jsdom.

  it('#471 Ф9: отмененный заказ в выгрузку не попадает', async () => {
    seedExport(); mockClipboard();
    (fake.db.equipment_orders as ReturnType<typeof ord>[]).push(ord('o3', 'Отменов Лев', '2026-09-12', [{ kit: 'Форма', size: 'S' }], { status: 'cancelled' }));
    render(<Equipment />);
    await screen.findByText('Отменов Лев');
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(copied()).not.toContain('Отменов Лев');
    expect(copied().split('\r\n')).toHaveLength(4); // заголовок + 3 вещи двух действующих заказов
  });

  it('условие 2: выгрузка следует за поиском экрана', async () => {
    seedExport(); mockClipboard();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Сидоров' } });
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(copied()).toContain('Сидоров Ян');
    expect(copied()).not.toContain('Иванов Петр');
  });

  it('условие 9: нет строк, файл и буфер не создаются, видно сообщение', async () => {
    seedExport(); mockClipboard();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Никто' } });
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    expect(await screen.findByText('Нет заказов по выбранным фильтрам.')).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('условия 7, 11, 12: «Скачать CSV» создает файл equipment-<дата>.csv с BOM и не вызывает RPC', async () => {
    seedExport();
    const create = vi.fn(() => 'blob:x');
    Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    let name = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Скачать CSV' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(name).toBe(`equipment-${today()}.csv`);
    const blob = (create.mock.calls[0] as unknown as [Blob])[0];
    expect(blob.type).toContain('text/csv');
    // FileReader.readAsText отбрасывает BOM при декодировании, поэтому смотрим сырые байты
    const bytes = await new Promise<Uint8Array>(res => { const fr = new FileReader(); fr.onload = () => res(new Uint8Array(fr.result as ArrayBuffer)); fr.readAsArrayBuffer(blob); });
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3, 40))).toMatch(/^дата заказа;/);
    expect(fake.calls.filter(c => c.name !== 'eq_sewing_summary')).toEqual([]); // ни RPC, ни записей (кроме фонового числа на кнопке «К пошиву», 0241: только чтение)
  });

  it('условие 10: ошибка загрузки заказов видна рядом с кнопками', async () => {
    seedExport(); mockClipboard();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fake.errors.equipment_orders = 'boom';
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/boom|Не удалось/);
    expect(writeText).not.toHaveBeenCalled();
  });

  describe('внутри Telegram Mini App (условия 14-16)', () => {
    const inTelegram = () => { (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initData: 'query_id=1', ready() {}, expand() {}, themeParams: {} } }; };
    const spyLinks = () => {
      const create = vi.fn(() => 'blob:x');
      Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true });
      Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
      return { create, click: vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {}) };
    };
    const setShare = (share: (d: ShareData) => Promise<void>, can = true) => {
      Object.defineProperty(navigator, 'share', { value: share, configurable: true });
      Object.defineProperty(navigator, 'canShare', { value: () => can, configurable: true });
    };

    it('условие 14: файл уходит в меню «Поделиться», ссылка на файл не открывается', async () => {
      seedExport(); inTelegram();
      const { create, click } = spyLinks();
      const share = vi.fn(() => Promise.resolve());
      setShare(share);
      render(<Equipment />);
      await screen.findByText('Иванов Петр');
      fireEvent.click(screen.getByRole('button', { name: 'Скачать CSV' }));
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
      const file = ((share.mock.calls[0] as unknown as [ShareData])[0].files ?? [])[0];
      expect(file.name).toBe(`equipment-${today()}.csv`);
      expect(create).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
    });

    it('условие 15: телефон не умеет делиться файлами, окно не уводим, объясняем про «Скопировать»', async () => {
      seedExport(); inTelegram();
      const { create, click } = spyLinks();
      render(<Equipment />);
      await screen.findByText('Иванов Петр');
      fireEvent.click(screen.getByRole('button', { name: 'Скачать CSV' }));
      expect(await screen.findByText(/в Telegram файл скачать нельзя/i)).toBeInTheDocument();
      expect(screen.getByText('Экипировка')).toBeInTheDocument();
      expect(create).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
    });

    it('условие 16: отмена меню без ошибки, другая ошибка с советом', async () => {
      seedExport(); inTelegram(); spyLinks();
      const share = vi.fn(() => Promise.reject(Object.assign(new Error('cancel'), { name: 'AbortError' })));
      setShare(share);
      render(<Equipment />);
      await screen.findByText('Иванов Петр');
      fireEvent.click(screen.getByRole('button', { name: 'Скачать CSV' }));
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Скачать CSV' })).toBeEnabled());
      expect(screen.queryByRole('status')).toBeNull();
      share.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })));
      fireEvent.click(screen.getByRole('button', { name: 'Скачать CSV' }));
      expect(await screen.findByText(/нажмите «Скачать CSV» еще раз/)).toBeInTheDocument();
    });
  });
});

// #471 PR-1 (0185): docs/acceptance/eq-471-pr1-foundation-2026-11-12.md, Ф5, Ф6, Ф9
describe('Экипировка: отмена и восстановление заказа', () => {
  const seedCancelled = () => {
    seed();
    const o = fake.db.equipment_orders as (ReturnType<typeof order> & Record<string, unknown>)[];
    o.push({ ...order('o9', 'Отменов Лев', 300, 100), status: 'cancelled', cancel_reason: 'семья переехала', cancelled_at: '2026-11-12T10:00:00+04:00' });
  };

  it('Ф9: отмененный заказ виден только во «Все», с подписью; в «Не оплачены» и сводку долга не входит', async () => {
    seedCancelled();
    render(<Equipment />);
    expect(await screen.findByText('Отменов Лев')).toBeInTheDocument();
    expect(screen.getByText('Отменен, оплачено 100 ₾')).toBeInTheDocument();
    expect(screen.getByText(/Отменен · выдано/)).toBeInTheDocument();
    expect(screen.getByText('480 ₾').closest('.ks-tile')).toHaveTextContent('заказано'); // 160 × 3, отмененные 300 не входят
    expect(screen.getByText('100 ₾').closest('.ks-tile')).toHaveTextContent('долг');
    fireEvent.click(screen.getByRole('button', { name: 'Не оплачены' }));
    expect(screen.queryByText('Отменов Лев')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Не выданы' }));
    expect(screen.queryByText('Отменов Лев')).not.toBeInTheDocument();
  });

  it('Ф5: отмена с причиной вызывает eq_cancel_order; без причины кнопка недоступна', async () => {
    seed();
    fake.rpc.eq_cancel_order = () => null;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    const btn = await screen.findByRole('button', { name: 'Отменить заказ' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: ' передумали ' } });
    fireEvent.click(btn);
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Оплата останется на заказе');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Отменить заказ' }));
    await waitFor(() => expect(fake.rpcCalls('eq_cancel_order')).toEqual([{ o: 'o2', reason: 'передумали' }]));
  });

  it('Ф6: отмененный заказ: причина, нет правок и оплаты, есть «Восстановить заказ» (eq_restore_order)', async () => {
    seedCancelled();
    fake.rpc.eq_restore_order = () => null;
    fake.rpc.eq_restore_preview = () => ({ fingerprint: 'fp-r', state: 'active', changed: true, overpaid: 30, orders: [{ order_id: 'o9', total_before: 160, total_after: 130, paid: 160 }] });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Отменов Лев'));
    expect(await screen.findByText('Причина: семья переехала')).toBeInTheDocument();
    expect(screen.getByText(/Оплачено 100 ₾: к возврату, решает администратор/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Записать платеж' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отметить выдачу' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Удалить заказ' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Перевести/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Восстановить заказ' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('160 ₾ → 130 ₾')).toBeInTheDocument();
    expect(within(dlg).getByText(/Переплата 30 ₾/)).toBeInTheDocument();
    expect(fake.rpcCalls('eq_restore_order')).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Восстановить' }));
    await waitFor(() => expect(fake.rpcCalls('eq_restore_order')).toEqual([{ o: 'o9', note: null, expect: 'fp-r' }]));
  });

  it('Ф7: понятная ошибка, если заказ родителя пытаются удалить', async () => {
    seed();
    fake.rpc.eq_delete_order = () => ({ error: { message: 'parent order' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить заказ' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByText(/удалить его нельзя, можно только отменить/)).toBeInTheDocument();
  });

  const seedPays = () => {
    seed();
    fake.db.service_payments = [
      { id: 'sp1', kind: 'equipment', ref_id: 'o2', amount: 60, paid_on: '2026-09-11', method: 'Наличные', op: 'payment', cancels: null, note: null },
      { id: 'sp2', kind: 'equipment', ref_id: 'o2', amount: 20, paid_on: '2026-09-12', method: 'Перевод', op: 'payment', cancels: null, note: null },
      { id: 'sp3', kind: 'equipment', ref_id: 'o2', amount: -20, paid_on: '2026-09-13', method: 'Перевод', op: 'reversal', cancels: 'sp2', note: 'ошибка' },
    ];
  };

  it('Ж11: журнал оплат показывает платежи, «Отмена оплаты» и «Оплата отменена»; «Отменить оплату» только у живой оплаты', async () => {
    seedPays();
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    expect(await screen.findByText('Журнал оплат')).toBeInTheDocument();
    expect(screen.getByText(/Оплата отменена/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Отменить оплату' })).toHaveLength(1);
  });

  it('правка 6: входящий остаток — одна строка «Внесено до начала учета», без даты 01.01.2000 и без дубля', async () => {
    seed();
    fake.db.service_payments = [
      { id: 'sp9', kind: 'equipment', ref_id: 'o2', amount: 100, paid_on: '2000-01-01', method: null, op: 'opening_balance', cancels: null, note: 'Внесено до начала учета в приложении' },
    ];
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    await screen.findByText('Журнал оплат');
    const row = screen.getByText(/Внесено до начала учета/);
    expect(row.textContent).toBe('Внесено до начала учета');
    expect(document.body.textContent).not.toContain('01.01');
    expect(document.body.textContent).not.toContain('в приложении');
  });

  it('Ж11: «Отменить оплату» требует причину и вызывает eq_reverse_payment с ключом', async () => {
    seedPays();
    fake.rpc.eq_reverse_payment = () => 0;
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    const btn = await screen.findByRole('button', { name: 'Отменить оплату' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Причина \(для отмены оплаты/), { target: { value: ' ошибка кассира ' } });
    fireEvent.click(btn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить' }));
    await waitFor(() => expect(fake.rpcCalls('eq_reverse_payment')).toEqual([{ pid: 'sp1', note: 'ошибка кассира', req: expect.any(String) }]));
  });

  it('Ж11: возврат: eq_refund с суммой, способом и причиной; ошибка понятным текстом', async () => {
    seedPays();
    fake.rpc.eq_refund = () => ({ error: { message: 'refund above paid' } });
    render(<Equipment />);
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    const btn = await screen.findByRole('button', { name: 'Записать возврат' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Способ оплаты/), { target: { value: 'Наличные' } });
    fireEvent.change(screen.getByLabelText(/Причина \(для отмены оплаты/), { target: { value: 'отказ' } });
    fireEvent.change(screen.getByLabelText(/Сумма возврата/), { target: { value: '30' } });
    fireEvent.click(btn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать возврат' }));
    expect(await screen.findByText('Возврат больше оплаченной суммы.')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_refund')).toEqual([{ o: 'o2', amt: 30, d: null, mth: 'Наличные', note: 'отказ', req: expect.any(String) }]);
  });
});

// Условия: docs/acceptance/eq-quick-status-2026-12-04.md (Б1–Б6).
describe('«Экипировка»: быстрая смена статуса из списка', () => {
  const st = (id: string, name: string, status: string, issued: string[] = ['Форма', 'Куртка']) => ({ ...order(id, name, 160, 160, issued), status });
  function seedStatus() {
    fake.db.equipment_orders = [
      st('a1', 'Иванов Петр', 'new'),
      st('a2', 'Сидоров Ян', 'sewing'),
      st('a3', 'Петров Иван', 'ready', ['Форма']), // выдана только часть: «Выдан» ставить нельзя
      st('a4', 'Козлов Лев', 'ready'),
      st('a5', 'Орлов Глеб', 'issued'),
      { ...st('a6', 'Волков Марк', 'accepted'), status: 'cancelled', cancel_reason: 'x', cancelled_at: '2026-10-01' },
    ];
    fake.db.equipment_catalog = [{ kit: 'Форма', price: 100, valid_from: '2026-08-01' }, { kit: 'Куртка', price: 60, valid_from: '2026-08-01' }];
    fake.db.players = [];
    fake.rpc.eq_set_order_status = () => null;
  }
  // блок действий стоит сразу под строкой заказа; у заказов без шага его нет (следующий элемент — другая строка)
  const actionsOf = (name: string) => { const n = screen.getByText(name).closest('button')!.nextElementSibling; return n?.classList.contains('ks-line') ? (n as HTMLElement) : null; };

  it('Б1: фильтр «Статус» оставляет заказы выбранного статуса', async () => {
    seedStatus();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Все' }));
    fireEvent.change(screen.getByLabelText('Статус'), { target: { value: 'ready' } });
    expect(screen.getByText('Козлов Лев')).toBeInTheDocument();
    expect(screen.getByText('Петров Иван')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    expect(screen.queryByText('Орлов Глеб')).not.toBeInTheDocument();
  });

  it('Б2: кнопка «Дальше» вызывает eq_set_order_status на один шаг и обновляет строку', async () => {
    seedStatus();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    const btn = screen.getByRole('button', { name: 'Дальше: Принят в заказ' });
    fireEvent.click(btn);
    await waitFor(() => expect(fake.rpcCalls('eq_set_order_status')).toEqual([{ o: 'a1', st: 'accepted' }]));
    expect(await screen.findByRole('button', { name: 'Дальше: Начался пошив' })).toBeInTheDocument();
  });

  it('Б2: ошибка сервера показывается понятно и статус не меняется', async () => {
    seedStatus();
    fake.rpc.eq_set_order_status = () => ({ error: { message: 'bad transition' } });
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Дальше: Принят в заказ' }));
    expect(await screen.findByText(/Статус можно менять только на один шаг вперед/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Дальше: Принят в заказ' })).toBeInTheDocument();
  });

  it('Б3: кнопки нет у «Выдан», у отмененного; при невыданных вещах «Выдан» не предлагается', async () => {
    seedStatus();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Все' }));
    expect(actionsOf('Орлов Глеб')).toBeNull();
    expect(actionsOf('Волков Марк')).toBeNull();
    expect(within(actionsOf('Петров Иван')!).queryByRole('button')).not.toBeInTheDocument();
    expect(within(actionsOf('Петров Иван')!).getByText(/Сначала отметьте выдачу всех вещей/)).toBeInTheDocument();
    expect(within(actionsOf('Козлов Лев')!).getByRole('button', { name: 'Дальше: Выдан' })).toBeInTheDocument();
  });

  it('Б4–Б5: массовая смена: подтверждение со сводкой, по заказу на свой шаг, частичная ошибка остается выбранной', async () => {
    seedStatus();
    fake.rpc.eq_set_order_status = (a: { o: string }) => (a.o === 'a2' ? { error: { message: 'bad transition' } } : null);
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByLabelText('Выбрать: Иванов Петр'));
    fireEvent.click(screen.getByLabelText('Выбрать: Сидоров Ян'));
    expect(screen.queryByLabelText('Выбрать: Петров Иван')).not.toBeInTheDocument(); // шаг невозможен
    expect(screen.getByText('Выбрано: 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Перевести на шаг вперед' }));
    const dlg = await screen.findByRole('dialog');
    expect(fake.rpcCalls('eq_set_order_status')).toEqual([]); // без подтверждения ничего не записано
    expect(within(dlg).getByText(/Новый → Принят в заказ/)).toBeInTheDocument();
    expect(within(dlg).getByText(/Начался пошив → Готов к выдаче/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Перевести' }));
    await waitFor(() => expect(fake.rpcCalls('eq_set_order_status')).toEqual([{ o: 'a1', st: 'accepted' }, { o: 'a2', st: 'ready' }]));
    expect(await screen.findByText(/Переведено: 1 из 2/)).toBeInTheDocument();
    expect(screen.getByText(/Не удалось: 1/)).toBeInTheDocument();
    expect(screen.getByText('Выбрано: 1')).toBeInTheDocument(); // неуспешный остался выбранным
  });

  it('Б6: выбор сбрасывается при смене фильтра', async () => {
    seedStatus();
    render(<Equipment />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByLabelText('Выбрать: Иванов Петр'));
    expect(screen.getByText('Выбрано: 1')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Статус'), { target: { value: 'sewing' } });
    expect(screen.queryByText(/^Выбрано:/)).not.toBeInTheDocument();
  });
});
