import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { PaymentIncomeBranch } from './PaymentIncomeBranch';

describe('филиал дохода в форме оплаты (#1308)', () => {
  it('показывает ответ сервера; null это «Не определен»', async () => {
    fake.rpc.payment_income_branch = (a: Record<string, unknown>) => ({ branch: a.p_kind === 'sub' ? 'Филиал Север' : null });
    const { rerender } = render(<PaymentIncomeBranch playerId="p1" kind="sub" target="2026-11-01" />);
    expect(await screen.findByText('Доход филиала: Филиал Север')).toBeInTheDocument();
    expect(fake.rpcCalls('payment_income_branch')).toEqual([{ pid: 'p1', p_kind: 'sub', p_target: '2026-11-01' }]);
    rerender(<PaymentIncomeBranch playerId="p1" kind="match" target="m1" />);
    expect(screen.queryByText(/Филиал Север/)).toBeNull();
    expect(await screen.findByText('Доход филиала: Не определен')).toBeInTheDocument();
  });

  it('ответ на прежнюю оплату не показывается у новой', async () => {
    const answers: ((v: unknown) => void)[] = [];
    fake.rpc.payment_income_branch = (() => new Promise(r => { answers.push(r); })) as never;
    const { rerender } = render(<PaymentIncomeBranch playerId="p1" kind="match" target="m1" />);
    await waitFor(() => expect(answers).toHaveLength(1));
    rerender(<PaymentIncomeBranch playerId="p1" kind="match" target="m2" />);
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[0]({ branch: 'Старый' }));
    expect(screen.queryByText(/Старый/)).toBeNull();
    await act(async () => answers[1]({ branch: 'Новый' }));
    expect(screen.getByText('Доход филиала: Новый')).toBeInTheDocument();
  });

  it('абонемент: сервер получает месяц даты платежа, другой день того же месяца не спрашивает заново', async () => {
    fake.rpc.payment_income_branch = () => ({ branch: 'Север' });
    const { rerender } = render(<PaymentIncomeBranch playerId="p1" kind="sub" target="2026-12-01" paidOn="2026-11-20" />);
    await screen.findByText('Доход филиала: Север');
    rerender(<PaymentIncomeBranch playerId="p1" kind="sub" target="2026-12-01" paidOn="2026-11-25" />);
    rerender(<PaymentIncomeBranch playerId="p1" kind="sub" target="2026-12-01" paidOn="2026-12-02" />);
    await waitFor(() => expect(fake.rpcCalls('payment_income_branch')).toHaveLength(2));
    expect(fake.rpcCalls('payment_income_branch')).toEqual(['2026-11-01', '2026-12-01'].map(p_paid_on => ({ pid: 'p1', p_kind: 'sub', p_target: '2026-12-01', p_paid_on })));
  });

  it('вернулись к прежней оплате: старый филиал не показывается ни до ответа, ни после сбоя', async () => {
    fake.rpc.payment_income_branch = () => ({ branch: 'Север' });
    const { container, rerender } = render(<PaymentIncomeBranch playerId="p1" kind="match" target="m1" />);
    await screen.findByText('Доход филиала: Север');
    let answer: (v: unknown) => void = () => undefined;
    fake.rpc.payment_income_branch = (() => new Promise(r => { answer = r; })) as never;
    rerender(<PaymentIncomeBranch playerId="p1" kind="match" target="m2" />);
    rerender(<PaymentIncomeBranch playerId="p1" kind="match" target="m1" />);
    await waitFor(() => expect(fake.rpcCalls('payment_income_branch')).toHaveLength(3));
    expect(container).toBeEmptyDOMElement();
    await act(async () => answer({ error: { code: 'PGRST202', message: 'no function' } }));
    expect(container).toBeEmptyDOMElement();
  });

  it('без 0489, при сбое и у онлайн-подписки строки нет', async () => {
    fake.rpc.payment_income_branch = () => ({ error: { code: 'PGRST202', message: 'no function' } });
    const { container, rerender } = render(<PaymentIncomeBranch playerId="p1" kind="sub" target="2026-11-01" />);
    await waitFor(() => expect(fake.rpcCalls('payment_income_branch')).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
    rerender(<PaymentIncomeBranch playerId="p1" kind="remote" target="r1" />);
    expect(container).toBeEmptyDOMElement();
    expect(fake.rpcCalls('payment_income_branch')).toHaveLength(1);
  });
});
