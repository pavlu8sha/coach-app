import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { fake } from '../test/fakeSupabase';
import OwnerDirections from './OwnerDirections';
import { tbilisiToday as today } from './OwnerExpenses';

// Условия приемки: docs/acceptance/owner-finance-269-directions-2026-12-11.md (Н1–Н7)
const data = (over: Record<string, unknown> = {}) => ({
  received_total: 1300, expenses_total: 340, expenses_direct: 90, expenses_general: 250,
  directions: [
    { source: 'subscription', kind: null, received: 900, direct_expense: null },
    { source: 'camp', kind: null, received: 250, direct_expense: 60 },
    { source: 'service', kind: 'event', received: 150, direct_expense: 30 },
  ],
  items: [
    { kind: 'event', id: 'e1', name: 'Пикник', received: 150, direct_expense: 30, result: 120 },
    { kind: 'camp', id: 'c1', name: 'Зимний сбор', received: 250, direct_expense: 60, result: 190 },
  ],
  branches: [{ location: 'Red Garden', received: 500 }, { location: 'red garden ', received: 100 }, { location: null, received: 700 }],
  expenses_by_location: [{ location: 'Isani', total: 200 }, { location: null, total: 140 }],
  ...over,
});
const open = () => render(<NavProvider initial="x"><NavRoot root="x"><OwnerDirections /></NavRoot></NavProvider>);

describe('Экран «Результат по направлениям» владельца', () => {
  it('Н2: один вызов owner_direction_report с датами месяца, без клуба и пользователя', async () => {
    fake.rpc.owner_direction_report = () => data();
    open();
    await screen.findByText('Направления');
    expect(fake.rpcCalls('owner_direction_report')).toHaveLength(1);
    const a = fake.rpcCalls('owner_direction_report')[0] as Record<string, unknown>;
    expect(a.p_from).toBe(today().slice(0, 8) + '01');
    expect(Object.keys(a).some(k => /club|user|owner/i.test(k))).toBe(false);
  });

  it('Н1: прямой результат только у сборов и мероприятий; у абонементов только «Получено»', async () => {
    fake.rpc.owner_direction_report = () => data();
    open();
    await screen.findByText('Абонементы');
    expect(screen.getByText(/Получено\. Прямых расходов у направления нет/)).toBeTruthy();
    expect(screen.getByText('Получено 250 ₾ · прямые расходы 60 ₾')).toBeTruthy();
    expect(screen.getByText('Получено 150 ₾ · прямые расходы 30 ₾')).toBeTruthy();
    expect(screen.getAllByText('Прямой результат')).toHaveLength(2);
    expect(screen.getByText('Общие расходы клуба (не распределяются)')).toBeTruthy();
    expect(screen.queryByText(/прибыль филиала:/i)).toBeNull();
  });

  it('Н1: список мероприятий и сборов с результатом', async () => {
    fake.rpc.owner_direction_report = () => data();
    open();
    await screen.findByText('Пикник');
    expect(screen.getByText('Зимний сбор')).toBeTruthy();
    expect(screen.getByText('Мероприятие · получено 150 ₾ · прямые расходы 30 ₾')).toBeTruthy();
  });

  it('Н1: филиалы складываются по каноническому названию, без филиала отдельной строкой', async () => {
    fake.rpc.owner_direction_report = () => data();
    open();
    await screen.findByText('Филиалы: получено');
    expect(screen.getAllByText('Red Garden')).toHaveLength(1);
    expect(screen.getByText('600 ₾')).toBeTruthy();
    expect(screen.getByText('Филиал не определен')).toBeTruthy();
    expect(screen.getByText('Расходы без филиала')).toBeTruthy();
    expect(screen.getByText('Isani')).toBeTruthy();
  });

  it('Н7: пустой период — «За период данных нет»', async () => {
    fake.rpc.owner_direction_report = () => data({ directions: [], items: [], expenses_total: 0, expenses_direct: 0, expenses_general: 0, branches: [], expenses_by_location: [] });
    open();
    expect(await screen.findByText('За период данных нет')).toBeTruthy();
  });

  it('Н2: при сбое только ошибка, без сумм', async () => {
    fake.rpc.owner_direction_report = () => ({ data: null, error: { message: 'network' } });
    const { container } = open();
    await screen.findByRole('alert');
    expect(container.textContent).not.toMatch(/₾/);
  });

  it('Н1: запрет сервера — «Нет доступа»', async () => {
    fake.rpc.owner_direction_report = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    open();
    expect(await screen.findByText('Нет доступа к этому разделу.')).toBeTruthy();
  });

  it('Н7: произвольный период отправляет выбранные даты; конец раньше начала запрос не шлет', async () => {
    fake.rpc.owner_direction_report = () => data();
    const { container } = open();
    await screen.findByText('Направления');
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    const [a, b] = Array.from(container.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    fireEvent.change(a, { target: { value: '2026-10-05' } });
    fireEvent.change(b, { target: { value: '2026-11-20' } });
    await waitFor(() => expect((fake.rpcCalls('owner_direction_report').at(-1) as Record<string, unknown>).p_to).toBe('2026-11-20'));
    const n = fake.rpcCalls('owner_direction_report').length;
    fireEvent.change(b, { target: { value: '2026-10-01' } });
    await screen.findByText('Конец периода раньше начала.');
    expect(fake.rpcCalls('owner_direction_report').length).toBe(n);
  });

  it('Н3: деньги и начисления не смешиваются: подпись про начисленный доход', async () => {
    fake.rpc.owner_direction_report = () => data();
    open();
    expect(await screen.findByText(/Начисленный доход здесь не показывается/)).toBeTruthy();
  });
});
