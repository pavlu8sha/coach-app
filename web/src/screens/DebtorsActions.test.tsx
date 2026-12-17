import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Debtors from './Debtors';

// дата фиксирована: с 22-го в списке «Должников» первым стоит следующий месяц (0230), тесты считают текущий
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 10, 15, 12, 0, 0));
const monthIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};
function seed() {
  fake.rpc.debtors = () => [{ group_name: 'U9', player_id: 'p1', full_name: 'Иванов Петр', tariff: 165, paid: 0, debt: 165 }];
  fake.db.subscriptions = [
    { id: 's1', player_id: 'p7', month: monthIso(), discount: false, written_off: true, players: { full_name: 'Списанный Иван' } },
  ];
  fake.db.clubs = [{ id: 'c1' }];
  fake.db.club_settings = [];
}
afterEach(() => vi.restoreAllMocks());

describe('«Должники»: списание и создание абонементов (0032)', () => {
  it('«Списать долг» ставит флаг written_off за выбранный месяц', async () => {
    seed();
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Списать долг' }));
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByLabelText(/Вид закрытия/)).toHaveValue('forgiven');
    fireEvent.change(dlg.getByLabelText(/Причина/), { target: { value: 'семья уехала' } });
    fireEvent.click(dlg.getByRole('button', { name: 'Закрыть без оплаты' }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toEqual([{ player_id: 'p1', month: monthIso(), discount: false, written_off: true, closed_kind: 'forgiven', closed_reason: 'семья уехала' }]));
  });

  it('списанные показываются отдельно и возвращаются кнопкой', async () => {
    seed();
    render(<Debtors />);
    expect(await screen.findByText('Списанный Иван')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть' }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toEqual([{ player_id: 'p7', month: monthIso(), written_off: false }]));
  });

  it('создание абонементов: без подтверждения ничего не происходит, с ним — вызов и число созданных', async () => {
    seed();
    fake.rpc.create_subscription_month = () => 12;
    render(<Debtors />);
    const btn = await screen.findByRole('button', { name: 'Создать абонементы на месяц' });
    fireEvent.click(btn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отмена' }));
    expect(fake.rpcCalls('create_subscription_month')).toHaveLength(0);
    fireEvent.click(btn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Создать' }));
    expect(await screen.findByText('Создано абонементов: 12. Уже существующие не менялись.')).toBeInTheDocument();
    expect(fake.rpcCalls('create_subscription_month')).toEqual([{ m: monthIso() }]);
  });

  it('если миграция 0032 не применена, экран говорит об этом', async () => {
    seed();
    fake.rpc.create_subscription_month = () => ({ error: { message: 'Could not find the function public.create_subscription_month' } });
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Создать абонементы на месяц' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Создать' }));
    expect(await screen.findByText(/миграция 0032/)).toBeInTheDocument();
  });
});

describe('«Должники»: подготовка месяца к долгам (0128)', () => {
  it('показывает, у скольких игроков нет строки, и объясняет, зачем кнопка', async () => {
    seed();
    fake.rpc.subscription_month_missing = () => 3;
    render(<Debtors />);
    expect(await screen.findByText('Строки нет у 3 активных игроков: нажмите кнопку, чтобы создать.')).toBeInTheDocument();
    expect(screen.getByText(/Строки создаются сами 1-го числа каждого месяца/)).toBeInTheDocument();
    expect(screen.getByText(/Повторное нажатие безопасно/)).toBeInTheDocument();
  });

  it('если строки есть у всех, пишет «Все готово»', async () => {
    seed();
    fake.rpc.subscription_month_missing = () => 0;
    render(<Debtors />);
    expect(await screen.findByText('Все готово: у всех активных игроков строка за этот месяц уже есть.')).toBeInTheDocument();
  });

  it('до миграции 0128 счетчик не показывается, экран работает', async () => {
    seed();
    fake.rpc.subscription_month_missing = () => ({ error: { message: 'Could not find the function' } });
    render(<Debtors />);
    expect(await screen.findByRole('button', { name: 'Создать абонементы на месяц' })).toBeInTheDocument();
    expect(screen.queryByText(/Строки нет у/)).toBeNull();
    expect(screen.queryByText(/Все готово/)).toBeNull();
  });
});

describe('«Должники»: оплата из строки, текст для родителей, фильтр группы', () => {
  const seed2 = () => {
    fake.rpc.debtors = () => [
      { group_name: 'U9', player_id: 'p1', full_name: 'Иванов Петр', tariff: 165, paid: 100, debt: 65 },
      { group_name: 'U11', player_id: 'p2', full_name: 'Сидоров Ян', tariff: 165, paid: 0, debt: 165 },
    ];
    fake.db.subscriptions = [];
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [];
  };

  it('фильтр по группе меняет список и итог', async () => {
    seed2();
    render(<Debtors />);
    expect(await screen.findByText('Должны: 2, всего 230 ₾')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'U11' } });
    expect(await screen.findByText('Должны: 1, всего 165 ₾')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
  });

  it('оплата из строки: сумма по умолчанию — долг, платеж в журнал со способом', async () => {
    seed2();
    render(<Debtors />);
    const ivan = (await screen.findByText('Иванов Петр')).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(ivan).getByRole('button', { name: 'Принять оплату' }));
    expect(within(ivan).getByLabelText(/Сумма/)).toHaveValue('65');
    fireEvent.change(within(ivan).getByLabelText(/Сумма/), { target: { value: '40' } });
    fireEvent.change(within(ivan).getByLabelText('Способ'), { target: { value: 'Перевод' } });
    fireEvent.click(within(ivan).getByRole('button', { name: 'Записать платеж' }));
    await waitFor(() => expect(fake.paymentAdds()).toHaveLength(1));
    expect(fake.paymentAdds()[0]).toMatchObject({ player_id: 'p1', amount: 40, method: 'Перевод' });
  });

  it('текст для родителей: {имя} и {месяц} подставляются, шаблон запоминается', async () => {
    seed2();
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { written.push(t); } }, configurable: true });
    render(<Debtors />);
    const area = await screen.findByLabelText('Текст сообщения');
    fireEvent.change(area, { target: { value: '{имя}, оплатите абонемент за {месяц}' } });
    const ivan = (await screen.findByText('Иванов Петр')).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(ivan).getByRole('button', { name: 'Скопировать сообщение' }));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toMatch(/^Иванов Петр, оплатите абонемент за [а-яе]+$/);
    expect(localStorage.getItem('debtTpl')).toBe('{имя}, оплатите абонемент за {месяц}');
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать текст' }));
    await waitFor(() => expect(written).toHaveLength(2));
    expect(written[1]).toMatch(/^, оплатите абонемент за [а-яе]+$/);
  });
});

it('#727: должники не принимают оплату при сбое чтения филиалов; повтор разрешает только показанный филиал', async () => {
  seed();
  fake.rpc.payment_intake_branches = () => ({ error: { message: 'offline' } });
  fake.rpc.payment_add_at_branch = () => ({ id: 'pmt', duplicate: false });
  render(<Debtors />);
  const card = within((await screen.findByText('Иванов Петр')).closest('.ks-card') as HTMLElement);
  fireEvent.click(card.getByRole('button', { name: 'Принять оплату' }));
  fireEvent.change(card.getByLabelText('Способ'), { target: { value: 'Перевод' } });
  fireEvent.click(card.getByRole('button', { name: 'Записать платеж' }));
  expect(await card.findByRole('alert')).toHaveTextContent(/Не удалось получить филиалы приема/);
  expect(fake.rpcCalls('payment_add_at_branch')).toHaveLength(0);
  expect(fake.rpcCalls('payment_add')).toHaveLength(0);
  fake.rpc.payment_intake_branches = () => ['Isani'];
  fireEvent.click(card.getByRole('button', { name: 'Повторить' }));
  expect(await card.findByText('Филиал приема: Isani')).toBeInTheDocument();
  fireEvent.click(card.getByRole('button', { name: 'Записать платеж' }));
  await waitFor(() => expect(fake.rpcCalls('payment_add_at_branch')[0]).toMatchObject({ pid: 'p1', branch: 'Isani', amt: 165 }));
});
