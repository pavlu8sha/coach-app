import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { fake } from '../test/fakeSupabase';
import OwnerBudget from './OwnerBudget';
import OwnerDirections from './OwnerDirections';
import OwnerOtherIncome from './OwnerOtherIncome';
import OwnerReport from './OwnerReport';

// Условия приемки: docs/acceptance/owner-finance-269-other-income-2026-12-11.md (П1–П7)
const list = (over: Record<string, unknown> = {}) => ({
  total_sum: 300,
  items: [
    { id: 'o1', received_on: '2026-12-10', amount: 300, source: 'Спонсор Альфа', method: 'Перевод', comment: 'на кубок', target_name: 'Пикник', voided: false, void_reason: null },
    { id: 'o2', received_on: '2026-12-09', amount: 50, source: 'Ошибка', method: null, comment: null, target_name: null, voided: true, void_reason: 'дубль' },
  ],
  ...over,
});
const open = (el = <OwnerOtherIncome />) => render(<NavProvider initial="x"><NavRoot root="x">{el}</NavRoot></NavProvider>);

describe('Экран «Прочие поступления» владельца', () => {
  it('П1: один вызов списка без клуба и пользователя; итог, цель и отмененная запись', async () => {
    fake.rpc.owner_other_income_list = () => list();
    open();
    await screen.findByText('Спонсор Альфа');
    const a = fake.rpcCalls('owner_other_income_list')[0] as Record<string, unknown>;
    expect(Object.keys(a).some(k => /club|user|owner/i.test(k))).toBe(false);
    expect(screen.getByText('Итого за месяц')).toBeTruthy();
    expect(screen.getByText(/Пикник/)).toBeTruthy();
    expect(screen.getByText('Отменено: дубль')).toBeTruthy();
    expect(screen.getAllByText('Отменить')).toHaveLength(1);
  });

  it('П2: новое поступление отправляется без привязки; список обновляется', async () => {
    fake.rpc.owner_other_income_list = () => list();
    fake.rpc.owner_other_income_add = () => ({ data: {}, error: null });
    open();
    await screen.findByText('Спонсор Альфа');
    fireEvent.click(screen.getByText('Внести поступление'));
    fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Друг клуба' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '100,5' } });
    fireEvent.click(screen.getAllByText('Внести поступление').pop()!);
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(1));
    const a = fake.rpcCalls('owner_other_income_add')[0] as Record<string, unknown>;
    expect(a).toMatchObject({ p_amount: 100.5, p_source: 'Друг клуба', p_kind: null, p_target: null, p_line: null });
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_list').length).toBeGreaterThan(1));
  });

  it('П2: два быстрых нажатия в одном кадре вносят поступление один раз (журнал)', async () => {
    fake.rpc.owner_other_income_list = () => list();
    fake.rpc.owner_other_income_add = () => ({ data: {}, error: null });
    open();
    await screen.findByText('Спонсор Альфа');
    fireEvent.click(screen.getByText('Внести поступление'));
    fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Двойной тап' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '10' } });
    const btn = screen.getAllByText('Внести поступление').pop()!;
    act(() => { btn.click(); btn.click(); });
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add').length).toBeGreaterThan(0));
    expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(1);
  });

  it('П2: два быстрых нажатия в карточке «Бюджет» вносят поступление один раз', async () => {
    fake.rpc.owner_event_budget = () => ({ has_budget: false, planned_income: 0, planned_expense: 0, fact_income: 0, fact_expense: 0, fact_expense_no_line: 0, result_plan: 0, result_fact: 0, lines: [], expenses: [] });
    fake.rpc.owner_other_income_add = () => ({ data: {}, error: null });
    render(<OwnerBudget kind="event" id="ev1" />);
    await screen.findByText('Прочее поступление');
    fireEvent.click(screen.getByText('Прочее поступление'));
    fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Двойной тап' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '10' } });
    const btn = screen.getByText('Внести поступление');
    act(() => { btn.click(); btn.click(); });
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add').length).toBeGreaterThan(0));
    expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(1);
  });

  it('П1: ошибка сервера показывается понятным текстом', async () => {
    fake.rpc.owner_other_income_list = () => list();
    fake.rpc.owner_other_income_add = () => ({ data: null, error: { message: 'bad amount' } });
    open();
    await screen.findByText('Спонсор Альфа');
    fireEvent.click(screen.getByText('Внести поступление'));
    fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'X' } });
    fireEvent.click(screen.getAllByText('Внести поступление').pop()!);
    await screen.findByText('Сумма должна быть больше нуля и не больше 10 000 000.');
  });

  it('П1: отмена требует причину и вызывает owner_other_income_void', async () => {
    fake.rpc.owner_other_income_list = () => list();
    fake.rpc.owner_other_income_void = () => ({ data: {}, error: null });
    open();
    await screen.findByText('Спонсор Альфа');
    fireEvent.click(screen.getByText('Отменить'));
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: 'ошибочно' } });
    fireEvent.click(screen.getByText('Отменить поступление'));
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_void')).toHaveLength(1));
    expect(fake.rpcCalls('owner_other_income_void')[0]).toEqual({ p_id: 'o1', p_reason: 'ошибочно' });
  });

  it('П1: без доступа только отказ', async () => {
    fake.rpc.owner_other_income_list = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    open();
    await screen.findByText('Нет доступа к этому разделу.');
  });

  it('П3: «Итоги за период» показывают строку прочих поступлений отдельно', async () => {
    fake.rpc.owner_report_summary = () => ({ received: 300, other_income: 480, expenses: 140, salary_paid: 0, salary_accrued: 0, salary_balance_end: 0, expenses_by_category: [], sources_complete: true, net: 640 });
    open(<OwnerReport />);
    await screen.findByText('Прочие поступления');
    expect(screen.getByText('Получено плюс прочие поступления минус расходы минус выплачено')).toBeTruthy();
  });

  it('П3: без прочих поступлений строки нет (старый ответ сервера тоже работает)', async () => {
    fake.rpc.owner_report_summary = () => ({ received: 300, expenses: 140, salary_paid: 0, salary_accrued: 0, salary_balance_end: 0, expenses_by_category: [], sources_complete: false, net: null });
    open(<OwnerReport />);
    await screen.findByText('Получено');
    expect(screen.queryByText('Прочие поступления')).toBeNull();
  });

  it('П4: направления: строка прочих и прочие у позиции', async () => {
    fake.rpc.owner_direction_report = () => ({
      received_total: 150, other_income_total: 380, other_income_unlinked: 80, expenses_total: 40, expenses_direct: 40, expenses_general: 0,
      directions: [{ source: 'service', kind: 'event', received: 150, direct_expense: 40 }],
      items: [{ kind: 'event', id: 'e1', name: 'Пикник', received: 150, other_income: 300, direct_expense: 40, result: 410 }],
      branches: [], expenses_by_location: [],
    });
    open(<OwnerDirections />);
    await screen.findByText('Прочие поступления');
    expect(screen.getByText(/без привязки к мероприятию или сбору 80 ₾/)).toBeTruthy();
    expect(screen.getByText(/прочие 300 ₾/)).toBeTruthy();
  });

  it('П5: из карточки «Бюджет» поступление привязывается к цели и строке дохода', async () => {
    fake.rpc.owner_event_budget = () => ({
      has_budget: true, planned_income: 500, planned_expense: 0, fact_income: 150, fact_expense: 0, fact_expense_no_line: 0, fact_other_income: 300,
      result_plan: 500, result_fact: 450,
      lines: [{ id: 'l3', name: 'Спонсор', line_type: 'income', planned: 500, archived: false, fact: null, fact_other: 300 }],
      expenses: [], other_income: [{ id: 'o1', received_on: '2026-12-10', amount: 300, source: 'Альфа', comment: null, line_id: 'l3' }],
    });
    fake.rpc.owner_other_income_add = () => ({ data: {}, error: null });
    render(<OwnerBudget kind="event" id="ev1" />);
    await screen.findByText('Строки бюджета');
    expect(screen.getAllByText('Прочие поступления').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Прочее поступление'));
    fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Бета' } });
    fireEvent.change(screen.getByLabelText('Строка дохода'), { target: { value: 'l3' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '70' } });
    fireEvent.click(screen.getByText('Внести поступление'));
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(1));
    expect(fake.rpcCalls('owner_other_income_add')[0]).toMatchObject({ p_kind: 'event', p_target: 'ev1', p_line: 'l3', p_amount: 70, p_source: 'Бета' });
  });
  it('#1023: поступление уходит с ключом; повтор после ошибки связи с тем же, после успеха следующее с новым', async () => {
    fake.rpc.owner_other_income_list = () => list();
    let n = 0;
    fake.rpc.owner_other_income_add = () => (++n === 1 ? { data: null, error: { message: 'network' } } : { data: { duplicate: n === 2 }, error: null });
    open();
    await screen.findByText('Спонсор Альфа');
    const fill = () => {
      fireEvent.click(screen.getByText('Внести поступление'));
      fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Друг клуба' } });
      fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '100' } });
    };
    fill();
    fireEvent.click(screen.getAllByText('Внести поступление').pop()!);
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(1));
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    fireEvent.click(screen.getAllByText('Внести поступление').pop()!);
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('owner_other_income_add');
    expect(a.p_request).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.p_request).toBe(a.p_request);
    await waitFor(() => expect(screen.queryByLabelText('Источник')).toBeNull());
    fill();
    fireEvent.click(screen.getAllByText('Внести поступление').pop()!);
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(3));
    expect(fake.rpcCalls('owner_other_income_add')[2].p_request).not.toBe(a.p_request);
  });

  it('#1023: в карточке «Бюджет» поступление тоже уходит с ключом, повтор после ошибки с тем же', async () => {
    fake.rpc.owner_event_budget = () => ({ has_budget: false, planned_income: 0, planned_expense: 0, fact_income: 0, fact_expense: 0, fact_expense_no_line: 0, result_plan: 0, result_fact: 0, lines: [], expenses: [] });
    let n = 0;
    fake.rpc.owner_other_income_add = () => (++n === 1 ? { data: null, error: { message: 'network' } } : { data: {}, error: null });
    render(<OwnerBudget kind="event" id="ev1" />);
    await screen.findByText('Прочее поступление');
    fireEvent.click(screen.getByText('Прочее поступление'));
    fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Спонсор' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '10' } });
    fireEvent.click(screen.getByText('Внести поступление'));
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(1));
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    fireEvent.click(screen.getByText('Внести поступление'));
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_add')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('owner_other_income_add');
    expect(a.p_request).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.p_request).toBe(a.p_request);
  });
});
