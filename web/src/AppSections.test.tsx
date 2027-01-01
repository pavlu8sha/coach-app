import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { clubDebtStartLost, clubDebtStartReset } from './lib/clubDebtStart';
import { DEBT_START } from './lib/debtSeason';
import { fake } from './test/fakeSupabase';

// #1360 (docs/acceptance/children-load-error-1360-2026-12-21.md): ошибка чтения детей, групп тренера или локаций
// не превращается в «у вас ничего нет» (выбор роли, гостевые разделы), а показывает ошибку с повтором.
const KIDS = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
const RAW = 'function public.my_children() does not exist (42883)';
const labels = async () => within(await screen.findByRole('navigation', { name: 'Разделы' })).getAllByRole('button').map(b => b.textContent);

describe('Разделы приложения при ошибке загрузки (#1360)', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { spy = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => spy.mockRestore());

  it('Р1 ошибка списка детей у родителя: «Профиль недоступен» и «Повторить», без гостевых разделов и сырого текста; повтор открывает разделы родителя', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = KIDS;
    fake.rpc.my_children = () => ({ error: { message: RAW } });
    const { container } = render(<App />);
    expect(await screen.findByText('Профиль недоступен')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/42883|my_children/);
    expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
    delete fake.rpc.my_children;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await labels()).toEqual(['Ребенок', 'Расписание', 'Матчи', 'Оплата', 'Профиль']);
  });

  it('Р2 сбой сети при чтении детей: тоже ошибка с повтором, а не выбор роли', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: null }];
    fake.rpc.my_children = () => Promise.reject(new Error('Failed to fetch'));
    const { container } = render(<App />);
    expect(await screen.findByText('Профиль недоступен')).toBeInTheDocument();
    expect(container.textContent).not.toContain('Failed to fetch');
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });

  it('начало долгов неизвестно после отказа в сохранении (0486): разделы закрыты, «Повторить» читает месяц заново', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = KIDS;
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-09-01' });
    render(<App />);
    await labels();
    act(() => clubDebtStartLost(new Error('Failed to fetch')));
    expect(await screen.findByText('Профиль недоступен')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
    fake.rpc.club_debt_start = () => ({ debt_start: '2026-11-01' });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await labels();
    expect(DEBT_START).toBe('2026-11-01');
    clubDebtStartReset();
  });

  it('Р3 успешный пустой ответ остается «детей нет»: родитель без детей видит свои разделы, ошибки нет', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'about' }];
    fake.rpc.my_children = () => [];
    render(<App />);
    expect(await labels()).toEqual(['О клубе', 'Расписание']);
    expect(screen.queryByText('Профиль недоступен')).toBeNull();
  });

  it('Р4 ошибка групп тренера: не показываем тренеру разделы родителя или гостя', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.errors.coach_groups = 'permission denied for table coach_groups';
    render(<App />);
    expect(await screen.findByText('Профиль недоступен')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Разделы' })).toBeNull();
  });

  it('Р5 ошибка локаций: локальный администратор не теряет «Кассу» молча', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = [];
    fake.rpc.my_locations = () => ({ error: { message: 'boom' } });
    render(<App />);
    expect(await screen.findByText('Профиль недоступен')).toBeInTheDocument();
  });
});
