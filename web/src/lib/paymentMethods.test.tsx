import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setLangForTests } from '../i18n';
import { fake } from '../test/fakeSupabase';
import AdminPayments from '../screens/AdminPayments';
import CashReport from '../screens/CashReport';
import { isPaymentMethod, PAYMENT_METHODS } from './paymentMethods';

afterEach(() => setLangForTests(null));

describe('Закрытый справочник способов оплаты #1016', () => {
  it('не принимает перевод интерфейса, исторические способы и ключи отчета за способ оплаты', () => {
    expect(PAYMENT_METHODS).toEqual(['Наличные', 'Перевод']);
    expect(Object.isFrozen(PAYMENT_METHODS)).toBe(true);
    for (const value of PAYMENT_METHODS) expect(isPaymentMethod(value)).toBe(true);
    for (const value of [null, undefined, '', 'не указан', 'Cash', 'Transfer', 'import', 'Исправление', 'карта']) {
      expect(isPaymentMethod(value)).toBe(false);
    }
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
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(fake.paymentAdds()).toMatchObject([{ method, amount: 45 }]));
  });

  it('английский фильтр отправляет ключи cash_report и сбрасывается в null', async () => {
    setLangForTests('en');
    fake.rpc.cash_report = () => ({ total: 0, by_method: [], by_staff: [], rows: [] });
    render(<CashReport />);
    for (const [label, value] of [['Cash', 'Наличные'], ['Transfer', 'Перевод'], ['Not set', 'не указан'], ['All', null]] as const) {
      fireEvent.click(await screen.findByRole('tab', { name: label }));
      await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)?.p_method).toBe(value));
    }
  });
});
