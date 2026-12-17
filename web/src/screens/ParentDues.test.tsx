import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Payments from './Payments';

describe('Оплата у родителя: все виды', () => {
  it('долг по экипировке и занятиям входит в «К оплате», оплаченное видно в «Других оплатах»', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    fake.db.payments = [];
    fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 65, debt: 100 }];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-09-10', due: 160, paid: 60, debt: 100 },
      { player_id: 'p1', kind: 'extra', title: 'Дополнительная тренировка', on_date: '2026-10-17', due: 20, paid: 20, debt: 0, confirmed_paid: 20, historical_paid: 0 },
    ];
    render(<Payments />);
    expect(await screen.findByText('К оплате: 200 ₾')).toBeInTheDocument();
    expect(screen.getAllByText(/Форма · 10.09.2026/).length).toBeGreaterThan(0);
    expect(screen.getByText('Оплаты по другим видам')).toBeInTheDocument();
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
      { player_id: 'p1', kind: 'eq', title: 'Отменен: Дождевик', on_date: '2026-09-12', due: 0, paid: 50, debt: 0 },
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
