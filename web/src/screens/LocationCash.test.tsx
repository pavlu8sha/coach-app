import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { CashTestScope } from '../test/cashScope';
import LocationCash from './LocationCash';

describe('Касса локального администратора', () => {
  beforeEach(() => {
    fake.reset();
    fake.rpc.cash_report = () => ({ data: { total: 0, by_method: [], by_staff: [], rows: [] }, error: null });
  });

  it('показывает только свои локации и вкладки кассы и отчета', async () => {
    render(<LocationCash locations={['Исани', 'Отрачала']} />, { wrapper: CashTestScope });
    expect(screen.getByText('Касса: Исани, Отрачала')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Прием оплат' })).toBeInTheDocument();
    // «Прием оплат» тоже читает отчет дня (автор оплаты): считаем только запрос вкладки «Отчет»
    await waitFor(() => expect(fake.rpcCalls('cash_report').length).toBeGreaterThan(0));
    const before = fake.rpcCalls('cash_report').length;
    fireEvent.click(screen.getByRole('tab', { name: 'Отчет' }));
    await waitFor(() => expect(fake.rpcCalls('cash_report')).toHaveLength(before + 1));
    expect(await screen.findByRole('heading', { name: 'Кассовый отчет' })).toBeInTheDocument();
  });

});
