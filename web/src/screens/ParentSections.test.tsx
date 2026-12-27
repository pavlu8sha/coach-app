import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NavProvider, NavRoot, useNavStore } from '../nav';
import { fake } from '../test/fakeSupabase';
import Home from './Home';
import Payments from './Payments';
import Profile from './Profile';

// #652 этап 9, условия С1-С5 (docs/acceptance/eq-652-stage9-parent-sections-2026-12-10.md): сборы и заказ доступны не только из «О клубе».
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));

const kid = { player_id: 'p1', user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Алексей Петров', club_id: 'club1', status: 'active', groups: { name: 'U10-A' } } };

describe('С1. «Сборы» на экране «Ребенок»', () => {
  it('строка «Сборы» с подписью есть при наличии ребенка, открывает сборы, «Назад» возвращает', async () => {
    fake.db.player_guardians = [kid];
    fake.db.camps = [];
    render(<NavProvider initial="home"><NavRoot root="home"><Home /></NavRoot></NavProvider>);
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    const row = screen.getByRole('button', { name: /^Сборы/ });
    expect(row).toHaveTextContent('Лагеря и сборы клуба');
    fireEvent.click(row);
    expect(await screen.findByText('Сборов пока нет')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
  });

  it('без детей строки «Сборы» нет', async () => {
    fake.db.player_guardians = [];
    render(<NavProvider initial="home"><NavRoot root="home"><Home /></NavRoot></NavProvider>);
    await waitFor(() => expect(screen.queryByText('Загрузка…')).toBeNull());
    expect(screen.queryByRole('button', { name: /^Сборы/ })).toBeNull();
  });
});

const order = (...els: HTMLElement[]) => els.every((e, i) => i === 0 || (els[i - 1].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);

describe('С2 и С3. «Профиль»: группы и «Сборы»', () => {
  const renderProfile = () => {
    fake.db.users = [{ id: 'u', notifications_enabled: true }];
    fake.db.camps = [];
    fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
    fake.rpc.my_children = () => [];
    render(<NavProvider initial="profile"><NavRoot root="profile"><Profile /></NavRoot></NavProvider>);
  };

  it('порядок: Мои дети, Мои данные, «Заказы и записи» (Экипировка, Сборы), «О клубе» (О клубе, Новости, Турниры, Материалы), Тема', async () => {
    renderProfile();
    const kids = await screen.findByRole('button', { name: /^Мои дети/ });
    const data = screen.getByRole('button', { name: /^Мои данные/ });
    const ordersHead = screen.getByText('Заказы и записи');
    const eq = screen.getByRole('button', { name: /^Экипировка/ });
    const camps = screen.getByRole('button', { name: /^Сборы/ });
    const clubHead = screen.getByText('О клубе', { selector: 'p' });
    const about = screen.getByRole('button', { name: /^О клубе/ });
    const news = screen.getByRole('button', { name: /^Новости клуба/ });
    const tours = screen.getByRole('button', { name: /^Турниры и матчи/ });
    const mats = screen.getByRole('button', { name: /^Материалы клуба/ });
    const theme = screen.getByText('Тема');
    expect(order(kids, data, ordersHead, eq, camps, clubHead, about, news, tours, mats, theme)).toBe(true);
    expect(camps).toHaveTextContent('Записи и платежи по сборам');
    expect(eq).toHaveTextContent('Заказы и их история');
    expect(about).toHaveTextContent('Филиалы, чемпионаты, экипировка, сборы');
  });

  it('«Сборы» открывает экран сборов, «Назад» возвращает в «Профиль»', async () => {
    renderProfile();
    fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Алексей Петров' }]; // без ребенка экран предлагает его подключить (#1265)
    fireEvent.click(await screen.findByRole('button', { name: /^Сборы/ }));
    expect(await screen.findByText('Сборов пока нет')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeInTheDocument();
    expect(screen.getByText('Заказы и записи')).toBeInTheDocument();
  });
});

let captured: ReturnType<typeof useNavStore> | null = null;
function Probe() {
  captured = useNavStore();
  return null;
}
const navState = () => `${captured?.getActive()}|${(captured?.entries('profile') ?? []).map(e => `${e.screen}:${e.params?.v ?? ''}`).join(',')}`;

describe('С4. «Оплата»: «Открыть заказ»', () => {
  const seed = () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    fake.db.payments = [];
    fake.db.users = [{ id: 'u', notifications_enabled: true }];
    fake.rpc.parent_debts = () => [];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-09-10', due: 160, paid: 60, debt: 100 },
      { player_id: 'p1', kind: 'extra', title: 'Дополнительная тренировка', on_date: '2026-10-17', due: 20, paid: 0, debt: 20 },
      { player_id: 'p1', kind: 'eq', title: 'Куртка', on_date: '2026-08-01', due: 80, paid: 80, debt: 0 },
    ];
  };

  it('кнопка только у долга по экипировке; сумма и текст строки прежние', async () => {
    seed();
    render(<NavProvider initial="payments"><NavRoot root="payments"><Payments /></NavRoot></NavProvider>);
    expect(await screen.findByText('К оплате: 120 ₾')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Открыть заказ' })).toHaveLength(1);
    expect(screen.getByText(/Экипировка · внесено 60 ₾ из 160 ₾/)).toBeInTheDocument();
  });

  it('нажатие открывает «Профиль → Экипировка»', async () => {
    seed();
    fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
    render(<NavProvider initial="payments"><NavRoot root="payments"><Payments /></NavRoot><Probe /></NavProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть заказ' }));
    await waitFor(() => expect(navState()).toContain('profile|'));
    expect(navState()).toContain('p.view:equipment');
  });
});
