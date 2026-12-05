import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { resetOwnerAccess } from '../lib/ownerAccess';
import { fake } from '../test/fakeSupabase';
import AdminSection from './AdminSection';
import More from './More';
import OwnerSalaries from './OwnerSalaries';
import { tbilisiToday as today } from './OwnerExpenses';

// Условия приёмки: docs/acceptance/owner-finance-269-salaries-2026-12-05.md (З11–З14)
const row = (staff: string, accrued: number, paid: number, balance: number) => ({ staff, accrued, paid, balance });
const acc = (id: string, over: Record<string, unknown> = {}) => ({ id, staff: 'Иванов Иван', period: today().slice(0, 8) + '01', kind: 'fixed', amount: 400, basis: 'Административная работа', voided: false, void_reason: null, ...over });
const pay = (id: string, over: Record<string, unknown> = {}) => ({ id, staff: 'Иванов Иван', paid_on: today(), amount: 700, method: 'Перевод', period: today().slice(0, 8) + '01', comment: 'за месяц', voided: false, void_reason: null, ...over });
const setup = (rows = [row('Иванов Иван', 1325, 700, 625), row('Петров Пётр', 0, 500, -500)]) => {
  fake.rpc.owner_salary_summary = () => ({ rows, totals: { accrued: rows.reduce((s, r) => s + r.accrued, 0), paid: rows.reduce((s, r) => s + r.paid, 0), balance: rows.reduce((s, r) => s + r.balance, 0) } });
  fake.rpc.owner_salary_staff = () => ['Иванов Иван', 'Петров Пётр'];
  fake.rpc.owner_salary_detail = (a: { p_staff: string }) => ({
    staff: a.p_staff, accrued: 1325, paid: 700, balance: 625,
    accruals: [acc('a1'), acc('a2', { kind: 'training', amount: 975, basis: '39 тренировок по 25' }), acc('a3', { kind: 'bonus', amount: 10, basis: 'ошибочная', voided: true, void_reason: 'внесено не туда' })],
    payments: [pay('p1')],
  });
};
const open = () => render(<NavProvider initial="x"><NavRoot root="x"><OwnerSalaries /></NavRoot></NavProvider>);

describe('Экран «Зарплаты» владельца', () => {
  it('З11: пока данные грузятся, нулей и пустого списка нет', async () => {
    fake.hang = true;
    const { container } = open();
    await new Promise(r => setTimeout(r, 30));
    expect(container.querySelector('h1')?.textContent).toBe('Зарплаты');
    expect(container.textContent).not.toMatch(/0 ₾|нет/i);
  });

  it('З11: запрашивает текущий месяц без клуба и пользователя, показывает итоги и строки сотрудников', async () => {
    setup();
    open();
    await screen.findByText('Сотрудники');
    const from = today().slice(0, 8) + '01';
    const a = fake.rpcCalls('owner_salary_summary')[0];
    expect(a).toEqual({ p_from: from, p_to: from });
    for (const x of [...fake.rpcCalls('owner_salary_summary'), ...fake.rpcCalls('owner_salary_staff')]) expect(Object.keys(x ?? {}).some(k => /club|user|owner/i.test(k))).toBe(false);
    expect(screen.getByText('Иванов Иван')).toBeTruthy();
    expect(screen.getByText('Петров Пётр')).toBeTruthy();
    expect(screen.getByText('К выплате 625 ₾')).toBeTruthy();
    expect(screen.getByText('Переплачено 500 ₾')).toBeTruthy();
  });

  it('З11: нет записей за месяц — «Начислений и выплат нет», без нулевых строк', async () => {
    setup([]);
    open();
    await screen.findByText('Начислений и выплат нет');
  });

  it('З11: ошибка загрузки показывается текстом и не выдаётся за ноль', async () => {
    fake.rpc.owner_salary_summary = () => ({ data: null, error: { message: 'network' } });
    fake.rpc.owner_salary_staff = () => [];
    const { container } = open();
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    expect(container.textContent).not.toMatch(/Начислено|0 ₾/);
  });

  it('З12: сотрудник раскрывается, видны начисления, выплаты и отменённая запись с причиной', async () => {
    setup();
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByText('Иванов Иван'));
    await screen.findByText('Административная работа');
    const d = fake.rpcCalls('owner_salary_detail')[0];
    expect(d).toMatchObject({ p_staff: 'Иванов Иван' });
    expect(screen.getByText('За тренировки')).toBeTruthy();
    expect(screen.getByText(/Причина: внесено не туда/)).toBeTruthy();
    expect(screen.getByText(/Перевод · за .*· за месяц/)).toBeTruthy();
    // у отменённого кнопки «Отменить» нет
    expect(screen.queryByRole('button', { name: /Отменить начисление Премия/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Отменить начисление Фиксированная оплата/ })).toBeTruthy();
  });

  it('З12: «Начислить» требует сумму и основание, уходит в owner_salary_accrual_add', async () => {
    setup();
    fake.rpc.owner_salary_accrual_add = () => acc('a9');
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    const go = screen.getByRole('button', { name: 'Сохранить начисление' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Иванов Иван' } });
    fireEvent.change(screen.getByLabelText('Вид'), { target: { value: 'training' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '975' } });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Основание'), { target: { value: '39 тренировок по 25' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_salary_accrual_add')).toHaveLength(1));
    expect(fake.rpcCalls('owner_salary_accrual_add')[0]).toEqual({ p_staff: 'Иванов Иван', p_period: today().slice(0, 8) + '01', p_kind: 'training', p_amount: 975, p_basis: '39 тренировок по 25' });
  });

  it('З12: корректировка принимает отрицательную сумму, ноль — нет', async () => {
    setup();
    fake.rpc.owner_salary_accrual_add = () => acc('a9');
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Иванов Иван' } });
    fireEvent.change(screen.getByLabelText('Вид'), { target: { value: 'correction' } });
    fireEvent.change(screen.getByLabelText('Основание'), { target: { value: 'Пересчёт' } });
    const go = screen.getByRole('button', { name: 'Сохранить начисление' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '0' } });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '-50' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_salary_accrual_add')[0]).toMatchObject({ p_kind: 'correction', p_amount: -50 }));
  });

  it('З12: «Выплатить» уходит в owner_salary_payment_add, аванс без месяца', async () => {
    setup();
    fake.rpc.owner_salary_payment_add = () => pay('p9');
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Выплатить' }));
    const go = screen.getByRole('button', { name: 'Сохранить выплату' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Петров Пётр' } });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Наличные' } });
    fireEvent.change(screen.getByLabelText('За месяц'), { target: { value: '' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_salary_payment_add')).toHaveLength(1));
    expect(fake.rpcCalls('owner_salary_payment_add')[0]).toEqual({ p_staff: 'Петров Пётр', p_paid_on: today(), p_amount: 500, p_method: 'Наличные', p_period: null, p_comment: null });
  });

  it('З12: отмена требует причину и вызывает owner_salary_accrual_void / owner_salary_payment_void', async () => {
    setup();
    fake.rpc.owner_salary_accrual_void = () => acc('a1', { voided: true });
    fake.rpc.owner_salary_payment_void = () => pay('p1', { voided: true });
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByText('Иванов Иван'));
    await screen.findByText('Административная работа');
    fireEvent.click(screen.getByRole('button', { name: /Отменить начисление Фиксированная оплата/ }));
    const go = screen.getByRole('button', { name: 'Подтвердить отмену' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: 'ошибка' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_salary_accrual_void')[0]).toEqual({ p_id: 'a1', p_reason: 'ошибка' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Подтвердить отмену' })).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: /Отменить выплату/ }));
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: 'дубль' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отмену' }));
    await waitFor(() => expect(fake.rpcCalls('owner_salary_payment_void')[0]).toEqual({ p_id: 'p1', p_reason: 'дубль' }));
  });

  it('З12: понятный текст на ошибку сервера в форме', async () => {
    setup();
    fake.rpc.owner_salary_accrual_add = () => ({ data: null, error: { message: 'bad basis' } });
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Иванов Иван' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Основание'), { target: { value: 'х' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить начисление' }));
    await screen.findByText('Основание обязательно (до 500 символов).');
  });

  it('З13: отказ сервера (не владелец) — только «Нет доступа», без сумм', async () => {
    fake.rpc.owner_salary_summary = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    fake.rpc.owner_salary_staff = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    const { container } = open();
    await screen.findByText('Нет доступа к этому разделу.');
    expect(container.textContent).not.toMatch(/₾/);
  });

  it('З13: смена месяца запрашивает новый месяц и сбрасывает выбранного сотрудника', async () => {
    setup();
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByText('Иванов Иван'));
    await screen.findByText('Административная работа');
    const sel = screen.getByLabelText('Месяц') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: sel.options[1].value } });
    await waitFor(() => expect(fake.rpcCalls('owner_salary_summary').some(a => a.p_from === sel.options[1].value)).toBe(true));
    await waitFor(() => expect(screen.queryByText('Административная работа')).toBeNull());
  });

  it('З13: пункт «Зарплаты» в «Ещё» виден владельцу и не виден остальным', async () => {
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['c1'] });
    const r = render(<NavProvider initial="x"><NavRoot root="x"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await screen.findByText('Зарплаты');
    r.unmount();
    fake.reset();
    resetOwnerAccess();
    fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
    render(<NavProvider initial="x"><NavRoot root="x"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await waitFor(() => expect(fake.rpcCalls('owner_me')).toHaveLength(1));
    expect(screen.queryByText('Зарплаты')).toBeNull();
  });

  it('З13: раздел owner-salaries открывается через AdminSection', async () => {
    setup();
    render(<NavProvider initial="x"><NavRoot root="x"><AdminSection id="owner-salaries" groups={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await screen.findByText('Сотрудники');
  });
});
