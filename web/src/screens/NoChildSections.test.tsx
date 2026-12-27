import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { fake } from '../test/fakeSupabase';
import ParentCamps from './ParentCamps';
import ParentEquipment from './ParentEquipment';

// #1265: «Сборы» и «Экипировка» родителя без привязанного ребенка (docs/acceptance/parent-no-child-camps-equipment-1265-2026-12-27.md)
const CONNECT = 'Подключите профиль ребенка';
const FIND = 'Найти ребенка';
const NO_CAMPS = 'Сборов пока нет';
const NO_ORDERS = 'Заказов пока нет';
const CAMPS_NONE = 'Сборы клуба появятся, когда администратор клуба подтвердит, что это ваш ребенок.';
const EQ_NONE = 'Экипировка ребенка станет доступна, когда администратор клуба подтвердит, что это ваш ребенок.';
const req = (id: string, status: 'pending' | 'approved' | 'rejected') => ({ id, user_id: 'u', status, players: null });
const camp = (id: string, name: string) => ({ id, club_id: 'club1', slug: null, name, location: 'Бакуриани', starts_on: '2027-01-02', ends_on: '2027-01-09', booking_fee: 0, booking_deadline: null, full_payment_deadline: null, active: true });
const child = { player_id: 'p1', full_name: 'Аня', group_id: null, group_name: null, status: 'active' };

beforeEach(() => {
  fake.reset();
  fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
  fake.db.player_guardians = [];
  fake.db.coach_groups = [];
  fake.db.link_requests = [];
  fake.db.camps = [camp('c1', 'Зимний лагерь'), camp('c2', 'Весенний лагерь')];
  fake.db.camp_participants = [];
  fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
});

const bar = async () => within(await screen.findByRole('navigation', { name: 'Разделы' }));
async function openFromProfile(row: RegExp) {
  render(<App />);
  fireEvent.click((await bar()).getByRole('button', { name: 'Профиль' }));
  fireEvent.click(await screen.findByRole('button', { name: row }));
}

describe.each([
  { name: 'Сборы', row: /^Сборы/, text: CAMPS_NONE, old: NO_CAMPS },
  { name: 'Экипировка', row: /^Экипировка/, text: EQ_NONE, old: NO_ORDERS },
])('«$name» из «Профиля» без ребенка', ({ row, text, old }) => {
  it('Б1, Б8: объяснение и «Найти ребенка», которая открывает поиск в разделе «Ребенок»', async () => {
    await openFromProfile(row);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByText(CONNECT)).toBeInTheDocument();
    expect(screen.queryByText(old)).toBeNull();
    expect(screen.getByRole('button', { name: /Назад/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: FIND }));
    expect(await screen.findByLabelText('Фамилия или имя ребенка')).toBeInTheDocument();
    expect((await bar()).getByRole('button', { name: 'Ребенок' })).toHaveAttribute('aria-current', 'page');
    expect(fake.rpcCalls('request_link')).toHaveLength(0); // переход ничего не отправляет
  });

  it('Б8: «Назад» возвращает в «Профиль»', async () => {
    await openFromProfile(row);
    await screen.findByText(text);
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeInTheDocument();
  });

  it('Б2: запрос ждет ответа — «Статус запроса» вместо «Найти ребенка»', async () => {
    fake.db.link_requests = [req('r1', 'pending')];
    await openFromProfile(row);
    expect(await screen.findByText('Запрос отправлен')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: FIND })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Статус запроса' }));
    expect(await screen.findByRole('heading', { name: 'Статус привязки' })).toBeInTheDocument();
  });
});

describe('«Сборы»: остальные состояния', () => {
  it('Б3: запросы не загрузились — нейтральный текст, без «Найти ребенка»', async () => {
    fake.errors.link_requests = 'boom';
    render(<ParentCamps linkCta />);
    expect(await screen.findByText('Сборы клуба появятся после подтверждения связи с ребенком.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Открыть раздел «Ребенок»' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: FIND })).toBeNull();
  });

  it('Б4: ребенок есть, сборов нет — прежний текст, запросы не читаются', async () => {
    fake.rpc.my_children = () => [child];
    fake.db.players = [{ id: 'p1', club_id: 'club1', status: 'active' }];
    fake.db.camps = [];
    render(<ParentCamps linkCta />);
    expect(await screen.findByText(NO_CAMPS)).toBeInTheDocument();
    expect(fake.rpcCalls('my_link_requests')).toHaveLength(0);
  });

  it('Б4: бывший игрок — не «Подключите профиль ребенка»', async () => {
    fake.rpc.my_children = () => [{ ...child, status: 'inactive' }];
    fake.db.players = [{ id: 'p1', club_id: 'club1', status: 'inactive' }];
    render(<ParentCamps linkCta />);
    expect(await screen.findByText(NO_CAMPS)).toBeInTheDocument();
    expect(screen.queryByText(CONNECT)).toBeNull();
  });

  it('Б5: своя запись гостя на сбор без ребенка — список виден, подсказки нет', async () => {
    fake.db.camp_participants = ['c1', 'c2'].map(c => ({ id: 'g-' + c, camp_id: c, player_id: null, guest_name: 'Гость Маша', owner_user_id: 'u', tariff_id: null, amount: 0, comment: null, status: 'registered', camp_payments: [] }));
    render(<ParentCamps linkCta />);
    expect(await screen.findByText('Зимний лагерь')).toBeInTheDocument();
    expect(screen.queryByText(CONNECT)).toBeNull();
    expect(fake.rpcCalls('my_link_requests')).toHaveLength(0);
  });

  it('Б6: дети не загрузились — ошибка с повтором', async () => {
    fake.rpc.my_children = () => ({ error: { message: 'boom' } });
    render(<ParentCamps linkCta />);
    expect(await screen.findByText('Не удалось загрузить сборы')).toBeInTheDocument();
    expect(screen.queryByText(CONNECT)).toBeNull();
  });

  it('Б8: вход из «О клубе» (без признака родителя) прежний', async () => {
    render(<ParentCamps onBack={vi.fn()} />);
    expect(await screen.findByText(NO_CAMPS)).toBeInTheDocument();
    expect(fake.rpcCalls('my_link_requests')).toHaveLength(0);
  });
});

describe('«Экипировка»: остальные состояния', () => {
  it('Б3: запросы не загрузились — нейтральный текст, без «Найти ребенка»', async () => {
    fake.errors.link_requests = 'boom';
    render(<ParentEquipment onBack={() => {}} linkCta />);
    expect(await screen.findByText('Экипировка ребенка станет доступна после подтверждения связи с ребенком.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: FIND })).toBeNull();
  });

  it('Б4: ребенок есть, заказов нет — прежний текст и кнопка заказа, запросы не читаются', async () => {
    fake.rpc.my_children = () => [child];
    render(<ParentEquipment onBack={() => {}} linkCta />);
    expect(await screen.findByRole('button', { name: 'Заказать экипировку' })).toBeInTheDocument();
    expect(screen.getByText(NO_ORDERS)).toBeInTheDocument();
    expect(fake.rpcCalls('my_link_requests')).toHaveLength(0);
  });

  it('Б4: бывший игрок — прежний текст, а не «Подключите профиль ребенка»', async () => {
    fake.rpc.my_children = () => [{ ...child, status: 'inactive' }];
    render(<ParentEquipment onBack={() => {}} linkCta />);
    expect(await screen.findByText(NO_ORDERS)).toBeInTheDocument();
    expect(screen.queryByText(CONNECT)).toBeNull();
  });

  it('Б5: прежний заказ без ребенка — история видна, подсказки нет', async () => {
    fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [{ id: 'o1', player_id: 'p1', player_name: 'Аня', status: 'issued', source: 'parent', ordered_on: '2026-12-04', created_at: '2026-12-04T08:00:00Z', total: 10, paid: 10, due: 0, bundle_adjustment: 0, inscription: null, number: null, location: null, cancel_reason: null, can_edit: false, lines: [], statuses: [], events: [], payments: [] }] });
    render(<ParentEquipment onBack={() => {}} linkCta />);
    expect(await screen.findByRole('region', { name: 'Заказ от 04.12.2026' })).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('my_children')).toHaveLength(1));
    await new Promise(r => setTimeout(r, 10));
    expect(screen.queryByText(CONNECT)).toBeNull();
  });

  it('Б6: дети не загрузились — прежняя ошибка с «Повторить»; повтор приводит к подсказке', async () => {
    fake.rpc.my_children = () => ({ error: { message: 'boom' } });
    render(<ParentEquipment onBack={() => {}} linkCta />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить список детей');
    expect(screen.queryByText(CONNECT)).toBeNull();
    fake.rpc.my_children = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText(CONNECT)).toBeInTheDocument();
  });

  it('Б7: пока запросы грузятся, видна загрузка, «Заказов пока нет» не мелькает', async () => {
    let release: (v: unknown) => void = () => undefined;
    fake.rpc.my_link_requests = () => new Promise(r => { release = r; });
    render(<ParentEquipment onBack={() => {}} linkCta />);
    await waitFor(() => expect(fake.rpcCalls('my_link_requests')).toHaveLength(1));
    await screen.findByRole('button', { name: /Назад/ });
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.queryByText(NO_ORDERS)).toBeNull();
    expect(screen.queryByText(CONNECT)).toBeNull();
    release([]);
    expect(await screen.findByText(CONNECT)).toBeInTheDocument();
  });
});
