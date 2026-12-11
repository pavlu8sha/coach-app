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
    expect(fake.rpcCalls('owner_salary_accrual_add')[0]).toEqual({ p_staff: 'Иванов Иван', p_period: today().slice(0, 8) + '01', p_kind: 'training', p_amount: 975, p_basis: '39 тренировок по 25', p_request: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) });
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
    expect(go.disabled).toBe(true);
    expect(screen.getByText('Чтобы сохранить выплату, укажите сотрудника и сумму больше нуля.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Петров Пётр' } });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Наличные' } });
    fireEvent.change(screen.getByLabelText('За месяц'), { target: { value: '' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_salary_payment_add')).toHaveLength(1));
    expect(fake.rpcCalls('owner_salary_payment_add')[0]).toEqual({ p_staff: 'Петров Пётр', p_paid_on: today(), p_amount: 500, p_method: 'Наличные', p_period: null, p_comment: null, p_request: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) });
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
  // Условия приёмки 2б-2: docs/acceptance/owner-finance-269-salary-calc-2026-12-06.md (В11)
  const calcData = () => ({
    month: today().slice(0, 8) + '01',
    rows: [{ staff: 'Иванов Иван', trainings: 3, matches: 1, amount: 110, done: 0 }, { staff: 'Сидоров Сидор', trainings: 0, matches: 0, amount: 0, done: 2 }],
    totals: { trainings: 3, matches: 1, amount: 110, done: 2 },
    exceptions: [{ source: 'training', work_date: '2026-11-05', staff: 'Петров Пётр', title: 'U12 · Групповая', reason: 'no_rate' }],
  });

  it('В11: «Расчёт за месяц» показывает предпросмотр и исключения, ничего не создавая', async () => {
    setup();
    fake.rpc.owner_salary_calc_preview = () => calcData();
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Расчёт за месяц' }));
    await screen.findByText('Тренировок 3 · матчей 1');
    expect(fake.rpcCalls('owner_salary_calc_preview')[0]).toEqual({ p_month: today().slice(0, 8) + '01' });
    expect(fake.rpcCalls('owner_salary_calc_apply')).toHaveLength(0);
    expect(screen.queryByText('Сидоров Сидор')).toBeNull();
    expect(screen.getByText(/Нет ставки на дату 05\.11\.2026/)).toBeTruthy();
    expect(screen.getByText('Тренировка: U12 · Групповая')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Создать начисления на 110 ₾' })).toBeTruthy();
  });

  it('В11: пока считается, нулей нет; ошибка предпросмотра текстом', async () => {
    setup();
    fake.rpc.owner_salary_calc_preview = () => ({ data: null, error: { message: 'network' } });
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Расчёт за месяц' }));
    await screen.findAllByText('Нет связи. Попробуйте ещё раз.');
    expect(screen.queryByRole('button', { name: /Создать начисления/ })).toBeNull();
  });

  it('В11: «Создать начисления» вызывает owner_salary_calc_apply и показывает результат', async () => {
    setup();
    let applied = false;
    fake.rpc.owner_salary_calc_preview = () => (applied ? { ...calcData(), rows: [], totals: { trainings: 0, matches: 0, amount: 0, done: 4 } } : calcData());
    fake.rpc.owner_salary_calc_apply = () => { applied = true; return { created: 4, amount: 110 }; };
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Расчёт за месяц' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Создать начисления на 110 ₾' }));
    await screen.findByText('Создано начислений: 4 на 110 ₾.');
    expect(fake.rpcCalls('owner_salary_calc_apply')[0]).toEqual({ p_month: today().slice(0, 8) + '01' });
    await screen.findByText('Новых начислений нет.');
    expect((screen.getByRole('button', { name: /Создать начисления/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('В11: смена месяца закрывает расчёт', async () => {
    setup();
    fake.rpc.owner_salary_calc_preview = () => calcData();
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Расчёт за месяц' }));
    await screen.findByText('Тренировок 3 · матчей 1');
    const sel = screen.getByLabelText('Месяц') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: sel.options[1].value } });
    await waitFor(() => expect(screen.queryByText('Тренировок 3 · матчей 1')).toBeNull());
  });

  // Условия: docs/acceptance/owner-finance-269-salary-close-2026-12-10.md (Г9–Г12)
  const closePrev = (over: Record<string, unknown> = {}) => ({ month: '', closed: false, can_close: true, unaccrued_count: 0, total: 60, rows: [{ staff: 'Иванов Иван', count: 2, accrued: 60 }], closed_at: null, ...over });
  const prevMonth = () => { const [y, m] = today().split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); };
  const toPrev = async () => {
    await screen.findByText('Сотрудники');
    const sel = screen.getByLabelText('Месяц') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: prevMonth() } });
    await screen.findByText('Сотрудники');
  };

  it('Г9: текущий месяц ещё идёт — кнопки «Закрыть месяц» нет', async () => {
    setup();
    open();
    await screen.findByText('Сотрудники');
    expect(screen.queryByRole('button', { name: 'Закрыть месяц' })).toBeNull();
  });

  it('Г9: закрытие прошлого месяца: предпросмотр, подтверждение невыполненных фактов, вызов owner_salary_close', async () => {
    setup();
    fake.rpc.owner_salary_close_preview = () => closePrev({ unaccrued_count: 2 });
    const done = { period: prevMonth(), closed_at: '2026-12-10T08:00:00+00:00', total: 60, count: 2, unaccrued_count: 2 };
    fake.rpc.owner_salary_close = () => { fake.rpc.owner_salary_closes = () => [done]; return done; };
    open();
    await toPrev();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть месяц' }));
    await screen.findByText('Итого начислено 60 ₾');
    expect(fake.rpcCalls('owner_salary_close_preview')[0]).toEqual({ p_month: prevMonth() });
    const go = screen.getAllByRole('button', { name: 'Закрыть месяц' }).pop() as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_salary_close')[0]).toEqual({ p_month: prevMonth(), p_ack: true }));
    await screen.findByText(/Месяц закрыт 10\.12/);
    expect(screen.queryByRole('button', { name: 'Начислить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Расчёт за месяц' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Выплатить' })).toBeTruthy();
  });

  it('Г10: закрытый месяц: нет «Начислить», «Расчёт», «Отменить начисление», «Выплатить» есть', async () => {
    setup();
    fake.rpc.owner_salary_closes = () => [{ period: prevMonth(), closed_at: '2026-12-02T08:00:00+00:00', closed_by_name: 'Павел', total: 60, count: 2, unaccrued_count: 0 }];
    open();
    await toPrev();
    await screen.findByText(/Месяц закрыт 02\.12\.2026, закрыл\(а\): Павел/);
    expect(screen.queryByRole('button', { name: 'Начислить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Закрыть месяц' })).toBeNull();
    fireEvent.click(screen.getByText('Иванов Иван'));
    await screen.findByText('Начисления');
    expect(screen.queryByRole('button', { name: /Отменить начисление/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Выплатить' })).toBeTruthy();
  });

  it('Г11: ошибка закрытия показывается текстом, месяц остаётся открытым', async () => {
    setup();
    fake.rpc.owner_salary_close_preview = () => closePrev();
    fake.rpc.owner_salary_close = () => ({ data: null, error: { message: 'already closed' } });
    open();
    await toPrev();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть месяц' }));
    await screen.findByText('Итого начислено 60 ₾');
    fireEvent.click(screen.getAllByRole('button', { name: 'Закрыть месяц' }).pop() as HTMLElement);
    await screen.findByText('Месяц уже закрыт: обновите экран.');
    expect(screen.getByRole('button', { name: 'Начислить' })).toBeTruthy();
  });

  it('Г12: сбой списка закрытий не прячет экран', async () => {
    setup();
    fake.rpc.owner_salary_closes = () => ({ data: null, error: { message: 'network' } });
    open();
    await screen.findByText('Сотрудники');
    expect(screen.getByRole('button', { name: 'Начислить' })).toBeTruthy();
  });
  // #1023 (0278): ключ операции переживает ошибку и повтор, сбрасывается после успеха
  it('#1023: начисление после ошибки связи повторяется с тем же ключом, после успеха следующее получает новый', async () => {
    setup();
    let n = 0;
    fake.rpc.owner_salary_accrual_add = () => (++n === 1 ? { data: null, error: { message: 'network' } } : { ...acc('a9'), duplicate: n === 2 });
    open();
    await screen.findByText('Сотрудники');
    const fill = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
      fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Иванов Иван' } });
      fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '975' } });
      fireEvent.change(screen.getByLabelText('Основание'), { target: { value: 'оклад' } });
    };
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить начисление' }));
    await waitFor(() => expect(fake.rpcCalls('owner_salary_accrual_add')).toHaveLength(1));
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить начисление' }));
    await waitFor(() => expect(fake.rpcCalls('owner_salary_accrual_add')).toHaveLength(2));
    const [first, second] = fake.rpcCalls('owner_salary_accrual_add');
    expect(second.p_request).toBe(first.p_request);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Сохранить начисление' })).toBeNull());
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить начисление' }));
    await waitFor(() => expect(fake.rpcCalls('owner_salary_accrual_add')).toHaveLength(3));
    expect(fake.rpcCalls('owner_salary_accrual_add')[2].p_request).not.toBe(first.p_request);
  });

  it('#1023: выплата после ошибки повторяется с тем же ключом, изменённые данные получают новый', async () => {
    setup();
    let n = 0;
    fake.rpc.owner_salary_payment_add = () => (++n <= 2 ? { data: null, error: { message: 'network' } } : pay('p9'));
    open();
    await screen.findByText('Сотрудники');
    fireEvent.click(screen.getByRole('button', { name: 'Выплатить' }));
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Петров Пётр' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '500' } });
    const go = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить выплату' }));
    go();
    await waitFor(() => expect(fake.rpcCalls('owner_salary_payment_add')).toHaveLength(1));
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    go();
    await waitFor(() => expect(fake.rpcCalls('owner_salary_payment_add')).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '600' } });
    go();
    await waitFor(() => expect(fake.rpcCalls('owner_salary_payment_add')).toHaveLength(3));
    const [a, b, c] = fake.rpcCalls('owner_salary_payment_add');
    expect(b.p_request).toBe(a.p_request);
    expect(c.p_request).not.toBe(a.p_request);
    expect(c.p_amount).toBe(600);
  });
});
