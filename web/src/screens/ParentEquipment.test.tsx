import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentEquipment, { orderTimeline, parentEquipmentAuthEvent, type ParentOrder } from './ParentEquipment';
import Profile from './Profile';
import { seedClubProfile } from '../lib/clubProfile';

const order = (o: Partial<ParentOrder> = {}): ParentOrder => ({
  id: 'o1', player_id: 'p1', player_name: 'Аня', status: 'new', source: 'parent', ordered_on: '2026-12-04', created_at: '2026-12-04T08:00:00Z',
  total: 260, paid: 0, due: 260, bundle_adjustment: 0, inscription: 'Аня', number: '9', location: 'Исани', cancel_reason: null, can_edit: false,
  lines: [{ kit: 'Игровая форма', size: 'M', quantity: 1, unit_price: 150 }, { kit: 'Дождевик', size: 'L', quantity: 1, unit_price: 110 }],
  statuses: [{ status: 'new', at: '2026-12-04T08:00:00Z' }], events: [], payments: [], ...o,
});
const answer = (orders: ParentOrder[], enabled = true) => { fake.rpc.eq_parent_orders = () => ({ enabled, orders }); };

describe('Экран родителя «Экипировка» (#652, этап 7, Р11–Р12)', () => {
  it('вызывает безопасную функцию без параметров ребенка и показывает состав, суммы, надпись и площадку', async () => {
    answer([order()]);
    render(<ParentEquipment onBack={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Заказ от 04.12.2026' });
    expect(fake.rpcCalls('eq_parent_orders')).toEqual([{ p: null }]);
    expect(within(card).getByText('Новый')).toBeInTheDocument();
    expect(card).toHaveTextContent('Игровая форма, размер M — 150 ₾');
    expect(card).toHaveTextContent('Дождевик, размер L — 110 ₾');
    expect(card).toHaveTextContent('Надпись: Аня · Номер: 9');
    expect(card).toHaveTextContent('Площадка: Isani');
    expect(card).toHaveTextContent('Итого: 260 ₾');
    expect(card).toHaveTextContent('Остаток: 260 ₾');
    expect(card.textContent).not.toMatch(/NaN|undefined|null/);
  });

  it('history uses bundled photos for known products only, translates names, and keeps the line when an image fails', async () => {
    localStorage.setItem('ks.lang', 'en');
    answer([order({ lines: [
      { kit: 'Игровая форма', size: 'M', quantity: 2, unit_price: 55 },
      { kit: 'Custom kit', size: 'L', quantity: 1, unit_price: 10 },
    ] })]);
    render(<ParentEquipment onBack={() => {}} />);
    const card = await screen.findByRole('region');
    const [known, custom] = within(card).getAllByRole('listitem');
    const photo = known.querySelector('img')!;
    expect(photo).toHaveAttribute('src', '/img/kit-game.jpg');
    expect(photo).toHaveAttribute('alt', '');
    expect(known).toHaveTextContent('Match kit');
    expect(known).toHaveTextContent('110');
    expect(custom.querySelector('img')).toBeNull();
    fireEvent.error(photo);
    expect(known.querySelector('img')).toBeNull();
    expect(known).toHaveTextContent('Match kit');
    expect(within(card).queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('history does not show a Kickstart product photo without a confirmed club passport', async () => {
    seedClubProfile(null);
    answer([order()]);
    render(<ParentEquipment onBack={() => {}} />);
    const card = await screen.findByRole('region');
    expect(card.querySelector('img')).toBeNull();
    expect(card).toHaveTextContent('Игровая форма');
  });

  it('несколько детей: заказы сгруппированы по ребенку; чужих данных экран не запрашивает', async () => {
    answer([order(), order({ id: 'o2', player_id: 'p2', player_name: 'Боря', status: 'accepted' })]);
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText('Аня')).toHaveClass('ks-label');
    expect(screen.getByText('Боря')).toHaveClass('ks-label');
    expect(screen.getAllByRole('region')).toHaveLength(2);
    expect(fake.rpcCalls('eq_parent_orders')).toHaveLength(1);
  });

  it('заказ без даты (импорт, ordered_on = null): экран не падает, заголовок «Заказ», в истории нет даты 01.01.2000', async () => {
    answer([order({
      ordered_on: null as unknown as string, created_at: '2000-01-01T00:00:00Z', status: 'issued',
      statuses: [{ status: 'new', at: '2000-01-01T00:00:00Z' }, { status: 'issued', at: '2026-11-05T08:00:00Z' }],
      payments: [{ op: 'payment', amount: 300, paid_on: '2026-11-22' }],
    })]);
    render(<ParentEquipment onBack={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Заказ' });
    expect(card.textContent).not.toMatch(/без даты|NaN|undefined|null/);
    fireEvent.click(within(card).getByRole('button', { name: 'История заказа' }));
    const lines = within(within(card).getByRole('list', { name: 'История заказа' })).getAllByRole('listitem').map(li => li.textContent!.replace(/\u00a0/g, ' '));
    expect(lines).toEqual(['Заказ создан', '05.11.2026: Выдан', '22.11.2026: Оплата 300 ₾']);
  });

  it('пустой список: «Заказов пока нет»', async () => {
    answer([]);
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText('Заказов пока нет')).toBeInTheDocument();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('отмененный заказ с оплатой: «Отменен», причина, оплата и возврат в истории, остатка нет', async () => {
    answer([order({
      status: 'cancelled', cancel_reason: 'Передумали', paid: 20, due: 240, can_edit: false,
      statuses: [{ status: 'new', at: '2026-12-04T08:00:00Z' }, { status: 'cancelled', at: '2026-12-05T08:00:00Z' }],
      events: [{ event: 'cancel', at: '2026-12-05T08:00:00Z', by: 'club', reason: 'Передумали' }],
      payments: [{ op: 'payment', amount: 50, paid_on: '2026-12-04' }, { op: 'refund', amount: -30, paid_on: '2026-12-05' }],
    })]);
    render(<ParentEquipment onBack={() => {}} />);
    const card = await screen.findByRole('region');
    expect(within(card).getByText('Отменен')).toBeInTheDocument();
    expect(card).toHaveTextContent('Причина отмены: Передумали');
    expect(card).toHaveTextContent('Оплачено: 20 ₾');
    expect(card.textContent).not.toMatch(/Остаток/);
    fireEvent.click(within(card).getByRole('button', { name: 'История заказа' }));
    const hist = await within(card).findByRole('list', { name: 'История заказа' });
    const lines = within(hist).getAllByRole('listitem').map(li => li.textContent!.replace(/\u00a0/g, ' '));
    expect(lines).toEqual([
      '04.12.2026: Заказ создан', '04.12.2026: Оплата 50 ₾', '05.12.2026: Заказ отменен клубом: Передумали', '05.12.2026: Возврат 30 ₾',
    ]);
    expect(within(card).queryByRole('button', { name: 'Изменить' })).toBeNull();
  });

  it('кнопки «Изменить» и «Отменить заказ» только при can_edit и включенном приеме', async () => {
    answer([order({ can_edit: true }), order({ id: 'o2', can_edit: false, status: 'accepted' })]);
    render(<ParentEquipment onBack={() => {}} />);
    await screen.findAllByRole('region');
    expect(screen.getAllByRole('button', { name: 'Изменить' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Отменить заказ' })).toHaveLength(1);
  });

  it('прием выключен: кнопок нет, история остается видимой', async () => {
    answer([order({ can_edit: true })], false);
    render(<ParentEquipment onBack={() => {}} />);
    await screen.findByRole('region');
    expect(screen.queryByRole('button', { name: 'Изменить' })).toBeNull();
    expect(screen.getByRole('button', { name: 'История заказа' })).toBeInTheDocument();
  });

  it('ошибка загрузки: понятный текст и «Повторить», повтор грузит заново', async () => {
    fake.rpc.eq_parent_orders = () => ({ error: { message: 'network down' } });
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText('Не удалось загрузить экипировку')).toBeInTheDocument();
    answer([order()]);
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('region')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_parent_orders')).toHaveLength(2);
  });

  it('повторное открытие: данные в первом кадре из памяти, затем тихое обновление', async () => {
    answer([order()]);
    const first = render(<ParentEquipment onBack={() => {}} />);
    await screen.findByRole('region');
    first.unmount();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    fake.rpc.eq_parent_orders = async () => { await gate; return { enabled: true, orders: [order({ id: 'o9', ordered_on: '2026-12-06' })] }; };
    render(<ParentEquipment onBack={() => {}} />);
    expect(screen.getByRole('region', { name: 'Заказ от 04.12.2026' })).toBeInTheDocument();
    release();
    expect(await screen.findByRole('region', { name: 'Заказ от 06.12.2026' })).toBeInTheDocument();
  });

  it('смена аккаунта: после выхода родителя A родитель B до ответа сервера не видит заказы A ни в одном кадре (приватность)', async () => {
    answer([order({ player_name: 'Ребенок родителя А' })]);
    parentEquipmentAuthEvent('SIGNED_IN', { user: { id: 'A' } });
    const a = render(<ParentEquipment onBack={() => {}} />);
    await screen.findByText('Ребенок родителя А');
    a.unmount();
    parentEquipmentAuthEvent('SIGNED_OUT', null);
    parentEquipmentAuthEvent('SIGNED_IN', { user: { id: 'B' } });
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    fake.rpc.eq_parent_orders = async () => { await gate; return { enabled: true, orders: [order({ id: 'ob', player_name: 'Ребенок родителя Б' })] }; };
    render(<ParentEquipment onBack={() => {}} />);
    expect(screen.queryByText('Ребенок родителя А')).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    release();
    expect(await screen.findByText('Ребенок родителя Б')).toBeInTheDocument();
    expect(screen.queryByText('Ребенок родителя А')).toBeNull();
  });

  it('смена пользователя без выхода (другой id в событии) тоже сбрасывает запомненное; поздний ответ прежнего пользователя не попадает в кэш', async () => {
    parentEquipmentAuthEvent('SIGNED_IN', { user: { id: 'A' } });
    let releaseA!: () => void;
    const gateA = new Promise<void>(r => { releaseA = r; });
    fake.rpc.eq_parent_orders = async () => { await gateA; return { enabled: true, orders: [order({ player_name: 'Ребенок родителя А' })] }; };
    const a = render(<ParentEquipment onBack={() => {}} />);
    parentEquipmentAuthEvent('TOKEN_REFRESHED', { user: { id: 'B' } }); // другой пользователь, пока ответ A в пути
    releaseA();
    await new Promise(r => setTimeout(r, 20));
    a.unmount();
    answer([]);
    render(<ParentEquipment onBack={() => {}} />);
    expect(screen.queryByText('Ребенок родителя А')).toBeNull();
    expect(await screen.findByText('Заказов пока нет')).toBeInTheDocument();
  });

  it('история без имен сотрудников: события родителя и клуба, правка и восстановление', () => {
    const o = order({
      statuses: [{ status: 'new', at: '2026-12-04T08:00:00Z' }, { status: 'accepted', at: '2026-12-04T09:00:00Z' }],
      events: [{ event: 'edit', at: '2026-12-04T08:30:00Z', by: 'parent', reason: null }, { event: 'edit', at: '2026-12-04T08:40:00Z', by: 'club', reason: null }, { event: 'restore', at: '2026-12-04T10:00:00Z', by: 'club', reason: null }],
    });
    expect(orderTimeline(o).map(i => i.text)).toEqual(['Заказ создан', 'Заказ изменен родителем', 'Заказ изменен клубом', 'Принят в заказ', 'Заказ восстановлен']);
  });

  it('в «Профиле» родителя есть строка «Экипировка» (открытие экрана идет стеком навигации)', async () => {
    fake.db.users = [{ id: 'u', notifications_enabled: true }];
    render(<Profile />);
    expect(await screen.findByRole('button', { name: /Экипировка/ })).toBeInTheDocument();
  });
});
