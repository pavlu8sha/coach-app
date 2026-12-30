import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Payments from './Payments';

const historyName = (child: number) => `История платежей: Игрок ${child}`;
const openHistory = async (child = 1) => {
  const button = await screen.findByRole('button', { name: historyName(child) });
  fireEvent.click(button);
  return within(screen.getByRole('region', { name: historyName(child) }));
};
const configureKids = () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Игрок 1' }, { player_id: 'p2', full_name: 'Игрок 2' }];
  fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-12-01', tariff: 150, paid: 100, debt: 50 }];
  fake.rpc.parent_dues_with_payment_status = () => [];
};
const olderLabel = 'Загрузить более ранние платежи';

it('#698: абонементы выбраны сразу, а все платежи ребенка идут одной лентой в порядке дат', async () => {
  configureKids();
  fake.rpc.parent_payment_history = () => ({ snapshot: 'initial', changed: false, rows: [
    { kind: 'event', purpose: 'Экскурсия', paid_on: '2026-12-03', amount: 40, method: 'Наличные' },
    { kind: 'subscription', subscription_month: '2026-12-01', paid_on: '2026-11-27', amount: 50, method: 'Перевод' },
    { kind: 'equipment', purpose: null, paid_on: null, amount: -7, method: null },
  ] });
  render(<Payments />);
  const button = await screen.findByRole('button', { name: historyName(1) });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(fake.rpcCalls('parent_payment_history')).toHaveLength(0);
  const history = await openHistory();
  expect(await history.findByText('Дата платежа: 27.11.2026')).toBeVisible();
  expect(history.getByText('Способ оплаты: Перевод')).toBeVisible();
  const category = history.getByRole('combobox', { name: 'Категория' });
  expect(category).toHaveValue('subscription');
  expect(history.getAllByRole('listitem')).toHaveLength(1);
  expect(history.queryByText('Мероприятие · Экскурсия')).toBeNull();
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(document.getElementById(button.getAttribute('aria-controls')!)).toContainElement(category);

  fireEvent.change(category, { target: { value: 'all' } });
  expect(history.getAllByRole('listitem').map(row => within(row).getByText(/Дата платежа/).textContent)).toEqual([
    'Дата платежа: 03.12.2026', 'Дата платежа: 27.11.2026', 'Дата платежа: Не указано',
  ]);
  expect(history.getByText('Мероприятие · Экскурсия')).toBeVisible();
  expect(history.getByText('Способ оплаты: Наличные')).toBeVisible();
  expect(history.getByText('Способ оплаты: Не указано')).toBeVisible();
  fireEvent.change(category, { target: { value: 'equipment' } });
  expect(history.getByText('-7 ₾')).toBeVisible();
  expect(history.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText('К оплате: 50 ₾')).toBeVisible();
  expect(fake.rpcCalls('parent_payment_history')).toEqual([{ p_player: 'p1', p_limit: 31, p_offset: 0, p_snapshot: null }]);
  expect(screen.queryByRole('region', { name: historyName(2) })).toBeNull();
});

it('#1364: входящий остаток экипировки показан отдельной записью, а не платежом', async () => {
  configureKids();
  fake.rpc.parent_payment_history = () => ({ snapshot: 'initial', changed: false, rows: [
    { kind: 'equipment', purpose: 'Форма', paid_on: '2026-12-03', amount: 40, method: 'Наличные' },
    { kind: 'opening_balance', purpose: 'Форма + Куртка', paid_on: null, amount: 60, method: null },
  ] });
  render(<Payments />);
  const history = await openHistory();
  fireEvent.change(history.getByRole('combobox', { name: 'Категория' }), { target: { value: 'equipment' } });
  const [paid, opening] = await history.findAllByRole('listitem');
  expect(within(paid).getByText('Дата платежа: 03.12.2026')).toBeVisible();
  expect(within(paid).queryByText('Внесено до начала учета')).toBeNull();
  expect(within(opening).getByText('Экипировка · Форма + Куртка')).toBeVisible();
  expect(within(opening).getByText('Внесено до начала учета')).toBeVisible();
  expect(within(opening).getByText('Точная дата и способ оплаты не сохранились.')).toBeVisible();
  expect(within(opening).getByText('60 ₾')).toBeVisible();
  expect(within(opening).queryByText(/Дата платежа|Способ оплаты:/)).toBeNull();
});

it('#698: частично загруженная история не выглядит пустой, фильтр не влияет на курсор и не сбрасывается при ответе', async () => {
  configureKids();
  let release!: (response: unknown) => void;
  const inFlight = new Promise(resolve => { release = resolve; });
  fake.rpc.parent_payment_history = ({ p_offset }) => p_offset
    ? inFlight
    : { snapshot: 'initial', changed: false, rows: Array.from({ length: 31 }, (_, n) => ({ kind: 'event', purpose: 'Событие ' + n, amount: 15 })) };
  render(<Payments />);
  const history = await openHistory();
  expect(await history.findByText(/В загруженной части нет платежей/)).toBeVisible();
  expect(history.queryByText('В этой категории нет платежей.')).toBeNull();
  const more = history.getByRole('button', { name: olderLabel });
  fireEvent.click(more);
  expect(more).toBeDisabled();
  const category = history.getByRole('combobox', { name: 'Категория' });
  fireEvent.change(category, { target: { value: 'equipment' } });
  await act(async () => release({ snapshot: 'initial', changed: false, rows: [
    { kind: 'event', purpose: 'Событие 30', amount: 15 },
    { kind: 'subscription', amount: 150 },
  ] }));
  expect(category).toHaveValue('equipment');
  expect(history.getByText('В этой категории нет платежей.')).toBeVisible();
  expect(history.queryByRole('button', { name: olderLabel })).toBeNull();
  fireEvent.change(category, { target: { value: 'subscription' } });
  expect(history.getByText('150 ₾')).toBeVisible();
  fireEvent.change(category, { target: { value: 'all' } });
  expect(history.getAllByRole('listitem')).toHaveLength(32);
  expect(history.getAllByText('Мероприятие · Событие 30')).toHaveLength(1);
  expect(fake.rpcCalls('parent_payment_history')).toEqual([
    { p_player: 'p1', p_limit: 31, p_offset: 0, p_snapshot: null },
    { p_player: 'p1', p_limit: 31, p_offset: 30, p_snapshot: 'initial' },
  ]);
});

it('#698: изменение набора между страницами перезапускает историю без дублей и сохраняет выбранную категорию', async () => {
  configureKids();
  let loaded = false;
  fake.rpc.parent_payment_history = ({ p_offset, p_snapshot }) => {
    if (p_offset) {
      expect(p_snapshot).toBe('old');
      loaded = true;
      return { snapshot: 'new', changed: true, rows: [] };
    }
    const rows = loaded
      ? [{ kind: 'event', purpose: 'Новый платеж', amount: 25 }]
      : Array.from({ length: 31 }, (_, n) => ({ kind: 'event', purpose: 'Старая запись ' + n, amount: 50 }));
    return { snapshot: loaded ? 'new' : 'old', changed: false, rows };
  };
  render(<Payments />);
  const history = await openHistory();
  const category = history.getByRole('combobox', { name: 'Категория' });
  fireEvent.change(category, { target: { value: 'event' } });
  fireEvent.click(await history.findByRole('button', { name: olderLabel }));
  expect(await history.findByText('Мероприятие · Новый платеж')).toBeVisible();
  expect(history.queryByText(/Старая запись/)).toBeNull();
  expect(history.getByText(/История изменилась/)).toBeVisible();
  expect(category).toHaveValue('event');
  expect(fake.rpcCalls('parent_payment_history').map(x => x.p_offset)).toEqual([0, 30, 0]);
});

it('#698: при ошибке более ранней страницы старые суммы скрываются; повтор и выбор другого ребенка безопасны', async () => {
  configureKids();
  fake.rpc.parent_payment_history = ({ p_player, p_offset }) => p_offset
    ? { error: { message: 'forbidden' } }
    : { snapshot: 'initial', changed: false, rows: p_player === 'p1'
      ? Array.from({ length: 31 }, () => ({ kind: 'event', amount: 25 }))
      : [{ kind: 'subscription', amount: 150 }] };
  render(<Payments />);
  const first = await openHistory();
  const category = first.getByRole('combobox', { name: 'Категория' });
  fireEvent.change(category, { target: { value: 'event' } });
  fireEvent.click(await first.findByRole('button', { name: olderLabel }));
  expect(await first.findByRole('alert')).toHaveTextContent('Не удалось загрузить историю платежей.');
  expect(first.queryByRole('listitem')).toBeNull();
  expect(first.queryByText('В этой категории нет платежей.')).toBeNull();

  const second = await openHistory(2);
  expect(second.getByRole('combobox', { name: 'Категория' })).toHaveValue('subscription');
  expect(await second.findByText('150 ₾')).toBeVisible();
  expect(first.queryByText('150 ₾')).toBeNull();
  expect(category).toHaveValue('event');
  fireEvent.click(first.getByRole('button', { name: 'Повторить загрузку истории' }));
  expect(await first.findAllByText('25 ₾')).toHaveLength(30);
  expect(category).toHaveValue('event');
  expect(fake.rpcCalls('parent_payment_history').map(x => [x.p_player, x.p_offset, x.p_snapshot])).toEqual([
    ['p1', 0, null], ['p1', 30, 'initial'], ['p2', 0, null], ['p1', 0, null],
  ]);

  const firstToggle = screen.getByRole('button', { name: historyName(1) });
  fireEvent.click(firstToggle);
  expect(screen.queryByRole('region', { name: historyName(1) })).toBeNull();
  const reopened = await openHistory();
  expect(reopened.getByRole('combobox', { name: 'Категория' })).toHaveValue('subscription');
  expect(await reopened.findByText(/В загруженной части нет платежей/)).toBeVisible();
});

it('отрицательная строка мероприятия видна один раз как возврат, исходный платёж остаётся оплатой', async () => {
  configureKids();
  fake.rpc.parent_payment_history = () => ({ snapshot: 'test', changed: false, rows: [
    { kind: 'event', purpose: 'Тест', paid_on: '2026-12-03', amount: -10, method: 'Перевод' },
    { kind: 'event', purpose: 'Тест', paid_on: '2026-12-02', amount: 40, method: 'Перевод' },
  ] });
  render(<Payments />);
  const history = await openHistory();
  const select = await history.findByRole('combobox', { name: 'Категория' });
  await history.findByRole('option', { name: 'Мероприятия' });
  fireEvent.change(select, { target: { value: 'event' } });
  expect(await history.findByText('Мероприятие · Возврат · Тест')).toBeVisible();
  expect(history.getByText('Мероприятие · Тест')).toBeVisible();
  expect(history.getAllByRole('listitem')).toHaveLength(2);
});
