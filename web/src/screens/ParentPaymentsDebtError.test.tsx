import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import Payments from './Payments';

describe('Ошибка загрузки задолженности родителя', () => {
  beforeEach(() => {
    fake.reset();
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    fake.db.payments = [];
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

});
