import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { resetOwnerAccess } from '../lib/ownerAccess';
import { fake } from '../test/fakeSupabase';
import AdminSection from './AdminSection';
import More from './More';
import OwnerPayRates from './OwnerPayRates';
import { tbilisiToday as today } from './OwnerExpenses';

// Условия приемки: docs/acceptance/owner-finance-269-salary-rates-2026-12-05.md (Б8, Б9)
const rate = (id: string, staff: string, kind: string, amount: number, valid_from: string, over: Record<string, unknown> = {}) =>
  ({ id, staff, kind, amount, valid_from, created_at: '2026-11-01T10:00:00Z', voided: false, voided_at: null, void_reason: null, current: false, ...over });
const LIST = [
  rate('r1', 'Иванов Иван', 'match', 40, '2026-09-01', { current: true }),
  rate('r2', 'Иванов Иван', 'training', 25, '2026-11-01', { current: true }),
  rate('r3', 'Иванов Иван', 'training', 20, '2026-09-01'),
  rate('r4', 'Иванов Иван', 'training', 99, '2026-10-01', { voided: true, void_reason: 'ошибся в сумме' }),
  rate('r5', 'Петров Петр', 'training', 30, '2026-10-15', { current: true }),
];
const setup = (list: unknown[] = LIST) => {
  fake.rpc.owner_pay_rates = () => list;
  fake.rpc.owner_salary_staff = () => ['Иванов Иван', 'Петров Петр'];
};
const open = () => render(<NavProvider initial="x"><NavRoot root="x"><OwnerPayRates /></NavRoot></NavProvider>);

describe('Экран «Ставки» владельца', () => {
  it('Б8: пока данные грузятся, нулей и пустого состояния нет', async () => {
    fake.hang = true;
    const { container } = open();
    await new Promise(r => setTimeout(r, 30));
    expect(container.querySelector('h1')?.textContent).toBe('Ставки');
    expect(container.textContent).not.toMatch(/0 ₾|нет/i);
  });

  it('Б8: сотрудники со ставками на сегодня; запрос без клуба и пользователя', async () => {
    setup();
    open();
    await screen.findByText('Иванов Иван');
    expect(fake.rpcCalls('owner_pay_rates')[0] ?? {}).toEqual({});
    expect(screen.getByText('Петров Петр')).toBeTruthy();
    expect(screen.getByText(/Тренировка 25 ₾ · матч 40 ₾/)).toBeTruthy();
    expect(screen.getByText(/Тренировка 30 ₾/)).toBeTruthy();
  });

  it('Б8: пустой список — «Ставок пока нет»', async () => {
    setup([]);
    open();
    await screen.findByText('Ставок пока нет');
  });

  it('Б8: ошибка загрузки текстом, без сумм', async () => {
    fake.rpc.owner_pay_rates = () => ({ data: null, error: { message: 'network' } });
    fake.rpc.owner_salary_staff = () => [];
    const { container } = open();
    await screen.findByText('Нет связи. Попробуйте еще раз.');
    expect(container.textContent).not.toMatch(/₾/);
  });

  it('Б8: история сотрудника: версии с датой начала, действующая и отмененная с причиной', async () => {
    setup();
    open();
    fireEvent.click(await screen.findByText('Иванов Иван'));
    await screen.findByText(/Причина: ошибся в сумме/);
    expect(screen.getAllByText(/Действует сегодня/).length).toBe(2);
    expect(screen.queryByRole('button', { name: /Отменить ставку .*99/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Отменить ставку тренировка 25/i })).toBeTruthy();
  });

  it('Б8: «Новая ставка» требует имя, сумму и дату; уходит в owner_pay_rate_add', async () => {
    setup();
    fake.rpc.owner_pay_rate_add = () => rate('r9', 'Петров Петр', 'match', 35, '2026-12-01');
    open();
    await screen.findByText('Иванов Иван');
    fireEvent.click(screen.getByRole('button', { name: 'Новая ставка' }));
    const go = screen.getByRole('button', { name: 'Сохранить ставку' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Петров Петр' } });
    fireEvent.change(screen.getByLabelText('Вид'), { target: { value: 'match' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '35' } });
    fireEvent.change(screen.getByLabelText('Действует с'), { target: { value: '2026-12-01' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_pay_rate_add')).toHaveLength(1));
    expect(fake.rpcCalls('owner_pay_rate_add')[0]).toEqual({ p_staff: 'Петров Петр', p_kind: 'match', p_amount: 35, p_valid_from: '2026-12-01' });
  });

  it('Б8: дата начала по умолчанию — сегодня (Тбилиси)', async () => {
    setup();
    open();
    await screen.findByText('Иванов Иван');
    fireEvent.click(screen.getByRole('button', { name: 'Новая ставка' }));
    expect((screen.getByLabelText('Действует с') as HTMLInputElement).value).toBe(today());
  });

  it('Б8: понятные тексты на ошибки сервера (duplicate, bad date)', async () => {
    setup();
    fake.rpc.owner_pay_rate_add = () => ({ data: null, error: { message: 'duplicate' } });
    open();
    await screen.findByText('Иванов Иван');
    fireEvent.click(screen.getByRole('button', { name: 'Новая ставка' }));
    fireEvent.change(screen.getByLabelText('Сотрудник'), { target: { value: 'Иванов Иван' } });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ставку' }));
    await screen.findByText('На эту дату у сотрудника уже есть такая ставка: задайте другую дату или отмените прежнюю.');
  });

  it('Б8: отмена требует причину и вызывает owner_pay_rate_void', async () => {
    setup();
    fake.rpc.owner_pay_rate_void = () => rate('r2', 'Иванов Иван', 'training', 25, '2026-11-01', { voided: true });
    open();
    fireEvent.click(await screen.findByText('Иванов Иван'));
    fireEvent.click(await screen.findByRole('button', { name: /Отменить ставку тренировка 25/i }));
    const go = screen.getByRole('button', { name: 'Подтвердить отмену' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: 'ошибка' } });
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_pay_rate_void')[0]).toEqual({ p_id: 'r2', p_reason: 'ошибка' }));
  });

  it('Б8: отказ сервера (не владелец) — только «Нет доступа», без сумм', async () => {
    fake.rpc.owner_pay_rates = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    fake.rpc.owner_salary_staff = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    const { container } = open();
    await screen.findByText('Нет доступа к этому разделу.');
    expect(container.textContent).not.toMatch(/₾/);
  });

  it('Б8: пункт «Ставки» в «Еще» виден владельцу и не виден остальным', async () => {
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['c1'] });
    const r = render(<NavProvider initial="x"><NavRoot root="x"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await screen.findByText('Ставки');
    r.unmount();
    fake.reset();
    resetOwnerAccess();
    fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
    render(<NavProvider initial="x"><NavRoot root="x"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await waitFor(() => expect(fake.rpcCalls('owner_me')).toHaveLength(1));
    expect(screen.queryByText('Ставки')).toBeNull();
  });

  it('Б8: раздел owner-pay-rates открывается через AdminSection', async () => {
    setup();
    render(<NavProvider initial="x"><NavRoot root="x"><AdminSection id="owner-pay-rates" groups={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await screen.findByText('Иванов Иван');
  });
});
