import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { CashTestScope } from '../test/cashScope';
import { today, addDays } from '../lib/coach';
import { tr, setLangForTests, type Lang } from '../i18n';
import { ERR_NETWORK } from '../lib/userError';
import CashDesk from './CashDesk';
import MonthPayments from './MonthPayments';
import Debtors from './Debtors';
import AdminPayments from './AdminPayments';

const player = 'synthetic-player';
const name = 'Synthetic Payment Child';
const translations: Record<Lang, string> = {
  ru: 'Этот платеж уже был записан ранее, второй не создан.',
  en: 'This payment was already recorded, a second one was not created.',
  ka: 'ეს გადახდა უკვე ჩაწერილი იყო, მეორე არ შექმნილა.',
};
const exact = (text: string) => ({ name: tr(text) });
const button = (text: string) => screen.getByRole('button', exact(text));
const findButton = (text: string) => screen.findByRole('button', exact(text));
const amount = () => screen.getByLabelText(new RegExp(tr('Сумма')));
const method = () => screen.getByLabelText(new RegExp('^' + tr('Способ')));
const changeAmount = () => fireEvent.change(amount(), { target: { value: '60' } });
const chooseMethod = () => fireEvent.change(method(), { target: { value: 'Перевод' } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00Z'));
});
afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

function seed() {
  const day = today();
  const month = day.slice(0, 7) + '-01';
  fake.db.users = [{ id: 'u', is_admin: true, club_id: 'synthetic-club' }];
  fake.db.clubs = [{ id: 'synthetic-club' }];
  fake.db.groups = [{ id: 'synthetic-group', name: 'U9-A', has_subscription: true }];
  fake.db.players = [{ id: player, full_name: name, group_id: 'synthetic-group', groups: { name: 'U9-A', has_subscription: true }, status: 'active', pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
  fake.db.prices = [{ id: 'synthetic-price', group_id: null, kind: 'subscription', amount: 165, valid_from: '2020-01-01', valid_to: null }];
  fake.db.payments = [{ id: 'synthetic-prior', player_id: player, amount: 50, paid_on: addDays(day, -1), for_month: month, method: 'Наличные', players: { full_name: name } }];
  fake.db.subscriptions = [];
  fake.rpc.cash_day_service = () => [];
  fake.rpc.debtors = () => {
    const paid = fake.db.payments.reduce((sum, row) => sum + row.amount, 0);
    return [{ group_name: 'U9-A', player_id: player, full_name: name, tariff: 165, paid, debt: 165 - paid }];
  };
  // The fake server commits by request ID. An accidental new ID really adds a second
  // fake payment, so the tests cannot pass by deduplicating arbitrary attempts.
  const recorded = new Map<string, string>();
  fake.rpc.payment_add = ({ req, pid, amt, d, fm, mth }) => {
    const prior = recorded.get(req);
    if (prior) return { data: { id: prior, duplicate: true } };
    const id = 'synthetic-receipt-' + (recorded.size + 1);
    recorded.set(req, id);
    fake.db.payments.push({ id, request_id: req, recorded_by: 'u', player_id: pid, amount: amt, paid_on: d, for_month: fm, method: mth, recorded_at: new Date().toISOString(), players: { full_name: name } });
    return { error: { message: 'Failed to fetch' } };
  };
  return { day, month, recorded };
}

describe('#1681: existing duplicate subscription message is localized on all four callers', () => {
  it.each(['ru', 'en', 'ka'] as const)('cash journal: lost response, same request, one receipt and localized note (%s)', async lang => {
    setLangForTests(lang);
    const { day, month, recorded } = seed();
    render(<CashDesk />, { wrapper: CashTestScope });
    fireEvent.change(await screen.findByLabelText(tr('Игрок (введите ФИ и выберите из списка)')), { target: { value: 'Synthetic Payment' } });
    fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + name + '.*U9-A') }));
    fireEvent.click(await findButton('Перевод'));
    const sub = (await screen.findByText(tr('Внесено {paid} из {due}', { paid: '50 ₾', due: '165 ₾' }), { exact: false })).closest('.ks-due') as HTMLElement;
    fireEvent.click(within(sub).getByRole('button', exact('Принять оплату')));
    fireEvent.change(within(sub).getByLabelText(new RegExp(tr('Сумма'))), { target: { value: '60' } });
    const submit = async () => {
      fireEvent.click(within(sub).getByRole('button', exact('Записать платеж')));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', exact('Записать')));
    };
    await submit();
    await screen.findByText(ERR_NETWORK);
    expect(fake.rpcCalls('payment_add')).toHaveLength(1);
    const first = fake.rpcCalls('payment_add')[0];
    expect(first).toMatchObject({ pid: player, amt: 60, d: day, fm: month, mth: 'Перевод', req: expect.any(String) });
    expect(first.req).toBeTruthy();
    expect(within(sub).getByLabelText(new RegExp(tr('Сумма')))).toHaveValue('60');
    await submit();
    expect(await screen.findByText(translations[lang], { exact: true })).toBeInTheDocument();
    expect(fake.rpcCalls('payment_add')).toEqual([first, first]);
    expect(recorded.size).toBe(1);
    expect(fake.db.payments.filter(row => row.paid_on === day)).toHaveLength(1);
    fireEvent.click(button('Сменить'));
    const heading = await screen.findByRole('heading', { name: new RegExp('^' + tr('Внесено сегодня')) });
    await waitFor(() => expect(heading).toHaveTextContent('60 ₾'));
    const receiptAction = await screen.findByRole('button', { name: tr('Действия: {name}', { name }) });
    expect(screen.getAllByRole('button', { name: tr('Действия: {name}', { name }) })).toHaveLength(1);
    expect(receiptAction.closest('.ks-row')).toHaveTextContent('60 ₾');
    expect(receiptAction.closest('.ks-row')).toHaveTextContent(tr('Перевод'));
    expect(fake.writes('payments')).toHaveLength(0);
    expect(fake.writes('subscriptions')).toHaveLength(0);
  });

  for (const entry of ['month', 'debtors', 'player'] as const) {
    it.each(['ru', 'en', 'ka'] as const)(`${entry}: same key and localized note (%s)`, async lang => {
      setLangForTests(lang);
      const { recorded, day } = seed();
      if (entry === 'month') {
        render(<MonthPayments />);
        fireEvent.click(await findButton('Внести платеж'));
      } else if (entry === 'debtors') {
        render(<Debtors />);
        fireEvent.click(await findButton('Принять оплату'));
      } else {
        render(<AdminPayments />);
        fireEvent.change(screen.getByLabelText(tr('Найти игрока')), { target: { value: 'Synthetic Payment' } });
        fireEvent.click(await screen.findByText(name, { exact: true }));
        await screen.findByRole('heading', exact('Внести платеж'));
      }
      changeAmount();
      chooseMethod();
      const submit = async () => {
        if (entry === 'player') {
          fireEvent.click(button('Внести платеж'));
          fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', exact('Записать платеж')));
        } else fireEvent.click(button('Записать платеж'));
      };
      await submit();
      await screen.findByText(ERR_NETWORK);
      expect(fake.rpcCalls('payment_add')).toHaveLength(1);
      const first = fake.rpcCalls('payment_add')[0];
      expect(first.req).toBeTruthy();
      expect(first).toMatchObject({ pid: player, amt: 60, d: day, mth: 'Перевод' });
      await submit();
      expect(await screen.findByText(translations[lang], { exact: true })).toBeInTheDocument();
      expect(fake.rpcCalls('payment_add')).toEqual([first, first]);
      expect(recorded.size).toBe(1);
      expect(fake.db.payments.filter(row => row.paid_on === day)).toHaveLength(1);
      expect(fake.writes('payments')).toHaveLength(0);
    });
  }
});
