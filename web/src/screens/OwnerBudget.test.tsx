import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Camps from './Camps';
import OwnerBudget from './OwnerBudget';

// Условия приемки: docs/acceptance/owner-finance-269-event-budget-2026-12-10.md (Б1–Б9)
const card = (over: Record<string, unknown> = {}) => ({
  has_budget: true, planned_income: 500, planned_expense: 180, fact_income: 150, fact_expense: 95, fact_expense_no_line: 25,
  result_plan: 320, result_fact: 55,
  lines: [
    { id: 'l1', name: 'Аренда поля', line_type: 'expense', planned: 100, archived: false, fact: 70 },
    { id: 'l2', name: 'Питание', line_type: 'expense', planned: 80, archived: false, fact: 0 },
    { id: 'l3', name: 'Взносы', line_type: 'income', planned: 500, archived: false, fact: null },
  ],
  expenses: [{ id: 'e1', spent_on: '2026-12-05', amount: 40, category_name: 'Аренда', comment: null, line_id: 'l1' }],
  ...over,
});
const open = () => render(<OwnerBudget kind="event" id="ev1" />);

describe('Карточка «Бюджет» мероприятия (владелец)', () => {
  it('Б8: один вызов owner_event_budget без клуба и пользователя; план, факт и отклонения', async () => {
    fake.rpc.owner_event_budget = () => card();
    open();
    await screen.findByText('Строки бюджета');
    const a = fake.rpcCalls('owner_event_budget')[0] as Record<string, unknown>;
    expect(a).toEqual({ p_kind: 'event', p_id: 'ev1' });
    expect(screen.getByText('Результат без общих расходов клуба')).toBeTruthy();
    expect(screen.getByText(/План 180 ₾ · факт 95 ₾/)).toBeTruthy();
    expect(screen.getByText('экономия 85 ₾')).toBeTruthy();
    expect(screen.getByText('экономия 30 ₾')).toBeTruthy();
    expect(screen.getByText('Без статьи')).toBeTruthy();
  });

  it('Б6: без бюджета объяснение, факт показан, ничего не блокируется', async () => {
    fake.rpc.owner_event_budget = () => card({ has_budget: false, lines: [], expenses: [], fact_expense_no_line: 0 });
    open();
    await screen.findByText(/Бюджет не составлен/);
    expect(screen.getByText('Взносы участников')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Добавить строку бюджета' })).toBeTruthy();
  });

  it('Б8: при сбое только ошибка, без сумм', async () => {
    fake.rpc.owner_event_budget = () => ({ data: null, error: { message: 'network' } });
    const { container } = open();
    await screen.findByRole('alert');
    expect(container.textContent).not.toMatch(/₾/);
  });

  it('Б1: запрет сервера показывается как «Нет доступа»', async () => {
    fake.rpc.owner_event_budget = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    open();
    expect(await screen.findByText('Нет доступа к этому разделу.')).toBeTruthy();
  });

  it('Б2: строка добавляется через owner_budget_line_save', async () => {
    fake.rpc.owner_event_budget = () => card({ has_budget: false, lines: [], expenses: [], fact_expense_no_line: 0 });
    fake.rpc.owner_budget_line_save = () => ({ id: 'n1' });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить строку бюджета' }));
    fireEvent.change(screen.getByLabelText('Название строки'), { target: { value: 'Транспорт' } });
    fireEvent.change(screen.getByLabelText('Плановая сумма, ₾'), { target: { value: '45,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить строку' }));
    await waitFor(() => expect(fake.rpcCalls('owner_budget_line_save')).toHaveLength(1));
    expect(fake.rpcCalls('owner_budget_line_save')[0]).toEqual({ p_kind: 'event', p_target: 'ev1', p_id: null, p_name: 'Транспорт', p_type: 'expense', p_planned: 45.5 });
    await waitFor(() => expect(fake.rpcCalls('owner_event_budget').length).toBeGreaterThan(1));
  });

  it('Б2: ошибка сервера при сохранении строки показана текстом, форма остается', async () => {
    fake.rpc.owner_event_budget = () => card();
    fake.rpc.owner_budget_line_save = () => ({ data: null, error: { message: 'bad amount' } });
    open();
    fireEvent.click(await screen.findByText('Аренда поля'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить строку' }));
    expect(await screen.findByText(/не больше 10 000 000/)).toBeTruthy();
    expect(screen.getByLabelText('Название строки')).toBeTruthy();
  });

  it('Б4: новый расход уходит одним вызовом owner_event_expense_add со статьей', async () => {
    fake.rpc.owner_event_budget = () => card();
    fake.rpc.owner_expense_categories = () => [{ id: 'c1', name: 'Аренда', archived_at: null, expense_count: 0 }];
    fake.rpc.owner_event_expense_add = () => ({ id: 'x' });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Новый расход' }));
    await screen.findByRole('option', { name: 'Аренда' });
    fireEvent.change(screen.getByLabelText('Категория'), { target: { value: 'c1' } });
    fireEvent.change(screen.getByLabelText('Статья бюджета'), { target: { value: 'l2' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Внести расход' }));
    await waitFor(() => expect(fake.rpcCalls('owner_event_expense_add')).toHaveLength(1));
    const a = fake.rpcCalls('owner_event_expense_add')[0] as Record<string, unknown>;
    expect(a).toMatchObject({ p_kind: 'event', p_target: 'ev1', p_line: 'l2', p_category: 'c1', p_amount: 30, p_method: 'Наличные' });
  });

  it('Б3: привязка существующего расхода и снятие привязки', async () => {
    fake.rpc.owner_event_budget = () => card();
    fake.rpc.owner_budget_expense_candidates = () => [{ id: 'e9', spent_on: '2026-12-06', amount: 25, category_name: 'Мячи', comment: null }];
    fake.rpc.owner_expense_link = () => ({});
    fake.rpc.owner_expense_unlink = () => ({});
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Привязать расход' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Привязать' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_link')).toHaveLength(1));
    expect(fake.rpcCalls('owner_expense_link')[0]).toEqual({ p_expense: 'e9', p_kind: 'event', p_target: 'ev1', p_line: null });
    fireEvent.click(await screen.findByRole('button', { name: 'Снять' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_unlink')).toEqual([{ p_expense: 'e1' }]));
  });

  it('Б9: у сбора вкладка «Бюджет» есть только у владельца', async () => {
    fake.db.camps = [{ id: 'c1', club_id: '11111111-1111-4111-8111-111111111111', name: 'Зимний лагерь', location: null, starts_on: '2027-01-02', ends_on: '2027-01-09', booking_fee: 0, booking_deadline: null }];
    fake.db.camp_tariffs = []; fake.db.camp_participants = [];
    fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
    const { unmount } = render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    await screen.findByRole('tab', { name: 'Участники' });
    await waitFor(() => expect(fake.rpcCalls('owner_me').length).toBeGreaterThan(0));
    expect(screen.queryByRole('tab', { name: 'Бюджет' })).toBeNull();
    unmount();
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['11111111-1111-4111-8111-111111111111'] });
    fake.rpc.owner_event_budget = () => card();
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Бюджет' }));
    await screen.findByText('Строки бюджета');
    expect((fake.rpcCalls('owner_event_budget')[0] as Record<string, unknown>).p_kind).toBe('camp');
  });
});
