import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import { CashTestScope } from '../test/cashScope';
import CashDesk from './CashDesk';
import LocationCash from './LocationCash';

// docs/PAYMENT_METHOD_ALL_ACCEPTANCE.md, С1, С4–С6
const row = (id: string, what: string, extra: object = {}) => ({ id, what, amount: 40, method: 'Перевод', player_id: 'p1', full_name: `Игрок ${id}`, recorded_at: null, detail: null, ...extra });
const seed = (services: object[], camps: object[] = []) => {
  fake.db.payments = []; fake.db.camp_payments = camps as never; fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', groups: null }] as never;
  fake.rpc.cash_day_service = () => services;
  fake.rpc.cash_report = () => ({ total: 0, by_method: [], by_staff: [], rows: [] });
};
const menu = (name: string) => screen.findByRole('button', { name: `Действия: ${name}` });
const change = async (name: string) => {
  fireEvent.click(await menu(name));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Изменить способ оплаты' }));
  return screen.findByRole('dialog');
};
const confirm = (d: HTMLElement) => fireEvent.click(within(d).getByRole('button', { name: 'Изменить способ' }));
const desk = () => render(<CashDesk />, { wrapper: CashTestScope });

describe('способ оплаты у всех видов платежей', () => {
  beforeEach(() => fake.reset());

  it.each([
    ['Экипировка', 'service_payments'], ['Индивидуальное', 'service_payments'], ['Доп. занятие', 'service_payments'], ['Доп. посещение', 'service_payments'],
    ['Оплата за визит', 'service_payments'], ['Мероприятие', 'service_payments'], ['Взнос матча', 'match_payments'], ['Взнос события', 'tournament_payments'],
  ])('С1. %s: одна проводка через payment_method_change', async (what, source) => {
    const rows = [row('a', what, { detail: 'Название' }), row('b', what)];
    seed(rows);
    fake.rpc.payment_method_change = (a: { p_id: string; p_new: string }) => { rows.find(r => r.id === a.p_id)!.method = a.p_new; return { id: a.p_id, changed: true }; };
    desk();
    const d = await change('Игрок a');
    expect(d).toHaveTextContent('Название');
    expect(within(d).getByText('Наличные')).toBeInTheDocument();
    confirm(d);
    await waitFor(() => expect(fake.rpcCalls('payment_method_change')).toEqual([{ p_source: source, p_id: 'a', p_new: 'Наличные', p_old: 'Перевод' }]));
    await waitFor(() => expect(screen.getByText('Наличные', { selector: 'b' }).nextSibling?.textContent).toBe('40 ₾'));
    expect(screen.getByText('Перевод', { selector: 'b' }).nextSibling?.textContent).toBe('40 ₾');
    expect(fake.rpcCalls('payment_set_method')).toHaveLength(0);
  });

  it('отменить можно только абонемент: в меню остальных один пункт', async () => {
    seed([row('a', 'Экипировка')]);
    desk();
    fireEvent.click(await menu('Игрок a'));
    expect(screen.getAllByRole('menuitem').map(x => x.textContent)).toEqual(['Изменить способ оплаты']);
  });

  it('сбор: у игрока и у гостя (#1325) правка есть, у возврата и строки без способа меню нет', async () => {
    const camp = (id: string, extra: object) => ({ id, amount: 100, method: 'Наличные', kind: 'payment', player_id: 'p1', paid_on: today(), recorded_at: null, players: { full_name: `Сбор ${id}` }, camps: { name: 'Winter' }, camp_participants: null, ...extra });
    seed([row('n', 'Взнос матча', { method: null }), row('r', 'Экипировка', { amount: -10 })],
      [camp('a', {}), camp('g', { player_id: null, players: null, camp_participants: { guest_name: 'Гость' } }), camp('r', { amount: -20, kind: 'refund' })]);
    fake.rpc.payment_method_change = () => ({ id: 'a', changed: true });
    desk();
    const d = await change('Сбор a');
    expect(screen.getAllByRole('button', { name: /^Действия: / })).toHaveLength(2);
    confirm(d);
    await waitFor(() => expect(fake.rpcCalls('payment_method_change')).toEqual([{ p_source: 'camp_payments', p_id: 'a', p_new: 'Перевод', p_old: 'Наличные' }]));
  });

  it('#1325. оплата гостя сбора: правка идет по своей строке, в подтверждении имя с пометкой «(гость)»', async () => {
    seed([], [{ id: 'g', amount: 100, method: 'Наличные', kind: 'payment', player_id: null, paid_on: today(), recorded_at: null, players: null, camps: { name: 'Winter' }, camp_participants: { guest_name: 'Нино' } }]);
    fake.rpc.payment_method_change = () => ({ id: 'g', changed: true });
    desk();
    const d = await change('Нино (гость)');
    expect(d).toHaveTextContent('Нино (гость)');
    confirm(d);
    await waitFor(() => expect(fake.rpcCalls('payment_method_change')).toEqual([{ p_source: 'camp_payments', p_id: 'g', p_new: 'Перевод', p_old: 'Наличные' }]));
  });

  it('С4. у локального администратора пункта нет', async () => {
    seed([row('a', 'Экипировка')]);
    render(<LocationCash locations={['Isani']} />, { wrapper: CashTestScope });
    expect(await screen.findByText('Игрок a')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Действия: / })).toBeNull();
  });

  it.each([
    ['payment refunded', 'по этой оплате был возврат. Способ оплаты менять нельзя.'],
    ['payment cash handover', 'эта оплата связана с кассовыми операциями. Способ оплаты менять нельзя.'],
    ['guest payment unconfirmed', 'неизвестно, кто принял эту оплату гостя. Способ оплаты менять нельзя.'],
    ['guest payment', 'способ оплаты гостя пока не меняется.'],
    ['payment changed', 'оплата уже изменена или отменена. Список обновлен.'],
    ['Could not find the function public.payment_method_change(p_id, p_new, p_old, p_source) in the schema cache', 'правка способа для этого вида оплаты еще не установлена в базе (нужна миграция 0442).'],
  ])('С5, С6. отказ «%s» назван словами', async (message, text) => {
    seed([row('a', 'Индивидуальное')]);
    fake.rpc.payment_method_change = () => ({ error: { message } });
    desk();
    confirm(await change('Игрок a'));
    expect(await screen.findByRole('alert')).toHaveTextContent(`Способ не изменен: ${text}`);
  });
});
