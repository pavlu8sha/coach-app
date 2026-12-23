import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { resetStartParam } from './lib/startParam';
import { equipmentWanted, rememberEquipment } from './lib/equipmentLink';
import { saveSnapshot } from './nav/storage';
import { backStack } from './nav';

// Ссылка t.me/<бот>?startapp=equipment (docs/EQUIPMENT_LINK_ACCEPTANCE.md, Э1–Э5)
const KID = { user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', club_id: 'club1', status: 'active' } };
const user = (chosen_role: string | null, is_admin = false) => { fake.db.users = [{ id: 'u', is_admin, chosen_role }]; };
const tg = (start_param?: string) => {
  (window as any).Telegram = { WebApp: { initData: 'x', initDataUnsafe: { start_param }, ready: () => {}, expand: () => {}, close: () => {}, themeParams: {}, setHeaderColor: () => {}, setBackgroundColor: () => {}, onEvent: () => {}, offEvent: () => {} } };
  resetStartParam();
};
const orders = () => { fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] }); };
const roles = () => {
  fake.rpc.set_my_role = (a: { r: string }) => { fake.db.users![0].chosen_role = a.r; return null; };
};
const bar = async () => within(await screen.findByRole('navigation', { name: 'Разделы' }));
const current = async () => (await bar()).getAllByRole('button').filter(b => b.getAttribute('aria-current') === 'page').map(b => b.textContent);
const opened = () => screen.findByRole('button', { name: 'Заказать экипировку' });
const closed = () => expect(screen.queryByRole('heading', { name: 'Экипировка' })).toBeNull();
const LINK_KID = { name: 'Подключите профиль ребенка' };

afterEach(() => { delete (window as any).Telegram; resetStartParam(); });

describe('ссылка на экипировку', () => {
  it('Э1: родитель с ребенком попадает сразу в «Экипировку» при любой прошлой вкладке; «Назад» ведет в профиль; повторно не открывается', async () => {
    user('parent'); fake.db.player_guardians = [KID]; orders();
    saveSnapshot('u', 'real', { v: 1, active: 'payments', day: new Date().toLocaleDateString('en-CA'), stacks: { payments: [{ screen: 'payments', params: {}, ui: {}, scrollY: 0 }] } } as never);
    tg('equipment');
    render(<App />);
    expect(await opened()).toBeInTheDocument();
    expect(await current()).toEqual(['Профиль']);
    expect(equipmentWanted('u')).toBe(false);
    backStack().invoke();
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeInTheDocument();
    fireEvent.click((await bar()).getByRole('button', { name: 'Расписание' }));
    await waitFor(async () => expect(await current()).toEqual(['Расписание']));
    closed();
  });

  it('Э2: новый человек: роль → привязка → «Экипировка» открывается сама, когда ребенок подтвержден', async () => {
    user(null); fake.db.player_guardians = []; orders(); roles();
    tg('equipment');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /^Родитель/ }));
    expect(await screen.findByRole('heading', LINK_KID)).toBeInTheDocument();
    closed();
    // администратор подтвердил, пока открыт поиск; после «Назад» главная перечитывает детей
    fireEvent.click(screen.getByRole('button', { name: 'Найти ребенка' }));
    await screen.findByRole('button', { name: 'Назад' });
    fake.db.player_guardians = [KID];
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await opened()).toBeInTheDocument();
    expect(await current()).toEqual(['Профиль']);
  });

  it('Э3: подтвердили позже: следующее открытие без ссылки ведет в «Экипировку» один раз', async () => {
    user('parent'); fake.db.player_guardians = []; orders();
    tg('equipment');
    const first = render(<App />);
    await screen.findByRole('heading', LINK_KID);
    first.unmount();
    // открыли еще раз, пока не подтвердили: намерение сохраняется
    tg();
    const second = render(<App />);
    await screen.findByRole('heading', LINK_KID);
    second.unmount();
    fake.db.player_guardians = [KID];
    tg();
    render(<App />);
    expect(await opened()).toBeInTheDocument();
    expect(equipmentWanted('u')).toBe(false);
  });

  it('Э3: запись другого пользователя экран не открывает', async () => {
    user('parent'); fake.db.player_guardians = [KID]; orders();
    rememberEquipment('другой');
    tg();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    closed();
  });

  it('Э4: гостю показан выбор роли; «Родитель» ведет к привязке, намерение сохранено', async () => {
    user('guest'); fake.db.player_guardians = []; roles();
    tg('equipment');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /^Родитель/ }));
    expect(await screen.findByRole('heading', LINK_KID)).toBeInTheDocument();
    expect(equipmentWanted('u')).toBe(true);
  });

  it('Э4: новый человек выбрал «Гость»: ссылка забыта', async () => {
    user(null); fake.db.player_guardians = []; roles();
    tg('equipment');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /^Гость/ }));
    await waitFor(async () => expect(await current()).toEqual(['О клубе']));
    expect(equipmentWanted('u')).toBe(false);
  });

  it('Э5: тренер с ребенком переходит в режим «Родитель»', async () => {
    user('coach'); orders();
    fake.db.coach_groups = [{ user_id: 'u', groups: { id: 'g1', name: 'U9' } }];
    fake.db.groups = [{ id: 'g1', name: 'U9' }];
    fake.db.player_guardians = [KID];
    tg('equipment');
    render(<App />);
    expect(await opened()).toBeInTheDocument();
    expect(screen.getByText('Режим: родитель')).toBeInTheDocument();
  });

  it.each([['администратор', 'parent', true], ['ребенок', 'child', false]] as const)('Э5: %s остается на своем экране', async (_n, role, admin) => {
    user(role, admin); fake.db.player_guardians = [];
    tg('equipment');
    render(<App />);
    await bar();
    await waitFor(() => expect(equipmentWanted('u')).toBe(false));
    closed();
    expect(screen.queryByRole('button', { name: /^Гость/ })).toBeNull();
  });
});
