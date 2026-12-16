import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { setLangForTests } from '../i18n';
import { fake } from '../test/fakeSupabase';
import Payments from './Payments';

describe('Оплата у родителя: все виды', () => {
  it('долг по экипировке и занятиям входит в «К оплате», оплаченное видно в «Других оплатах»', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    fake.db.payments = [];
    fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 65, debt: 100 }];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-09-10', due: 160, paid: 60, debt: 100 },
      { player_id: 'p1', kind: 'extra', title: 'Дополнительная тренировка', on_date: '2026-10-17', due: 20, paid: 20, confirmed_paid: 20, debt: 0, historical_paid: 0 },
    ];
    render(<Payments />);
    expect(await screen.findByText('К оплате: 200 ₾')).toBeInTheDocument();
    expect(screen.getAllByText(/Форма · 10.09.2026/).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Оплачено' })).toBeInTheDocument();
    expect(screen.getByText(/Дополнительная тренировка · 17.10.2026/)).toBeInTheDocument();
  });

  it('разовое посещение другой группы показано отдельным видом, долг входит в «К оплате»', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Тимофей' } }];
    fake.db.payments = [];
    fake.rpc.parent_debts = () => [];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'visit', title: 'Доп. посещение: U9-B', on_date: '2026-11-11', due: 15, paid: 0, debt: 15 },
    ];
    render(<Payments />);
    expect(await screen.findByText('К оплате: 15 ₾')).toBeInTheDocument();
    expect(screen.getByText(/Доп. посещение: U9-B · 11.11.2026/)).toBeInTheDocument();
    expect(screen.getByText(/Доп. посещения · внесено 0 ₾ из 15 ₾/)).toBeInTheDocument();
  });

  it('#471 Ф9: отмененный заказ с оплатой показан с подписью «Отменен» и в «К оплате» не входит', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    fake.db.payments = [];
    fake.rpc.parent_debts = () => [];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-09-10', due: 160, paid: 60, debt: 100 },
      { player_id: 'p1', kind: 'eq', title: 'Отменен: Дождевик', on_date: '2026-09-12', due: 0, paid: 50, confirmed_paid: 50, debt: 0 },
    ];
    render(<Payments />);
    expect(await screen.findByText('К оплате: 100 ₾')).toBeInTheDocument();
    expect(screen.getByText(/Отменен: Дождевик · 12.09.2026/)).toBeInTheDocument();
  });

  it('0292: взносы матчей и событий, мероприятия клуба входят в «К оплате», оплаченное видно в «Других оплатах»', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Кирилл' } }];
    fake.db.payments = [];
    fake.rpc.parent_debts = () => [];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'match', title: 'U9 — Dinamo', on_date: '2026-10-12', due: 25, paid: 10, debt: 15, confirmed_paid: 10, historical_paid: 0 },
      { player_id: 'p1', kind: 'event', title: 'Чемпионат', on_date: '2026-11-01', due: 30, paid: 0, debt: 30 },
      { player_id: 'p1', kind: 'club_event', title: 'День рождения клуба', on_date: '2026-11-20', due: 40, paid: 15, debt: 25 },
      { player_id: 'p1', kind: 'match', title: 'U9 — Locomotive', on_date: '2026-10-05', due: 25, paid: 25, debt: 0, confirmed_paid: 25, historical_paid: 0 },
    ];
    render(<Payments />);
    expect(await screen.findByText('К оплате: 70 ₾')).toBeInTheDocument();
    expect(screen.getAllByText(/U9 — Dinamo · 12.10.2026/).length).toBe(2); // долг и «Оплаты по другим видам»
    expect(screen.getByText(/Взносы матчей · внесено 10 ₾ из 25 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Взносы событий · внесено 0 ₾ из 30 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Мероприятия · внесено 15 ₾ из 40 ₾/)).toBeInTheDocument();
    expect(screen.getAllByText(/День рождения клуба · 20.11.2026/).length).toBe(2);
    expect(screen.getByText(/U9 — Locomotive · 05.10.2026/)).toBeInTheDocument();
  });
});

it('#698: сворачивает непустые категории, показывает число строк и суммы, сохраняет даты и К оплате', async () => {
  fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Миша' } }];
  fake.db.payments = [
    { player_id: 'p1', amount: 95, paid_on: '2026-11-25', pay_month: '2026-12-01' },
    { player_id: 'p1', amount: 70, paid_on: '2026-12-01', pay_month: '2026-12-01' },
  ];
  fake.rpc.parent_debts = () => [];
  fake.rpc.parent_dues_with_payment_status = () => [
    { player_id: 'p1', kind: 'extra', title: 'Ранняя тренировка', on_date: '2026-12-01', due: 8.10, paid: 8.10, confirmed_paid: 8.10, debt: 0 },
    { player_id: 'p1', kind: 'extra', title: 'Поздняя тренировка', on_date: '2026-12-07', due: 12.20, paid: 12.20, confirmed_paid: 12.20, debt: 0 },
    { player_id: 'p1', kind: 'extra', title: 'Без даты', on_date: null, due: 1, paid: 1, confirmed_paid: 1, debt: 0 },
    { player_id: 'p1', kind: 'ind', title: 'Вратарская тренировка', on_date: '2026-12-05', due: 20, paid: 20, confirmed_paid: 20, debt: 0 },
    { player_id: 'p1', kind: 'ind', title: 'Индивидуальная тренировка', on_date: '2026-12-06', due: 50, paid: 50, confirmed_paid: 50, debt: 0 },
    { player_id: 'p1', kind: 'club_event', title: 'Мероприятие', on_date: '2026-12-04', due: 50, paid: 10, debt: 40 },
  ];
  render(<Payments />);
  expect(await screen.findByText('К оплате: 40 ₾')).toBeVisible();
  const summary = (name: string) => screen.getByText(name).closest('summary')!;
  const extra = summary('Дополнительные тренировки');
  const disclosure = extra.closest('details')!;
  expect(disclosure).not.toHaveAttribute('open');
  expect(within(extra).getByText('3 записи')).toBeInTheDocument();
  expect(within(extra).getByText('21.30 ₾')).toBeInTheDocument();
  expect(within(summary('Абонементы')).getByText('1 запись')).toBeInTheDocument();
  expect(within(summary('Абонементы')).getByText('165 ₾')).toBeInTheDocument();
  expect(within(summary('Вратарские тренировки')).getByText('20 ₾')).toBeInTheDocument();
  expect(within(summary('Индивидуальные тренировки')).getByText('50 ₾')).toBeInTheDocument();
  expect(within(summary('Мероприятия')).getByText('10 ₾')).toBeInTheDocument();
  expect(screen.queryByText('Матчи')).not.toBeInTheDocument();
  fireEvent.click(extra);
  expect(disclosure).toHaveAttribute('open');
  expect(extra.parentElement?.textContent).toMatch(/Поздняя тренировка.*Ранняя тренировка.*Без даты/);
  expect(summary('Абонементы').closest('details')).not.toHaveAttribute('open');
  expect(screen.getByText('К оплате: 40 ₾')).toBeVisible();
  fireEvent.click(extra);
  expect(disclosure).not.toHaveAttribute('open');
});


it.each([['ru', '5 записей', '1 запись'], ['en', '5 entries', '1 entry']] as const)(
  '#698: склоняет количество записей (%s)', async (lang, plural, singular) => {
    setLangForTests(lang);
    try {
      fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Миша' } }];
      fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-12-01' }];
      fake.rpc.parent_dues_with_payment_status = () => Array.from({ length: 5 }, (_, i) => ({
        player_id: 'p1', kind: 'extra', title: 'Тренировка', on_date: `2026-12-0${i + 1}`, due: 20, paid: 20, confirmed_paid: 20, debt: 0,
      }));
      render(<Payments />);
      const count = await screen.findByText(plural);
      expect(count.closest('summary')).toBeInTheDocument();
      expect(screen.getByText(singular).closest('summary')).toBeInTheDocument();
    } finally {
      setLangForTests(null);
    }
  },
);


it('#698: месяцы визитов без внесений видны в сводке и долге, но не в оплаченной истории', async () => {
  fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Миша' } }];
  fake.rpc.parent_dues_with_payment_status = () => [
    { player_id: 'p1', kind: 'own_visit', title: 'Оплата за визит: U9', on_date: '2026-12-01', due: 20, paid: 0, debt: 20 },
    { player_id: 'p1', kind: 'own_visit', title: 'Оплата за визит: U9', on_date: '2026-11-01', due: 20, paid: 10, confirmed_paid: 10, debt: 10 },
  ];
  render(<Payments />);
  const card = (await screen.findByText('К оплате: 30 ₾')).closest('section')!;
  expect(within(card).getByText('Визиты · Декабрь 2026 г.')).toBeVisible();
  const group = within(card).getByText('Оплата за визит').closest('details')!;
  expect(within(group).getByText('1 запись')).toBeInTheDocument();
  expect(within(group).getByText('10 ₾')).toBeInTheDocument();
  expect(within(group).getByText('Визиты · Ноябрь 2026 г.')).toBeInTheDocument();
  expect(within(group).getByText('10 из 20 ₾')).toBeInTheDocument();
  expect(within(group).queryByText('Визиты · Декабрь 2026 г.')).not.toBeInTheDocument();
});
