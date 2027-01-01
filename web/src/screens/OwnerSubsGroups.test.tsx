// Абонементы месяца по группам у владельца (#1356, 0444): условия Г1, Г2, Г5-Г7.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import OwnerSubsGroups from './OwnerSubsGroups';

const data = {
  month: '2026-11-01', count: 3, due_sum: 400, paid_sum: 250, left_sum: 170, over_sum: 20, closed_count: 1,
  groups: [
    { group_id: 'a', group_name: 'U9-A', count: 2, due_sum: 300, paid_sum: 250, left_sum: 70, over_sum: 20, closed_count: 1, rows: [
      { id: 's2', player_name: 'Второй Игрок', due: 150, paid: 80, closed: false, ops: [{ id: 'p3', paid_on: '2026-11-05', amount: 100, method: 'Наличные' }, { id: 'p7', paid_on: '2026-12-08', amount: -20, method: 'Наличные' }] },
      { id: 's1', player_name: 'Первый Игрок', due: 150, paid: 170, closed: false, ops: [{ id: 'p1', paid_on: '2026-10-25', amount: 170, method: 'Перевод' }] },
      { id: 's5', player_name: 'Закрытый Игрок', due: 150, paid: 0, closed: true, ops: [] },
    ] },
    { group_id: null, group_name: null, count: 1, due_sum: 100, paid_sum: 0, left_sum: 100, over_sum: 0, closed_count: 0, rows: [{ id: 's6', player_name: 'Без Группы', due: 100, paid: 0, closed: false, ops: [] }] },
  ],
};
const open = () => fireEvent.click(screen.getByRole('button', { name: 'По группам' }));

it('Г1, Г5-Г7: группы с суммами, по нажатию игроки и их платежи; до нажатия запроса нет', async () => {
  fake.rpc.owner_income_subscription_groups = () => data;
  render(<OwnerSubsGroups month="2026-11-01" />);
  expect(fake.rpcCalls('owner_income_subscription_groups')).toHaveLength(0);
  open();
  const a = await screen.findByRole('region', { name: 'U9-A' });
  expect(fake.rpcCalls('owner_income_subscription_groups')).toEqual([{ p_month: '2026-11-01' }]);
  expect(within(a).getByText(/Начислено 300/)).toHaveTextContent(/получено 250/);
  expect(within(a).getByText(/Осталось 70/)).toBeInTheDocument();
  expect(within(a).getByText(/Переплата 20/)).toHaveTextContent('Закрыто вручную: 1');
  expect(within(a).queryByText('Второй Игрок')).toBeNull();
  fireEvent.click(within(a).getByRole('button', { name: 'Показать игроков: U9-A' }));
  const second = within(a).getByText('Второй Игрок').closest('li') as HTMLElement;
  expect(within(second).getByText(/05\.11\.2026/)).toHaveTextContent(/100.*Наличные/);
  expect(within(second).getByText(/08\.12\.2026/)).toHaveTextContent(/-20|−20/);
  expect(within(second).getByText(/Осталось 70/)).toBeInTheDocument();
  expect(within(within(a).getByText('Первый Игрок').closest('li') as HTMLElement).getByText('Оплачено')).toBeInTheDocument();
  expect(within(within(a).getByText('Закрытый Игрок').closest('li') as HTMLElement).getByText('Закрыт вручную')).toBeInTheDocument();
});

it('Г2: абонемент без группы не приписан никакой группе', async () => {
  fake.rpc.owner_income_subscription_groups = () => data;
  render(<OwnerSubsGroups month="2026-11-01" />);
  open();
  expect(within(await screen.findByRole('region', { name: 'Группа не записана' })).getByText(/Осталось 100/)).toBeInTheDocument();
});

it('сбой — ошибка с повтором, а не пустой список; нет функции — понятный текст', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fake.rpc.owner_income_subscription_groups = () => ({ error: { message: 'boom' } });
  const { unmount } = render(<OwnerSubsGroups month="2026-11-01" />);
  open();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Абонементов за этот месяц нет.')).toBeNull();
  fake.rpc.owner_income_subscription_groups = () => data;
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByRole('region', { name: 'U9-A' })).toBeInTheDocument();
  unmount();
  fake.rpc.owner_income_subscription_groups = () => ({ error: { code: 'PGRST202', message: 'Could not find the function' } });
  render(<OwnerSubsGroups month="2026-11-01" />);
  open();
  expect(await screen.findByText('Раздел еще не установлен в базе (миграция 0444).')).toBeInTheDocument();
});

it('Г9: филиал записан в абонементах: отбор с суммами, одна группа в двух филиалах не смешивается, без группы не определен', async () => {
  const [a, none] = data.groups;
  fake.rpc.owner_income_subscription_groups = () => ({ ...data, groups: [{ ...a, branch: 'Филиал Север' }, { ...none, branch: null }, { ...a, branch: 'Филиал Юг', due_sum: 50, paid_sum: 10, left_sum: 40, rows: [] }] });
  fake.db.groups = [{ id: 'a', location: 'Филиал Запад' }]; // группа переехала позже: прежний месяц остается за своим филиалом
  render(<OwnerSubsGroups month="2026-11-01" />);
  open();
  const cards = await screen.findAllByRole('region', { name: 'U9-A' });
  expect(cards).toHaveLength(2);
  expect(cards[0]).toHaveTextContent('Филиал: Филиал Север');
  expect(screen.queryByText(/Филиал Запад/)).toBeNull();
  expect(screen.getByText(/Филиал записан в абонементе/)).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Группа не записана' })).toHaveTextContent('Филиал: Не определен');
  fireEvent.change(screen.getByRole('combobox', { name: 'Филиал' }), { target: { value: 'b:Филиал Юг' } });
  expect(screen.getByRole('region', { name: 'U9-A' })).toHaveTextContent('Филиал: Филиал Юг');
  expect(screen.queryByRole('region', { name: 'Группа не записана' })).toBeNull();
  expect(screen.getAllByText(/Начислено 50.*получено 10/)).toHaveLength(2); // карточка группы и итог филиала
});

it('Г9: до 0489 сервер филиал не присылает: суммы видны, филиал не выдумывается', async () => {
  fake.rpc.owner_income_subscription_groups = () => data;
  fake.db.groups = [{ id: 'a', location: 'Филиал Запад' }];
  render(<OwnerSubsGroups month="2026-11-01" />);
  open();
  expect(await screen.findByRole('region', { name: 'U9-A' })).not.toHaveTextContent('Филиал:');
  expect(screen.queryByRole('combobox', { name: 'Филиал' })).toBeNull();
  expect(screen.queryByText(/Филиал записан в абонементе/)).toBeNull();
});
