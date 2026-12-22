import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setLangForTests } from '../i18n';
import { fake } from '../test/fakeSupabase';
import AdminPayments from '../screens/AdminPayments';
import CashReport from '../screens/CashReport';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { isPaymentMethod, PAYMENT_METHODS, PAYMENT_CORRECTION } from './paymentMethods';

afterEach(() => setLangForTests(null));

const sources = import.meta.glob(['../screens/*.tsx', '../screens/cash/*.tsx'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

describe('Закрытый справочник способов оплаты #1016', () => {
  it('все формы используют единый справочник, без локальных списков', () => {
    const selects = ['AdminPayments','BookingCancellations','Camps','cash/paymentFields','ClubEvents','Debtors','EventFees','Extra','Individual','MonthPayments','OwnerBudget','OwnerExpenses','OwnerOtherIncome','OwnerSalaries','useEquipmentPayments'];
    for (const name of selects) {
      const source=sources[`../screens/${name}.tsx`];
      expect(source,name).toContain('<PaymentMethodOptions />');
      expect(source,name).not.toMatch(/const (?:PAY_)?METHODS\b|<option value="(?:Наличные|Перевод)"/);
    }
    // CashDesk delegates the payment select through the extracted components.
    expect(sources['../screens/CashDesk.tsx']).toContain('<PlayerDues ');
    expect(sources['../screens/cash/PlayerDues.tsx']).toContain('<DueCard ');
    expect(sources['../screens/cash/DueCard.tsx']).toContain('<CashPaymentForm ');
    expect(sources['../screens/cash/CashPaymentForm.tsx']).toContain('<PaymentFields ');
    for (const name of ['CashDesk', 'cash/PlayerDues', 'cash/DueCard', 'cash/CashPaymentForm', 'cash/CashDayList']) {
      expect(sources[`../screens/${name}.tsx`],name).not.toMatch(/const (?:PAY_)?METHODS\b|<option value="(?:Наличные|Перевод)"/);
    }
    for (const name of ['GuestVisits','OwnVisits','Extra','CashDesk','cash/CashDayList','CashReport']) {
      expect(sources[`../screens/${name}.tsx`],name).toContain('PAYMENT_METHODS.map');
    }
  });
  it('не принимает перевод интерфейса, исторические способы и ключи отчета за способ оплаты', () => {
    expect(PAYMENT_METHODS).toEqual(['Наличные', 'Перевод']);
    expect(Object.isFrozen(PAYMENT_METHODS)).toBe(true);
    for (const value of PAYMENT_METHODS) expect(isPaymentMethod(value)).toBe(true);
    for (const value of [null, undefined, '', 'не указан', 'Cash', 'Transfer', 'import', 'Исправление', 'карта']) {
      expect(isPaymentMethod(value)).toBe(false);
    }
  });

  it.each([['ru','Наличные','Перевод'],['en','Cash','Transfer']] as const)('общие опции %s имеют неизменяемые значения', (lang,cash,transfer) => {
    setLangForTests(lang);
    render(<select aria-label="Synthetic method"><PaymentMethodOptions /></select>);
    const select=screen.getByRole('combobox',{name:'Synthetic method'});
    expect(within(select).getAllByRole('option')).toHaveLength(2);
    expect(within(select).getByRole('option',{name:cash})).toHaveValue('Наличные');
    expect(within(select).getByRole('option',{name:transfer})).toHaveValue('Перевод');
    expect(isPaymentMethod(PAYMENT_CORRECTION)).toBe(false);
  });

  it.each([['Cash', 'Наличные'], ['Transfer', 'Перевод']])('при выборе %s сохраняет %s', async (label, method) => {
    setLangForTests('en');
    fake.db.players = [{ id: 'p1', full_name: 'Test A', groups: { name: 'U9' } }];
    render(<AdminPayments />);
    fireEvent.change(screen.getByLabelText('Find a player'), { target: { value: 'Test' } });
    fireEvent.click(await screen.findByText('Test A'));
    fireEvent.change(await screen.findByLabelText(/^Amount/), { target: { value: '45' } });
    expect(screen.getByRole('option', { name: label })).toHaveValue(method);
    fireEvent.change(screen.getByLabelText('Method'), { target: { value: method } });
    fireEvent.click(screen.getByRole('button', { name: 'Add payment' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(label);
    expect(fake.paymentAdds()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(fake.paymentAdds()).toMatchObject([{ method, amount: 45 }]));
  });

  it('английская встречная запись сохраняет служебный код, не перевод метода', async () => {
    setLangForTests('en');
    fake.db.players = [{ id: 'p1', full_name: 'Test A', groups: { name: 'U9' } }];
    fake.db.payments = [{ id:'old',player_id:'p1',amount:100,paid_on:'2026-10-01',method:'Наличные' }];
    render(<AdminPayments />);
    fireEvent.change(screen.getByLabelText('Find a player'), { target: { value: 'Test' } });
    fireEvent.click(await screen.findByText('Test A'));
    const correction = await screen.findByRole('button', { name: 'Correct (record with a minus)' });
    fireEvent.click(correction);
    fireEvent.click(screen.getByRole('button', { name: 'Record correction' }));
    await waitFor(() => expect(fake.paymentAdds()).toMatchObject([{ method: PAYMENT_CORRECTION, amount: -100, paid_on: '2026-10-01' }]));
  });

  it('английский фильтр отправляет ключи cash_report и сбрасывается в null', async () => {
    setLangForTests('en');
    fake.rpc.cash_report = () => ({ total: 0, by_method: [], by_staff: [], rows: [] });
    render(<CashReport />);
    for (const [label, value] of [['Cash', 'Наличные'], ['Transfer', 'Перевод'], ['Not set', 'не указан'], ['All', null]] as const) {
      fireEvent.click(within(await screen.findByRole('group', { name: 'Payment method' })).getByRole('button', { name: label }));
      await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)?.p_method).toBe(value));
    }
  });
});
