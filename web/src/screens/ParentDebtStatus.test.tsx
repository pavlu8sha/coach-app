import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import Payments from './Payments';

const status = (player_id = 'p1', value = 'clear', actor_id = 'u') => ({ actor_id, player_id, status: value });
const green = () => screen.queryByText('Задолженности нет');
const due = (kind: string, player_id = 'p1') => ({ player_id, kind, title: 'Тестовое начисление', on_date: '2026-12-01', due: 50, paid: 0, debt: 50 });
function seed() {
  fake.reset();
  fake.db.player_guardians = [{ user_id: 'u', players: { id: 'p1', full_name: 'Тестовый игрок 1' } }];
  fake.db.payments = [];
  fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: null }];
  fake.rpc.parent_debts = () => [];
  fake.rpc.parent_dues_with_payment_status = () => [];
  fake.rpc.parent_debt_status = () => [status()];
}

describe('#1519 подтвержденное отсутствие долга', () => {
  beforeEach(seed);
  afterEach(() => setLangForTests(null));
  it.each(['ru', 'en', 'ka'] as const)('зеленая плашка после подтверждения сервера (%s)', async lang => {
    setLangForTests(lang);
    render(<Payments />);
    const title = await screen.findByText({ru: 'Задолженности нет', en: 'No outstanding balance', ka: 'დავალიანება არ არის'}[lang]);
    expect(title.closest('section')).toHaveTextContent('Тестовый игрок 1');
    expect(title.closest('.ks-parent-debt-clear')).toHaveTextContent({ru: 'Сейчас оплачивать ничего не нужно', en: 'Nothing to pay at the moment', ka: 'ამჟამად გადასახდელი არაფერია'}[lang]);
  });
  it('два ребенка: желтый и зеленый отдельно', async () => {
    fake.db.player_guardians.push({ user_id: 'u', players: { id: 'p2', full_name: 'Тестовый игрок 2' } });
    fake.rpc.parent_debt_status = () => [status(), status('p2', 'due')];
    fake.rpc.parent_dues_with_payment_status = () => [due('eq', 'p2')];
    render(<Payments />);
    const clear = await screen.findByText('Задолженности нет');
    const debt = screen.getByText('К оплате: 50 ₾');
    expect(clear.closest('section')).toHaveTextContent('Тестовый игрок 1');
    expect(debt.closest('section')).toHaveTextContent('Тестовый игрок 2');
    expect(within(debt.closest('section')!).queryByText('Задолженности нет')).toBeNull();
  });
  it.each(['eq','ind','extra','visit','own_visit','camp','match','event','club_event'])('остаток %s сохраняет желтый, даже если подтверждение устарело', async kind => {
    fake.rpc.parent_dues_with_payment_status = () => [due(kind)];
    render(<Payments />);
    await screen.findByText('К оплате: 50 ₾');
    expect(green()).toBeNull();
  });
  it('положительный абонемент сохраняет желтый', async () => {
    fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-12-01', tariff: 165, paid: 100, debt: 65 }];
    render(<Payments />);
    await screen.findByText('К оплате: 65 ₾');
    expect(green()).toBeNull();
  });
  it.each(['disabled', 'due', 'missing', 'unknown', 'error', 'different actor', 'partial', 'duplicate'])("не подтверждает ноль: %s", async state => {
    fake.rpc.parent_debt_status = () => {
      if (state === 'disabled') return [status('p1','unavailable')];
      if (state === 'due') return [status('p1','due')];
      if (state === 'missing') return { error: { code: 'PGRST202', message: 'Synthetic missing RPC' } };
      if (state === 'unknown') return [status('p1','unknown')];
      if (state === 'error') return { error: { message: 'Synthetic error' } };
      if (state === 'different actor') return [status('p1','clear','u2')];
      if (state === 'duplicate') return [status(), status()];
      return [];
    };
    render(<Payments />);
    await screen.findByText('Тестовый игрок 1');
    expect(green()).toBeNull();
  });
  it.each(['parent_debts','parent_dues_with_payment_status'])('ошибка %s и повтор не показывают ложный ноль', async rpc => {
    fake.rpc[rpc] = () => ({ error: { message: 'Synthetic outage' } });
    render(<Payments />);
    const retry = await screen.findByRole('button', { name: 'Повторить загрузку' });
    expect(green()).toBeNull();
    let release!: (x: unknown) => void;
    fake.rpc[rpc] = () => new Promise(resolve => { release = resolve; });
    fireEvent.click(retry);
    await waitFor(() => expect(fake.rpcCalls(rpc)).toHaveLength(2));
    expect(green()).toBeNull();
    await act(async () => release([]));
    expect(await screen.findByText('Задолженности нет')).toBeVisible();
  });
  it.each(['null', 'limit','invalid'] as const)('неполный список начислений: %s', async variant => {
    fake.rpc.parent_dues_with_payment_status = () => variant === 'null' ? null : variant === 'limit'
      ? Array.from({length:1000}, () => ({...due('eq'), debt:0,paid:0})) : [{...due('eq'),debt:null}];
    render(<Payments />);
    await screen.findByText('Тестовый игрок 1');
    expect(green()).toBeNull();
  });
  it('новый аккаунт во время запроса не наследует подтверждение', async () => {
    let release!: (x: unknown) => void;
    fake.rpc.parent_debt_status = () => new Promise(resolve => { release = resolve; });
    render(<Payments />);
    await waitFor(() => expect(fake.rpcCalls('parent_debt_status')).toHaveLength(1));
    expect(green()).toBeNull();
    fake.user = { id: 'u2' };
    await act(async () => release([status()]));
    await screen.findByText('Тестовый игрок 1');
    expect(green()).toBeNull();
  });
  it('нет привязанных детей — нет подсказки и запроса статуса', async () => {
    fake.db.player_guardians = [];
    render(<Payments />);
    await screen.findByText(/Оплаты появятся, когда администратор подтвердит связь/);
    expect(fake.rpcCalls('parent_debt_status')).toHaveLength(0);
    expect(green()).toBeNull();
  });
});
