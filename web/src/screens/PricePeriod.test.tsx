// Цена на период (0439): выбор групп и филиала, предпросмотр, сохранение, конфликт, отмена, «Назад» (ЦП-01..ЦП-07).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { backStack } from '../nav/backStack';
import AdminPrices from './AdminPrices';
import { setCurrency } from '../lib/currency';

const month = (n: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + n, 1).toLocaleDateString('en-CA').slice(0, 7); };
const lastDay = (n: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + n + 1, 0).toLocaleDateString('en-CA'); };
const preview = {
  groups: [
    { group_id: 'g1', name: 'Isani U9', players: 16, price: 165, after: 165, same: false, conflict: null },
    { group_id: 'g2', name: 'Isani U12', players: 1, price: 150, after: 150, same: false, conflict: null },
  ],
  update: 13, closed: 1, manual: 2,
  payers: [
    { name: 'Иванов Лев', group: 'Isani U9', month: `${month(1)}-01`, paid: 165, debt_now: 0, debt_after: 0, over: 65 },
    { name: 'Петров Ника', group: 'Isani U9', month: `${month(1)}-01`, paid: 65, debt_now: 100, debt_after: 35, over: 0 },
  ],
};

beforeEach(() => {
  localStorage.clear();
  fake.db.clubs = [{ id: 'c1' }];
  fake.db.groups = [
    { id: 'g1', name: 'Isani U9', location: 'Исани', has_subscription: null },
    { id: 'g2', name: 'Isani U12', location: 'Isani', has_subscription: true },
    { id: 'g3', name: 'U13-A', location: 'Красный парк', has_subscription: null },
    { id: 'g4', name: 'Индивидуальные / вратарские', location: 'Красный парк', has_subscription: null },
    { id: 'g5', name: 'Без абонемента', location: 'Красный парк', has_subscription: false },
  ];
  fake.db.prices = [{ id: 'p0', group_id: null, kind: 'subscription', amount: 165, valid_from: '2025-09-01', valid_to: null }];
  fake.rpc.price_period_preview = () => preview;
  fake.rpc.price_period_set = () => ({ groups: 2, rows: 13 });
  fake.rpc.price_period_cancel = () => ({ groups: 2, rows: 13 });
});

const open = async () => {
  render(<AdminPrices />);
  fireEvent.click(await screen.findByRole('button', { name: 'Цена на период' }));
  await screen.findByRole('checkbox', { name: 'Isani U9' });
};
const fill = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать все: Isani' }));
  fireEvent.change(screen.getByLabelText('Цена, ₾'), { target: { value: '100' } });
  fireEvent.change(screen.getByLabelText('С месяца'), { target: { value: month(1) } });
};
const toPreview = async () => { await open(); fill(); fireEvent.click(screen.getByRole('button', { name: 'Проверить' })); await screen.findByRole('heading', { name: 'Проверьте цену' }); };
const setPeriod = (from: number, to: number) => {
  fake.db.prices = [...(fake.db.prices as object[]),
    { id: 'p1', group_id: 'g1', kind: 'subscription', amount: 100, valid_from: `${month(from)}-01`, valid_to: lastDay(to) },
    { id: 'p2', group_id: 'g2', kind: 'subscription', amount: 100, valid_from: `${month(from)}-01`, valid_to: lastDay(to) }] as typeof fake.db.prices;
};

describe('Цена на период', () => {
  it('ЦП-01: филиал выбирается целиком, групп без абонемента нет, месяц «по» подтягивается за «с»', async () => {
    await open();
    expect(screen.queryByRole('checkbox', { name: 'Индивидуальные / вратарские' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Без абонемента' })).toBeNull();
    fill();
    expect(screen.getByRole('checkbox', { name: 'Isani U9' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Isani U12' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'U13-A' })).not.toBeChecked();
    expect(screen.getByLabelText('По месяц включительно')).toHaveValue(month(1));
  });

  it('ЦП-01: предел суммы берется из валюты клуба', async () => {
    setCurrency('KZT');
    try {
      await open();
      fireEvent.click(screen.getByRole('checkbox', { name: 'U13-A' }));
      fireEvent.change(screen.getByLabelText('Цена, ₸'), { target: { value: '150000' } });
      fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
      await waitFor(() => expect(fake.rpcCalls('price_period_preview')).toHaveLength(1));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally { act(() => setCurrency('GEL')); }
  });

  it('ЦП-01: без групп, без суммы, с прошлым месяцем и с концом раньше начала запрос не уходит', async () => {
    await open();
    const go = () => fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    go();
    expect(screen.getByRole('alert')).toHaveTextContent('Выберите хотя бы одну группу.');
    fireEvent.click(screen.getByRole('checkbox', { name: 'U13-A' }));
    go();
    expect(screen.getByRole('alert')).toHaveTextContent('Цена — число от 0 до 100000.');
    fireEvent.change(screen.getByLabelText('Цена, ₾'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('С месяца'), { target: { value: month(-1) } });
    go();
    expect(screen.getByRole('alert')).toHaveTextContent('прошлые месяцы остаются по своей цене');
    fireEvent.change(screen.getByLabelText('С месяца'), { target: { value: month(2) } });
    fireEvent.change(screen.getByLabelText('По месяц включительно'), { target: { value: month(1) } });
    go();
    expect(screen.getByRole('alert')).toHaveTextContent('Конец периода раньше начала.');
    expect(fake.rpcCalls('price_period_preview')).toHaveLength(0);
  });

  it('ЦП-03: предпросмотр показывает цены, пересчет, оплативших и переплату, ничего не сохраняя', async () => {
    await toPreview();
    const m = `${month(1)}-01`;
    expect(fake.rpcCalls('price_period_preview')).toEqual([{ gids: ['g2', 'g1'], m_from: m, m_to: m, amt: 100 }]);
    expect(document.body).toHaveTextContent('Isani U9: 16 игроков. Сейчас 165 ₾, после периода 165 ₾.');
    expect(document.body).toHaveTextContent('Isani U12: 1 игрок. Сейчас 150 ₾, после периода 150 ₾.');
    expect(document.body).toHaveTextContent('Пересчитается без оплаты: 13 абонементов.');
    expect(document.body).toHaveTextContent('Со скидкой или закрытые, не изменятся: 1.');
    expect(document.body).toHaveTextContent('С ручной суммой, не изменятся: 2.');
    expect(document.body).toHaveTextContent('Внесли больше новой цены: 1.');
    expect(document.body).toHaveTextContent('Иванов Лев · Isani U9. Внесено 165 ₾, сверх цены 65 ₾');
    expect(document.body).toHaveTextContent('Петров Ника · Isani U9. Внесено 65 ₾, долг был 100 ₾, станет 35 ₾');
    expect(fake.rpcCalls('price_period_set')).toHaveLength(0);
  });

  it('ЦП-04: сохранение уходит с теми же данными, итог показывает число групп и абонементов', async () => {
    await toPreview();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить цену' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Цена сохранена. Групп: 2, пересчитано абонементов: 13.');
    expect(fake.rpcCalls('price_period_set')).toEqual(fake.rpcCalls('price_period_preview'));
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
    expect(await screen.findByRole('heading', { name: 'Цены' })).toBeInTheDocument();
  });

  it('ЦП-06: своя цена внутри периода видна в предпросмотре и закрывает сохранение', async () => {
    fake.rpc.price_period_preview = () => ({ ...preview, groups: [{ ...preview.groups[0], conflict: `${month(1)}-01` }] });
    await toPreview();
    expect(document.body).toHaveTextContent('У группы уже есть своя цена');
    expect(screen.getByRole('button', { name: 'Сохранить цену' })).toBeDisabled();
  });

  it('ЦП-06: отказ базы называет группу, сырой текст ошибки не показывается', async () => {
    fake.rpc.price_period_set = () => ({ error: { code: '22023', message: 'price period conflict: Isani U9' } });
    await toPreview();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить цену' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Внутри этого периода уже есть своя цена: Isani U9.');
    expect(alert).not.toHaveTextContent('price period');
  });

  it('ЦП-07: одинаковые цены групп собраны в одну карточку, отмена после подтверждения уходит со всеми id', async () => {
    setPeriod(1, 1);
    await open();
    expect(screen.getByText('Isani U9, Isani U12')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Отменить цену:/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Вернется прежняя цена.');
    expect(fake.rpcCalls('price_period_cancel')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отменить цену' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Цена на период отменена. Пересчитано абонементов: 13.');
    expect(fake.rpcCalls('price_period_cancel')).toEqual([{ ids: ['p1', 'p2'] }]);
  });

  it('ЦП-07: у идущего периода подтверждение говорит о прошлых месяцах, закончившийся не показан', async () => {
    setPeriod(-1, 0);
    fake.db.prices = [...(fake.db.prices as object[]), { id: 'old', group_id: 'g3', kind: 'subscription', amount: 90, valid_from: `${month(-3)}-01`, valid_to: lastDay(-2) }] as typeof fake.db.prices;
    await open();
    const buttons = screen.getAllByRole('button', { name: /^Отменить цену:/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(await screen.findByRole('dialog')).toHaveTextContent('Прошлые месяцы останутся по этой цене');
  });

  it('ЦП-07: в «Ценах» цену на период нельзя удалить простой кнопкой: она не вернула бы суммы абонементов', async () => {
    setPeriod(1, 1);
    render(<AdminPrices />);
    expect(await screen.findAllByText(/Абонемент · Isani/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Удалить будущую цену' })).toBeNull();
  });

  it('системная «Назад»: из предпросмотра в форму с данными, из формы в «Цены», обработчик снят', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await toPreview();
    act(() => { backStack().invoke(); });
    expect(await screen.findByLabelText('Цена, ₾')).toHaveValue('100');
    fireEvent.change(screen.getByLabelText('Цена, ₾'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Снять выбор: Isani' }));
    act(() => { backStack().invoke(); });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Цены' })).toBeInTheDocument());
    expect(screen.queryByLabelText('По месяц включительно')).toBeNull();
  });
});
