import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import Payments from './Payments';
import App from '../App';
import { mockShellAuth } from '../test/shellAuth';

describe('Ошибка загрузки задолженности родителя', () => {
  beforeEach(() => {
    fake.reset();
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    fake.db.payments = [];
    fake.db.payment_info = [];
  });

  it('не выдает ошибку RPC за отсутствие долга и позволяет повторить загрузку', async () => {
    fake.rpc.parent_debts = () => ({ data: null, error: { message: 'RPC unavailable' } });
    fake.rpc.parent_dues_with_payment_status = () => [];

    render(<Payments />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить задолженность');
    expect(screen.getByRole('alert')).toHaveTextContent('сведения о долгах могут быть неполными');
    expect(screen.queryByText(/К оплате:/)).not.toBeInTheDocument();

    fake.rpc.parent_debts = () => [
      { player_id: 'p1', month: '2026-10-01', tariff: 200, paid: 100, debt: 100 },
    ];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));

    expect(await screen.findByText('К оплате: 100 ₾')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
  it('при недоступном RPC 0305 повтор не скрывает историю и не дублирует запрос', async () => {
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-09-05' }];
    fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-10-01', tariff: 200, paid: 100, debt: 100 }];
    fake.rpc.parent_dues_with_payment_status = () => ({ error: { code: 'PGRST202', message: 'RPC unavailable' } });
    const getUser = vi.spyOn(supabase.auth, 'getUser');
    render(<Payments />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить задолженность');
    expect(screen.getByText('165 ₾')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Повторить загрузку' });
    expect(retry).toHaveClass('ks-btn', 'secondary');
    let settle!: (response: unknown) => void;
    fake.rpc.parent_dues_with_payment_status = () => new Promise(resolve => { settle = resolve; });
    fake.rejectsNext.payments = 'Should not reload payment history';
    fake.rpc.parent_debts = () => [];

    fireEvent.click(retry);
    fireEvent.click(retry);
    const pending = screen.getByRole('button', { name: 'Загрузка…' });
    expect(pending).toBeDisabled();
    expect(pending).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('сведения о долгах могут быть неполными');
    expect(screen.getByText('165 ₾')).toBeInTheDocument();
    expect(screen.getByText('К оплате: 100 ₾')).toBeInTheDocument();
    expect(screen.queryByText('К оплате: 0 ₾')).not.toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('parent_dues_with_payment_status')).toHaveLength(2));
    expect(getUser).toHaveBeenCalledTimes(2);
    expect(fake.rpcCalls('my_children')).toHaveLength(2);
    expect(fake.rejectsNext.payments).toBe('Should not reload payment history');
    settle({ error: { code: 'PGRST202', message: 'RPC unavailable' } });

    expect(await screen.findByRole('button', { name: 'Повторить загрузку' })).toBeEnabled();
    expect(screen.getByText('165 ₾')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fake.rpc.parent_dues_with_payment_status = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByText('165 ₾')).toBeInTheDocument();
  });

  it('новый аккаунт с тем же ребенком не наследует показанную историю', async () => {
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-09-05' }];
    fake.rpc.parent_dues_with_payment_status = () => ({ error: { message: 'RPC unavailable' } });
    render(<Payments />);
    expect(await screen.findByText('165 ₾')).toBeInTheDocument();
    const retry = await screen.findByRole('button', { name: 'Повторить загрузку' });

    fake.user = { id: 'u2' };
    fake.db.player_guardians = [{ user_id: 'u2', players: { id: 'p1', full_name: 'Аня' } }];
    fake.errorsNext.payments = 'History read failed for the new account';
    fireEvent.click(retry);

    expect(await screen.findByText('Не удалось загрузить оплаты')).toBeInTheDocument();
    expect(fake.errorsNext.payments).toBeUndefined();
    expect(screen.queryByText('165 ₾')).not.toBeInTheDocument();
    // Новый аккаунт и связь подтверждены, поэтому независимый запрос долгов мог завершиться.
    expect(fake.rpcCalls('parent_dues_with_payment_status')).toHaveLength(2);
  });

  it.each(['revoked', 'unknown'] as const)('не показывает прошлую историю, если связь больше не подтверждена: %s', async state => {
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-09-05' }];
    fake.rpc.parent_dues_with_payment_status = () => ({ error: { message: 'RPC unavailable' } });
    render(<Payments />);
    expect(await screen.findByText('165 ₾')).toBeInTheDocument();
    const retry = await screen.findByRole('button', { name: 'Повторить загрузку' });

    fake.rpc.my_children = () => state === 'revoked' ? [] : ({ error: { message: 'Links read failed' } });
    fireEvent.click(retry);

    await screen.findByText(state === 'revoked'
      ? 'Оплаты появятся, когда администратор подтвердит связь с ребенком.'
      : 'Не удалось загрузить оплаты');
    expect(screen.queryByText('165 ₾')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Повторить загрузку' })).not.toBeInTheDocument();
    expect(fake.rpcCalls('parent_dues_with_payment_status')).toHaveLength(1);
  });

  it.each(['success', 'rejected'] as const)('первый экран показывает данные одновременно после расчета долгов: %s', async outcome => {
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-09-05' }];
    fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-10-01', tariff: 200, paid: 100, debt: 100 }];
    let settle!: (value: unknown) => void;
    let reject!: (reason: Error) => void;
    fake.rpc.parent_dues_with_payment_status = () => new Promise((resolve, decline) => { settle = resolve; reject = decline; });

    render(<Payments />);
    await waitFor(() => expect(fake.rpcCalls('parent_dues_with_payment_status')).toHaveLength(1));
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.queryByText('165 ₾')).not.toBeInTheDocument();
    expect(screen.queryByText(/К оплате:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Платежей пока нет.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    if (outcome === 'success') {
      settle([{ player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-11-10', due: 50, paid: 10, debt: 40 }]);
    } else { reject(new Error('RPC unavailable')); }
    expect(await screen.findByText(outcome === 'success' ? 'К оплате: 140 ₾' : 'К оплате: 100 ₾')).toBeInTheDocument();
    expect(screen.getByText('165 ₾')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
    if (outcome === 'success') expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    else expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить задолженность');
  });

  it('сохраняет подтвержденную историю отдельно и не записывает 0351 в оплаты или долги', async () => {
    fake.rpc.parent_debts = () => ({ error: { message: 'Synthetic debt outage' } });
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'extra', title: 'Тестовая тренировка', on_date: '2026-12-05', due: '40', paid: '0', confirmed_paid: '0', debt: '0', waived: '40' },
      { player_id: 'p1', kind: 'own_visit', title: 'Тестовый визит', on_date: '2026-12-05', due: '20', paid: '0', confirmed_paid: '0', debt: '0', waived: '20' },
    ];
    fake.rpc.parent_payment_history = () => ({ snapshot: 'synthetic-v1', changed: false, rows: [
      { kind: 'equipment', purpose: 'Тестовая форма', subscription_month: null, paid_on: '2026-12-01', amount: 55, method: 'cash' },
    ] });
    render(<Payments />);
    fireEvent.click(await screen.findByRole('button', { name: 'История платежей: Аня' }));
    const journal = within(screen.getByRole('region', { name: 'История платежей: Аня' }));
    const category = journal.getByRole('combobox', { name: 'Категория' });
    expect(category).toHaveValue('subscription');
    fireEvent.change(category, { target: { value: 'all' } });
    expect(await journal.findByText(/Тестовая форма/)).toBeVisible();
    expect(journal.getAllByRole('listitem')).toHaveLength(1);
    expect(journal.getByText('55 ₾')).toBeVisible();
    expect(journal.queryByText(/Закрыто без оплаты|Тестовая тренировка|Тестовый визит/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Сводка начислений'));
    expect(screen.getByText('Закрыто без оплаты: 40 ₾')).toBeVisible();
    expect(screen.getByText(/закрыто без оплаты 20 ₾/)).toBeVisible();
    expect(screen.queryByText(/К оплате:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Оплаты по другим видам')).not.toBeInTheDocument();

    fake.rpc.parent_debts = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await waitFor(() => expect(screen.queryByText('Не удалось загрузить задолженность')).not.toBeInTheDocument());
    expect(category).toHaveValue('all');
    expect(journal.getByText(/Тестовая форма/)).toBeVisible();
    expect(journal.getAllByRole('listitem')).toHaveLength(1);
    expect(journal.queryByText(/Закрыто без оплаты|Тестовая тренировка|Тестовый визит/)).not.toBeInTheDocument();
    expect(screen.getByText('Закрыто без оплаты: 40 ₾')).toBeVisible();
    expect(fake.rpcCalls('parent_payment_history')).toHaveLength(1);
  });

  it('скрывает старую карточку сразу после подтверждения другого аккаунта, до ответа my_children', async () => {
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-09-05' }];
    fake.rpc.parent_dues_with_payment_status = () => ({ error: { message: 'Synthetic debt outage' } });
    render(<Payments />);
    expect(await screen.findByText('165 ₾')).toBeInTheDocument();
    fake.user = { id: 'u2' };
    let links!: (rows: unknown) => void;
    fake.rpc.my_children = () => new Promise(resolve => { links = resolve; });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    expect(await screen.findByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.queryByText('165 ₾')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /История платежей/ })).not.toBeInTheDocument();
    await act(async () => links([]));
    expect(await screen.findByText(/Оплаты появятся, когда администратор подтвердит связь/)).toBeInTheDocument();
  });

  it('через App: смена аккаунта убирает открытую историю до завершения старого запроса', async () => {
    fake.db.users = [
      { id: 'u', chosen_role: 'parent', is_admin: false },
      { id: 'u2', chosen_role: 'parent', is_admin: false },
    ];
    fake.db.player_guardians.push({ user_id: 'u2', players: { id: 'p2', full_name: 'Борис' } });
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-09-05' }];
    fake.rpc.parent_debts = () => [];
    fake.rpc.parent_dues_with_payment_status = () => ({ error: { message: 'Synthetic outage' } });
    fake.rpc.parent_payment_history = ({ p_player }) => ({ snapshot: `synthetic-${p_player}`, changed: false, rows: p_player === 'p1' ? [
      { kind: 'equipment', purpose: 'Старая тестовая форма', subscription_month: null, paid_on: '2026-12-01', amount: 55, method: 'cash' },
    ] : [{ kind: 'equipment', purpose: 'Новая тестовая форма', subscription_month: null, paid_on: '2026-12-02', amount: 75, method: 'cash' }] });
    const auth = mockShellAuth();
    try {
      render(<App />);
      fireEvent.click(await waitFor(() => within(screen.getByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Оплата' })));
      fireEvent.click(await screen.findByRole('button', { name: 'История платежей: Аня' }));
      const oldJournal = within(screen.getByRole('region', { name: 'История платежей: Аня' }));
      const oldCategory = oldJournal.getByRole('combobox', { name: 'Категория' });
      expect(oldCategory).toHaveValue('subscription');
      fireEvent.change(oldCategory, { target: { value: 'all' } });
      expect(await oldJournal.findByText(/Старая тестовая форма/)).toBeVisible();

      let oldDues!: (rows: unknown) => void;
      fake.rpc.parent_dues_with_payment_status = () => new Promise(resolve => { oldDues = resolve; });
      fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
      await waitFor(() => expect(oldDues).toBeTypeOf('function'));
      expect(oldJournal.getByText(/Старая тестовая форма/)).toBeVisible();
      await auth.change('SIGNED_IN', 'u2');
      expect(screen.queryByText(/Старая тестовая форма/)).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'История платежей: Аня' })).not.toBeInTheDocument();
      fake.rpc.parent_dues_with_payment_status = () => [];
      fireEvent.click(await waitFor(() => within(screen.getByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Оплата' })));
      fireEvent.click(await screen.findByRole('button', { name: 'История платежей: Борис' }));
      const newJournal = within(screen.getByRole('region', { name: 'История платежей: Борис' }));
      const newCategory = newJournal.getByRole('combobox', { name: 'Категория' });
      expect(newCategory).toHaveValue('subscription');
      fireEvent.change(newCategory, { target: { value: 'all' } });
      expect(await newJournal.findByText(/Новая тестовая форма/)).toBeVisible();
      expect(screen.queryByText(/Старая тестовая форма/)).not.toBeInTheDocument();

      await act(async () => oldDues([{ player_id: 'p1', kind: 'extra', title: 'Запоздалый старый долг', due: 90, paid: 0, debt: 90 }]));
      expect(screen.queryByText('Запоздалый старый долг')).not.toBeInTheDocument();
      expect(screen.queryByText(/Старая тестовая форма/)).not.toBeInTheDocument();
      expect(screen.queryByText('165 ₾')).not.toBeInTheDocument();
      expect(newJournal.getByText(/Новая тестовая форма/)).toBeVisible();
      expect(fake.rpcCalls('parent_payment_history').map(x => x.p_player)).toEqual(['p1', 'p2']);
    } finally {
      auth.restore();
    }
  });
});
