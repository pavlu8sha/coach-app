import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { supabase } from '../lib/supabase';
import Admin from './Admin';
import ParentsRoster from './ParentsRoster';

const parent = (id: string, name: string) => ({ id, display_name: name, telegram_id: '9223372036854775807', chosen_role: 'parent', is_admin: false });
const player = (id: string, name: string, group_id: string | null = 'g1') => ({ id, full_name: name, group_id });
const pair = (user_id: string, player_id: string) => ({ user_id, player_id });
const fixture = () => ({
  actor_id: 'u', club_id: 'c1',
  users: [parent('u1', 'Анна'), parent('u2', 'Борис'), parent('u3', 'Вера')],
  unknown_users: [{ ...parent('u4', 'Гость без клуба'), linked_count: 1, pending_count: 0 },
    { ...parent('u5', 'Запрос без клуба'), linked_count: 0, pending_count: 1 }],
  guards: [pair('u1','p1')], reqs: [pair('u3','p2')],
  players: [player('p1','Алексей Петров'), player('p2','Мария Сидорова'), player('p3','Олег Иванов',null), player('p4','Михаил Иванов')],
  groups: [{ id: 'g1', name: 'U9' }], covered_players: ['p1','p4'],
});
afterEach(() => { delete (supabase as any).auth.onAuthStateChange; });

describe('Запросы → Родители', () => {
  it('актуальные подтвержденные связи, ожидание, сироты и отдельная диагностика клуба', async () => {
    fake.db.link_requests = [];
    fake.db.data_requests = [];
    fake.rpc.parents_roster_snapshot = fixture;
    render(<Admin />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Родители' }));
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
    expect(screen.getByText('Анна')).toBeInTheDocument();
    expect(screen.getByText('Алексей Петров')).toBeInTheDocument();
    expect(screen.getByText('Вошли, но ребенка не привязали')).toBeInTheDocument();
    expect(screen.getByText('Борис')).toBeInTheDocument();
    expect(screen.getByText('Запрос ждет подтверждения: Мария Сидорова')).toBeInTheDocument();
    expect(screen.getByText('Дети без привязанного родителя (2)')).toBeInTheDocument();
    expect(screen.getByText('Олег Иванов')).toBeInTheDocument();
    expect(screen.queryByText('Михаил Иванов')).toBeNull();
    const diagnostic = screen.getByText('Родители: клуб не определен').closest('details')!;
    fireEvent.click(within(diagnostic).getByText('Родители: клуб не определен'));
    expect(within(diagnostic).getByText('Гость без клуба')).toBeInTheDocument();
    expect(within(diagnostic).getByText('Привязан')).toBeInTheDocument();
    expect(within(diagnostic).getByText('Ждет')).toBeInTheDocument();
    expect(within(diagnostic).queryByRole('button', { name: /Напомнить/ })).toBeNull();
    expect(fake.rpcCalls('parents_roster_snapshot')).toHaveLength(1);
  });

  it('ошибка RPC и повтор: не отображает ложный нулевой список', async () => {
    fake.rpc.parents_roster_snapshot = () => ({ error: { message: 'forbidden' } });
    render(<ParentsRoster />);
    await screen.findByText('Не удалось загрузить родителей');
    expect(screen.queryByText('Привязали ребенка (0)')).toBeNull();
    fake.rpc.parents_roster_snapshot = fixture;
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Привязали ребенка (1)')).toBeInTheDocument();
  });

  it.each([
    () => ({ ...fixture(), actor_id: 'wrong' }),
    () => ({ ...fixture(), users: null }),
    () => ({ ...fixture(), unknown_users: [{ ...fixture().users[0], linked_count: 0, pending_count: 0 }] }),
    () => ({ ...fixture(), covered_players: [] }),
    () => ({ ...fixture(), guards: [pair('foreign','p1')] }),
    () => [fixture()],
  ])('не отображает некорректный или чужой снимок', async get => {
    fake.rpc.parents_roster_snapshot = get;
    render(<ParentsRoster />);
    await screen.findByText('Не удалось загрузить родителей');
    expect(screen.queryByText('Анна')).toBeNull();
    expect(screen.queryByText('Привязали ребенка (0)')).toBeNull();
  });

  it('поздний ответ старого аккаунта не виден после смены актера', async () => {
    let resolve!: (x: unknown) => void;
    let callback!: (event: string, session: unknown) => void;
    (supabase as any).auth.onAuthStateChange = (fn: typeof callback) => {
      callback = fn;
      return { data: { subscription: { unsubscribe() {} } } };
    };
    fake.rpc.parents_roster_snapshot = () => new Promise(ok => { resolve = ok; });
    render(<ParentsRoster />);
    await waitFor(() => expect(fake.rpcCalls('parents_roster_snapshot')).toHaveLength(1));
    fake.user = { id: 'new' };
    fake.rpc.parents_roster_snapshot = () => ({ ...fixture(), actor_id: 'new', users: [], guards: [], reqs: [], unknown_users: [], players: [], covered_players: [] });
    act(() => callback('SIGNED_IN', { user: { id: 'new' } }));
    expect(await screen.findByText('Привязали ребенка (0)')).toBeInTheDocument();
    await act(async () => resolve(fixture()));
    expect(screen.queryByText('Анна')).toBeNull();
    expect(screen.getByText('Привязали ребенка (0)')).toBeInTheDocument();
  });
});

// docs/LINK_REMINDER_ACCEPTANCE.md, Н1–Н7
describe('напоминание о привязке', () => {
  const TEXT = 'Привяжите профиль ребенка в KicksApp.';
  const list = (block: string | null = null, last_state: string | null = null) => () => ({ text: TEXT, parents: [{ user_id: 'u2', block, last_at: null, last_state }, { user_id: 'u3', block: 'pending', last_at: null, last_state: null }] });
  const open = async () => {
    fake.rpc.parents_roster_snapshot = fixture;
    render(<ParentsRoster />);
    fireEvent.click(await screen.findByText('Вошли, но ребенка не привязали'));
  };
  const btn = () => screen.findByRole('button', { name: 'Напомнить: Борис' });

  it('Н1: предпросмотр с получателем и текстом; отмена ничего не отправляет', async () => {
    fake.rpc.link_reminder_list = list();
    await open();
    fireEvent.click(await btn());
    const d = within(await screen.findByRole('dialog'));
    expect(d.getByText('Напомнить: Борис?')).toBeInTheDocument();
    expect(d.getByText(TEXT)).toBeInTheDocument();
    fireEvent.click(d.getByRole('button', { name: /Отмена|Назад|Не сейчас/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.rpcCalls('link_reminder_send')).toHaveLength(0);
    // Н3: у ожидающей заявки кнопки нет
    expect(screen.queryByRole('button', { name: 'Напомнить: Вера' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Напомнить/ })).toHaveLength(1);
  });

  it('#1498: список родителей не ждет напоминаний; отказ и повтор только в их блоке', async () => {
    let answer!: (x: unknown) => void;
    fake.rpc.link_reminder_list = () => new Promise(ok => { answer = ok; });
    await open();
    expect(screen.getByText('Анна')).toBeInTheDocument();
    expect(screen.getByText('Загружаю напоминания…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Напомнить/ })).toBeNull();
    await act(async () => answer({ error: { message: 'boom' } }));
    expect(await screen.findByText('Напоминания не загрузились.')).toBeInTheDocument();
    expect(screen.queryByText('Загружаю напоминания…')).toBeNull();
    expect(screen.getByText('Анна')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Загружаю напоминания…')).toBeInTheDocument();
    await act(async () => answer(list()()));
    expect(await btn()).toBeEnabled();
    expect(fake.rpcCalls('parents_roster_snapshot')).toHaveLength(1);
  });

  it('#1498: пока шли напоминания, вошел другой человек: их не показываем', async () => {
    let answer!: (x: unknown) => void;
    fake.rpc.link_reminder_list = () => new Promise(ok => { answer = ok; });
    await open();
    fake.user = { id: 'other' };
    await act(async () => answer(list()()));
    expect(await screen.findByText('Напоминания не загрузились.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Напомнить/ })).toBeNull();
  });

  it('Н7: после отправки видно «в очереди», кнопка исчезает', async () => {
    fake.rpc.link_reminder_list = list();
    fake.rpc.link_reminder_send = () => { fake.rpc.link_reminder_list = list('recent', 'pending'); return { sent: true, block: null }; };
    await open();
    fireEvent.click(await btn());
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить' }));
    expect(await screen.findByText('Напоминание поставлено в очередь: Борис')).toBeInTheDocument();
    expect(await screen.findByText(/Напоминание в очереди\. Напоминать можно раз в сутки\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Напомнить: Борис' })).toBeNull();
    expect(screen.queryByText(/доставлено/i)).toBeNull();
  });

  it('Н5: родитель успел отправить заявку: причина и свежий список', async () => {
    fake.rpc.link_reminder_list = list();
    fake.rpc.link_reminder_send = () => ({ sent: false, block: 'pending' });
    await open();
    fireEvent.click(await btn());
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить' }));
    expect(await screen.findByText('Не отправлено: Борис. Заявка уже пришла и ждет подтверждения.')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('parents_roster_snapshot')).toHaveLength(2));
  });

  it('Н6: сбой сети: повтор идет с тем же ключом', async () => {
    fake.rpc.link_reminder_list = list();
    fake.rpc.link_reminder_send = () => ({ error: { message: 'Failed to fetch' } });
    await open();
    for (let i = 1; i <= 2; i++) {
      fireEvent.click(await btn());
      fireEvent.click(await screen.findByRole('button', { name: 'Отправить' }));
      await waitFor(() => expect(fake.rpcCalls('link_reminder_send')).toHaveLength(i));
      expect(await screen.findByText(/второе сообщение не уйдет/)).toBeInTheDocument();
    }
    const keys = fake.rpcCalls('link_reminder_send').map((c: any) => (c.args ?? c).p_request);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it.each([
    ['notifications_off', 'Уведомления бота отключены: напишите лично.'], ['bot_closed', 'Бот не может написать этому человеку: напишите лично.'],
    ['no_consent', 'Ребенок привязан, но согласие родителя не действует.'],
  ])('Н3, Н4: %s: причина вместо кнопки', async (b, text) => {
    fake.rpc.link_reminder_list = list(b);
    await open();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Напомнить/ })).toBeNull();
  });

  it('не отправлено: видно и можно повторить', async () => {
    fake.rpc.link_reminder_list = list(null, 'failed');
    await open();
    expect(await screen.findByText('Напоминание не отправлено')).toBeInTheDocument();
    expect(await btn()).toBeEnabled();
  });

  it('функций в базе нет: экран как раньше; ошибка списка: родители видны, есть повтор', async () => {
    fake.rpc.link_reminder_list = () => ({ error: { code: 'PGRST202', message: 'Could not find the function' } });
    await open();
    expect(screen.getByText('Не привязан')).toBeInTheDocument();
    expect(screen.queryByText('Напоминания не загрузились.')).toBeNull();
    cleanup();
    fake.rpc.link_reminder_list = () => ({ error: { message: 'boom' } });
    await open();
    expect(await screen.findByText('Напоминания не загрузились.')).toBeInTheDocument();
    fake.rpc.link_reminder_list = list();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await btn()).toBeInTheDocument();
  });
});
