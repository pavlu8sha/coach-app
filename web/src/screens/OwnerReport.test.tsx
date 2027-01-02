import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { fake } from '../test/fakeSupabase';
import OwnerReport from './OwnerReport';
import { tbilisiToday as today } from './OwnerExpenses';

// Условия приемки: docs/acceptance/owner-finance-269-report-2026-12-10.md (Д2–Д6)
const data = (over: Record<string, unknown> = {}) => ({
  received: 1500, expenses: 300, salary_paid: 700, salary_accrued: 1000, salary_balance_end: 400,
  received_by_method: [{ method: 'Наличные', total_sum: 1000 }, { method: 'Перевод', total_sum: 500 }],
  expenses_by_category: [{ name: 'Аренда', total_sum: 250 }, { name: 'Мячи', total_sum: 50 }],
  sources_complete: false, net: null, ...over,
});
const open = () => render(<NavProvider initial="x"><NavRoot root="x"><OwnerReport /></NavRoot></NavProvider>);

describe('Экран «Итоги за период» владельца', () => {
  it('Д6: пока данные грузятся, нулей и пустого состояния нет', async () => {
    fake.hang = true;
    const { container } = open();
    await new Promise(r => setTimeout(r, 30));
    expect(container.querySelector('h1')?.textContent).toBe('Итоги за период');
    expect(container.textContent).not.toMatch(/0 ₾|нет/i);
  });

  it('Д2: запрашивает месяц без клуба и пользователя, показывает суммы раздельно', async () => {
    fake.rpc.owner_report_summary = () => data();
    open();
    await screen.findByText('Получено');
    const from = today().slice(0, 8) + '01';
    const a = fake.rpcCalls('owner_report_summary')[0] as Record<string, unknown>;
    expect(a.p_from).toBe(from);
    expect(Object.keys(a).some(k => /club|user|owner/i.test(k))).toBe(false);
    expect(screen.getByText('1 500 ₾')).toBeTruthy();
    expect(screen.getByText('Расходы клуба')).toBeTruthy();
    expect(screen.getByText('Выплачено сотрудникам')).toBeTruthy();
    expect(screen.getByText('К выплате на конец периода')).toBeTruthy();
    expect(screen.getByText('Аренда')).toBeTruthy();
  });

  it('Д5: без отметки полноты итога нет, есть пояснение и кнопка отметки', async () => {
    fake.rpc.owner_report_summary = () => data();
    open();
    await screen.findByText('Получено');
    expect(screen.queryByText('Чистое движение')).toBeNull();
    expect(screen.getByText(/Итог не показываем/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Источники полные: показывать итог' })).toBeTruthy();
  });

  it('Д5: кнопка отметки вызывает owner_report_set_complete и показывает итог', async () => {
    let complete = false;
    fake.rpc.owner_report_summary = () => data(complete ? { sources_complete: true, net: 500 } : {});
    fake.rpc.owner_report_set_complete = (a: { p_complete: boolean }) => { complete = a.p_complete; return { sources_complete: complete }; };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Источники полные: показывать итог' }));
    await screen.findByText('Чистое движение');
    expect(fake.rpcCalls('owner_report_set_complete')[0]).toEqual({ p_complete: true });
    expect(screen.getAllByText('500 ₾').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Снять отметку о полноте' })).toBeTruthy();
  });

  it('Д6: пустой период — «За период данных нет», без нулевых строк', async () => {
    fake.rpc.owner_report_summary = () => data({ received: 0, expenses: 0, salary_paid: 0, salary_accrued: 0, salary_balance_end: 0, expenses_by_category: [] });
    open();
    await screen.findByText('За период данных нет');
    expect(screen.queryByText('Получено')).toBeNull();
  });

  it('Д6: ошибка и запрет показываются текстом, а не нулями', async () => {
    fake.rpc.owner_report_summary = () => ({ data: null, error: { message: 'network' } });
    const { container, unmount } = open();
    await screen.findByText('Нет связи. Попробуйте еще раз.');
    expect(container.textContent).not.toMatch(/Получено|0 ₾/);
    unmount();
    fake.rpc.owner_report_summary = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    open();
    await screen.findByText('Нет доступа к этому разделу.');
  });

  it('Д6: ошибка отметки полноты показывается и не меняет экран', async () => {
    fake.rpc.owner_report_summary = () => data();
    fake.rpc.owner_report_set_complete = () => ({ data: null, error: { message: 'network' } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Источники полные: показывать итог' }));
    await screen.findByText('Нет связи. Попробуйте еще раз.');
    expect(screen.queryByText('Чистое движение')).toBeNull();
  });

  it('Д3: смена месяца запрашивает другой период', async () => {
    fake.rpc.owner_report_summary = () => data();
    open();
    await screen.findByText('Получено');
    const sel = screen.getByLabelText('Месяц') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: sel.options[1].value } });
    await waitFor(() => expect(fake.rpcCalls('owner_report_summary').length).toBeGreaterThan(1));
    expect((fake.rpcCalls('owner_report_summary').at(-1) as Record<string, unknown>).p_from).toBe(sel.options[1].value);
  });

  it('Переплата подписывается «Переплачено»', async () => {
    fake.rpc.owner_report_summary = () => data({ salary_balance_end: -50 });
    open();
    await screen.findByText('Переплачено на конец периода');
  });

  it('Д4: показывает поступления по способу оплаты', async () => {
    fake.rpc.owner_report_summary = () => data();
    open();
    await screen.findByText('Получено по способу оплаты');
    expect(screen.getByText('Наличные')).toBeTruthy();
    expect(screen.getByText('Перевод')).toBeTruthy();
  });

  it('Д7: произвольный период отправляет выбранные даты; конец раньше начала запрос не шлет', async () => {
    fake.rpc.owner_report_summary = () => data();
    const { container } = open();
    await screen.findByText('Получено');
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    const [a, b] = Array.from(container.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    const initial = fake.rpcCalls('owner_report_summary').length;
    fireEvent.change(a, { target: { value: '2026-10-05' } });
    expect(screen.queryByText('Получено')).toBeNull();
    fireEvent.change(b, { target: { value: '2026-11-20' } });
    await waitFor(() => expect((fake.rpcCalls('owner_report_summary').at(-1) as Record<string, unknown>).p_to).toBe('2026-11-20'));
    expect((fake.rpcCalls('owner_report_summary').at(-1) as Record<string, unknown>).p_from).toBe('2026-10-05');
    const n = fake.rpcCalls('owner_report_summary').length;
    expect(n).toBe(initial + 1);
    fireEvent.change(b, { target: { value: '2026-10-01' } });
    await screen.findByText('Конец периода раньше начала.');
    expect(fake.rpcCalls('owner_report_summary').length).toBe(n);
  });
});
