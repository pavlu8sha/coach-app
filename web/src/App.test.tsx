import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { mockShellAuth } from './test/shellAuth';
import { fake } from './test/fakeSupabase';
import { resetStartParam } from './lib/startParam';
import { saveSnapshot } from './nav/storage';

const CG = [{ user_id: 'u', groups: { id: 'g1', name: 'U9' } }];
const GROUPS = [{ id: 'g1', name: 'U9' }];

// Панель видна после загрузки роли; подписи пунктов в порядке показа
async function bar() {
  const nav = await screen.findByRole('navigation', { name: 'Разделы' });
  return within(nav);
}
const labels = async () => (await bar()).getAllByRole('button').map(b => b.textContent);
const current = async () => (await bar()).getAllByRole('button').filter(b => b.getAttribute('aria-current') === 'page').map(b => b.textContent);

describe('детский календарь в расписании', () => {
  async function openSchedule(mode: string, linked: boolean) {
    if (mode === 'кнопка') {
      fireEvent.click((await bar()).getByRole('button', { name: 'Расписание' }));
    } else {
      vi.stubGlobal('innerWidth', 390);
      if (linked) fireEvent.click((await bar()).getByRole('button', { name: 'Матчи' }));
      else await bar();
      const content = await screen.findByRole('main');
      const start = { identifier: 7, clientX: 250, clientY: 220 };
      const end = { ...start, clientX: 100 };
      fireEvent.touchStart(content, { touches: [start] });
      fireEvent.touchMove(content, { touches: [end] });
      fireEvent.touchEnd(content, { changedTouches: [end], touches: [] });
    }
    expect(await current()).toEqual(['Расписание']);
  }

  it.each(['кнопка', 'свайп'])('показывает свое приглашение и мероприятия только для чтения, без ID в RPC (%s)', async mode => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'child' }];
    fake.db.child_links = [{ user_id: 'u', player_id: 'own', players: { id: 'own', full_name: 'Саша', groups: { name: 'U9' } } }];
    const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tbilisi' });
    fake.rpc.child_calendar = () => [
      { event_id: 'extra:1', event_date: date, event_type: 'training', event_time: '14:35:00', title: 'Дополнительная тренировка', event_status: 'upcoming' },
      { event_id: 'match:m1', event_date: date, event_type: 'match', event_time: '17:30', title: 'Матч с Зарей', event_status: 'invited' },
      { event_id: 'club_event:e1', event_date: date, event_type: 'club_event', title: 'Поход в парк', event_status: 'upcoming' },
      { event_id: 'camp:c1', event_date: date, event_type: 'camp', title: 'Зимний сбор', event_status: 'upcoming' },
    ];
    render(<App />);
    await openSchedule(mode, true);
    expect(await screen.findByRole('heading', { name: 'Мой календарь' })).toBeInTheDocument();
    expect(await screen.findByText('Матч с Зарей')).toBeInTheDocument();
    const cards = screen.getAllByRole('article');
    expect(within(cards[0]).getByText('Дополнительная тренировка')).toBeInTheDocument();
    expect(within(cards[0]).getByText(/14:35/)).toBeInTheDocument();
    expect(within(cards[1]).getByText('Матч с Зарей')).toBeInTheDocument();
    expect(within(cards[2]).queryByText(/00:00/)).not.toBeInTheDocument();
    expect(screen.getByText('Приглашение')).toBeInTheDocument();
    expect(screen.getByText('Поход в парк')).toBeInTheDocument();
    expect(screen.getByText('Зимний сбор')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Ребенок' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Запись на занятия' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Записать|Отменить|Оплатить/ })).toBeNull();
    // при свайпе соседняя вкладка «Матчи» тоже читает child_calendar (предстоящие по приглашению): каждый вызов без ID игрока
    expect(fake.rpcCalls('child_calendar').length).toBeGreaterThan(0);
    for (const args of fake.rpcCalls('child_calendar')) expect(args).toEqual({ p_from: expect.any(String), p_to: expect.any(String) });
    expect(fake.rpcCalls('parent_calendar')).toHaveLength(0);
  });

  it.each(['кнопка', 'свайп'])('не открывает персональный календарь и не вызывает RPC без привязки (%s)', async mode => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'child' }];
    fake.db.child_links = [];
    render(<App />);
    await openSchedule(mode, false);
    expect(await screen.findByText('Пока пусто')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Расписание' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Мой календарь' })).toBeNull();
    expect(fake.rpcCalls('child_calendar')).toHaveLength(0);
  });
});

describe('тренер: переходы из «Сегодня» в журнал', () => {
  const other = { id: 'g2', name: 'U10' };
  const previousDay = '2026-03-04';
  const lessonDay = '2026-03-11';
  const open = () => screen.findByRole('button', { name: 'Все отметки' });
  const date = () => screen.findByLabelText('Дата');
  const group = () => screen.findByRole('combobox', { name: 'Группа' });
  const back = () => fireEvent.click(screen.getByRole('button', { name: 'Назад' }));

  beforeEach(() => {
    fake.db.users = [{ id: 'u', club_id: 'synthetic-club', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = [...GROUPS, other];
    fake.db.weekly_schedule = [GROUPS[0], other].map(g => ({
      id: 'schedule-' + g.id, group_id: g.id, weekday: 3, starts_at: '16:00', ends_at: '17:30', kind: 'Групповая',
    }));
    fake.rpc.coach_today_club = ({ p_block }) => ({ club_id: 'synthetic-club', time_zone: 'Asia/Tbilisi', week_start: '2026-03-09', week_end: '2026-03-15', day: lessonDay, assigned: true, items: p_block === 'day' ? [{
      day: lessonDay, time: '16:00', original: '16:00', name: 'U9', gid: 'g1',
      mine: true, ambiguous: false, cancelled: false, missing: 1, total: 4,
    }] : [] });
  });

  async function chooseJournalState() {
    const opener = await open();
    opener.focus();
    fireEvent.click(opener);
    fireEvent.change(await date(), { target: { value: previousDay } });
    fireEvent.change(await group(), { target: { value: other.id } });
    fireEvent.click(screen.getByRole('tab', { name: 'Индивидуальные' }));
    expect(await date()).toHaveValue(previousDay);
    back();
    return await open();
  }

  it('обычный вход сохраняет выбранные дату, вкладку и группу, возвращая фокус на «Все отметки»', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Сегодня' }));
    const opener = await chooseJournalState();
    await waitFor(() => expect(opener).toHaveFocus());
    fireEvent.click(opener);
    expect(await date()).toHaveValue(previousDay);
    expect(screen.getByRole('tab', { name: 'Индивидуальные' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Группы' }));
    expect(await group()).toHaveValue(other.id);
  });

  it('переход с занятия намеренно меняет все три поля на его дату, группу и вкладку', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Сегодня' }));
    await chooseJournalState();
    fireEvent.click(await screen.findByRole('button', { name: /16:00.*U9/ }));
    expect(await date()).toHaveValue(lessonDay);
    expect(screen.getByRole('tab', { name: 'Группы' })).toHaveAttribute('aria-selected', 'true');
    expect(await group()).toHaveValue('g1');
  });
});

describe('нижняя панель по ролям', () => {
  it('тренер видит «Посещаемость» и «Еще», активный пункт подсвечен', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    render(<App />);
    expect(await labels()).toEqual(['Отметки', 'Матчи', 'Посещаемость', 'Группа', 'Еще']);
    expect(await current()).toEqual(['Отметки']);
    fireEvent.click((await bar()).getByRole('button', { name: 'Посещаемость' }));
    expect(await current()).toEqual(['Посещаемость']);
  });

  it('«Посещаемость» открывает статистику групп, «Учет» — журнал тренеров только для просмотра', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    render(<App />);
    fireEvent.click((await bar()).getByRole('button', { name: 'Посещаемость' }));
    expect(await screen.findByRole('tab', { name: 'Матчи' })).toBeInTheDocument();
    fireEvent.click((await bar()).getByRole('button', { name: 'Еще' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Учет/ }));
    expect(await screen.findByRole('heading', { name: 'Учет' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Месяц' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Проведена|Изменить/ })).not.toBeInTheDocument();
    expect(await current()).toEqual(['Еще']);
  });

  it('тренер-родитель: панель тренера прежняя, «Посещаемость» на месте, есть переключатель', async () => {
    try { localStorage.removeItem('ks.parentMode'); } catch { /* нет хранилища */ }
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    render(<App />);
    expect(await labels()).toEqual(['Отметки', 'Матчи', 'Посещаемость', 'Группа', 'Еще']);
    expect(screen.getByText('Режим: тренер')).toBeInTheDocument();
  });

  it('тренер-родитель: переключение в кабинет родителя и обратно, выбор запоминается', async () => {
    try { localStorage.removeItem('ks.parentMode'); } catch { /* нет хранилища */ }
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    const { unmount } = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Кабинет родителя' }));
    expect(await labels()).toEqual(['Ребенок', 'Расписание', 'Матчи', 'Оплата', 'Профиль']);
    expect(screen.getByText('Режим: родитель')).toBeInTheDocument();
    unmount();
    render(<App />);
    expect(await labels()).toEqual(['Ребенок', 'Расписание', 'Матчи', 'Оплата', 'Профиль']);
    fireEvent.click(await screen.findByRole('button', { name: 'Вернуться к тренеру' }));
    expect(await labels()).toEqual(['Отметки', 'Матчи', 'Посещаемость', 'Группа', 'Еще']);
    expect(await current()).toEqual(['Отметки']);
    try { localStorage.removeItem('ks.parentMode'); } catch { /* нет хранилища */ }
  });

  it('обычный тренер, обычный родитель и администратор переключателя не видят', async () => {
    try { localStorage.setItem('ks.parentMode', '1'); } catch { /* нет хранилища */ }
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    const a = render(<App />);
    expect(await labels()).toEqual(['Отметки', 'Матчи', 'Посещаемость', 'Группа', 'Еще']);
    expect(screen.queryByText(/Режим:/)).not.toBeInTheDocument();
    a.unmount();
    fake.db.coach_groups = [];
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    const b = render(<App />);
    expect(await labels()).toEqual(['Ребенок', 'Расписание', 'Матчи', 'Оплата', 'Профиль']);
    expect(screen.queryByText(/Режим:/)).not.toBeInTheDocument();
    b.unmount();
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null }];
    render(<App />);
    expect(await labels()).toContain('Еще');
    expect(screen.queryByText(/Режим:/)).not.toBeInTheDocument();
    try { localStorage.removeItem('ks.parentMode'); } catch { /* нет хранилища */ }
  });

  it('тренер с локациями Гио: разделы тренера и «Касса» на нижней панели', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    fake.rpc.my_locations = () => ['Исани', 'Отрачала'];
    render(<App />);
    expect(await labels()).toEqual(['Отметки', 'Матчи', 'Посещаемость', 'Группа', 'Еще', 'Касса']);
    fireEvent.click((await bar()).getByRole('button', { name: 'Касса' }));
    expect(await screen.findByText('Касса: Исани, Отрачала')).toBeInTheDocument();
  });

  it('администратор не получает пункты тренера на нижней панели', async () => {
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null }];
    fake.db.groups = GROUPS;
    render(<App />);
    const l = await labels();
    expect(l).not.toContain('Учет');
    expect(l).not.toContain('Посещаемость');
    expect(l).toContain('Еще');
  });

  it('гость без групп видит только «О клубе» и «Расписание»', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'guest' }];
    render(<App />);
    expect(await labels()).toEqual(['О клубе', 'Расписание']);
  });
});

// Условия приемки: docs/ROLE_SELECT_ACCEPTANCE.md (#704 №8, №9; #705 №13, №14)
describe('ссылка на сбор (условие 62, редакция 03.12.2026)', () => {
  afterEach(() => { delete (window as any).Telegram; resetStartParam(); });
  it('родитель с детьми: приложение открывается на «Профиль → О клубе → Winter Camp» с кнопкой «Записаться»', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', club_id: 'club1', status: 'active' } }];
    (window as any).Telegram = { WebApp: { initData: 'x', initDataUnsafe: { start_param: 'camp_surami-2027' }, ready: () => {}, expand: () => {}, close: () => {}, themeParams: {}, setHeaderColor: () => {}, setBackgroundColor: () => {}, onEvent: () => {}, offEvent: () => {} } };
    resetStartParam();
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Записаться' })).toBeInTheDocument();
    expect(await current()).toEqual(['Профиль']);
    expect(screen.getByRole('heading', { name: /Winter Camp/ })).toBeInTheDocument();
  });
});

describe('ссылка на сбор при восстановленной вкладке (условие 62а, 04.12.2026)', () => {
  afterEach(() => { delete (window as any).Telegram; resetStartParam(); });
  const tg = () => { (window as any).Telegram = { WebApp: { initData: 'x', initDataUnsafe: { start_param: 'camp_surami-2027' }, ready: () => {}, expand: () => {}, close: () => {}, themeParams: {}, setHeaderColor: () => {}, setBackgroundColor: () => {}, onEvent: () => {}, offEvent: () => {} } }; resetStartParam(); };
  const parent = () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', club_id: 'club1', status: 'active' } }];
  };
  const saved = (active: string) => saveSnapshot('u', 'real', { v: 1, active, day: new Date().toLocaleDateString('en-CA'), stacks: { [active]: [{ screen: active, params: {}, ui: {}, scrollY: 0 }] } } as never);
  it.each(['profile', 'schedule', 'payments'])('последняя вкладка «%s»: ссылка все равно открывает «Профиль → О клубе → Winter Camp»', async tab => {
    parent();
    saved(tab);
    tg();
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Записаться' })).toBeInTheDocument();
    expect(await current()).toEqual(['Профиль']);
    expect(screen.getByRole('heading', { name: /Winter Camp/ })).toBeInTheDocument();
  });
  it('ссылка обрабатывается один раз за запуск: после «Назад» экран снова не открывается', async () => {
    parent();
    saved('schedule');
    tg();
    render(<App />);
    await screen.findByRole('button', { name: 'Записаться' });
    fireEvent.click((await bar()).getByRole('button', { name: 'Расписание' }));
    await waitFor(async () => expect(await current()).toEqual(['Расписание']));
    expect(screen.queryByRole('button', { name: 'Записаться' })).toBeNull();
  });
  it('чужой параметр запуска и родитель без детей: ссылка игнорируется', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = [];
    tg();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Записаться' })).toBeNull();
  });
  it('без ссылки восстановленная вкладка остается как была', async () => {
    parent();
    saved('schedule');
    render(<App />);
    await waitFor(async () => expect(await current()).toEqual(['Расписание']));
  });
});

// docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md, О1–О4: «Открыть приложение» под сообщением о записи (?open=booking)
describe('кнопка из бота открывает «Запись на занятия»', () => {
  const kids = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', club_id: 'club1', status: 'active' } }];
  const open = () => { window.history.replaceState(null, '', '/?open=booking#tgWebAppData=abc'); resetStartParam(); };
  const saved = (active: string) => saveSnapshot('u', 'real', { v: 1, active, day: new Date().toLocaleDateString('en-CA'), stacks: { [active]: [{ screen: active, params: {}, ui: {}, scrollY: 0 }] } } as never);
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    resetStartParam();
    try { localStorage.removeItem('ks.parentMode'); } catch { /* нет хранилища */ }
  });
  it('родитель: «Расписание» на вкладке «Запись на занятия» даже при другой последней вкладке', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = kids;
    saved('payments');
    open();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Запись на занятия' })).toBeInTheDocument();
    expect(await current()).toEqual(['Расписание']);
  });
  it('один раз за запуск: после выбора «Календарь» и возврата в раздел запись снова не открывается', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.player_guardians = kids;
    open();
    render(<App />);
    await screen.findByRole('heading', { name: 'Запись на занятия' });
    fireEvent.click(screen.getByRole('tab', { name: 'Календарь' }));
    expect(await screen.findByRole('heading', { name: 'Календарь' })).toBeInTheDocument();
    fireEvent.click((await bar()).getByRole('button', { name: 'Оплата' }));
    await waitFor(async () => expect(await current()).toEqual(['Оплата']));
    fireEvent.click((await bar()).getByRole('button', { name: 'Расписание' }));
    expect(await screen.findByRole('heading', { name: 'Календарь' })).toBeInTheDocument();
  });
  it('тренер с детьми: переходит в режим «Родитель» и открывает «Запись на занятия»', async () => {
    try { localStorage.removeItem('ks.parentMode'); } catch { /* нет хранилища */ }
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    fake.db.player_guardians = kids;
    open();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Запись на занятия' })).toBeInTheDocument();
    expect(await labels()).toEqual(['Ребенок', 'Расписание', 'Матчи', 'Оплата', 'Профиль']);
    expect(await current()).toEqual(['Расписание']);
    expect(screen.getByText('Режим: родитель')).toBeInTheDocument();
  });
  it('тренер без детей и администратор: ссылка игнорируется', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'coach' }];
    fake.db.coach_groups = CG;
    fake.db.groups = GROUPS;
    open();
    const a = render(<App />);
    expect(await current()).toEqual(['Отметки']);
    expect(screen.queryByRole('heading', { name: 'Запись на занятия' })).toBeNull();
    a.unmount();
    fake.db.coach_groups = [];
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null }];
    open();
    render(<App />);
    expect(await labels()).toContain('Еще');
    expect(screen.queryByRole('heading', { name: 'Запись на занятия' })).toBeNull();
  });
});

describe('первый вход: выбор роли и переход в гостя', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { spy = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => spy.mockRestore());
  const saves = () => {
    fake.rpc.set_my_role = (a: { r: string }) => {
      const row = (fake.db.users ?? []).find(u => u.id === 'u');
      if (row) row.chosen_role = a.r;
      return null;
    };
  };
  const guestBar = () => waitFor(async () => expect(await labels()).toEqual(['О клубе', 'Расписание']));
  const WELCOME = 'Добро пожаловать в FC KickStart';

  it('новый пользователь выбирает «Родитель» и идет в кабинет родителя; после повторного открытия остается в роли', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: null }];
    saves();
    const first = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /^Родитель/ }));
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(screen.queryByText(WELCOME)).toBeNull();
    expect(fake.db.users[0].chosen_role).toBe('parent');
    first.unmount();
    // обновление страницы: роль читается из базы
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(screen.queryByText(WELCOME)).toBeNull();
  });

  it('роль не сохранилась (нет строки профиля): остаемся на выборе роли с понятной ошибкой, повтор возможен', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: null }];
    fake.rpc.set_my_role = () => ({ error: { message: 'profile_missing', code: 'P0002' } });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /^Родитель/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось найти ваш профиль');
    expect(screen.getByText(WELCOME)).toBeInTheDocument();
    saves();
    fireEvent.click(screen.getByRole('button', { name: /^Родитель/ }));
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
  });

  it('ошибка начального чтения профиля: экран ошибки с повтором, а не выбор роли', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: null }];
    fake.errors.users = 'users down';
    render(<App />);
    expect(await screen.findByText('Профиль недоступен')).toBeInTheDocument();
    expect(screen.queryByText(WELCOME)).toBeNull();
    fake.errors.users = '';
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: /^Родитель/ })).toBeInTheDocument();
  });

  it('сессия есть, строки профиля нет: полный вход восстанавливает ее один раз, без дублей', async () => {
    fake.db.users = [];
    saves();
    vi.stubGlobal('Telegram', {
      WebApp: {
        initData: 'signed-init-data',
        initDataUnsafe: { user: { first_name: 'Ivan' } },
        ready: () => undefined,
        expand: () => undefined,
        themeParams: {},
      },
    });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { username_only?: boolean };
      if (!body.username_only) fake.db.users = [{ id: 'u', is_admin: false, chosen_role: null }];
      return new Response(JSON.stringify({ token_hash: 'token-test' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const fullLogins = () => fetchMock.mock.calls.filter(([, init]) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { username_only?: boolean };
      return !body.username_only;
    });
    const first = render(<App />);
    expect(await screen.findByRole('button', { name: /^Родитель/ })).toBeInTheDocument();
    expect(fullLogins()).toHaveLength(1);
    expect(fake.db.users).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /^Родитель/ }));
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    first.unmount();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(fullLogins()).toHaveLength(1);
  });

  it('MyFCApp: без приглашения доступна демонстрация, повтор показывает реальную ошибку', async () => {
    fake.user = null;
    window.history.replaceState(null, '', '/?app=clubs');
    try {
      vi.stubGlobal('Telegram', { WebApp: { initData: 'signed-init-data', initDataUnsafe: {}, ready: () => undefined, expand: () => undefined, themeParams: {} } });
      const answer = (error: string) => new Response(JSON.stringify({ error }), { status: 403 });
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(answer('no_club_invite')).mockResolvedValueOnce(answer('other_club')));
      render(<App />);
      expect(await screen.findByText(/Посмотреть демоверсию/)).toBeInTheDocument();
      fireEvent.click(screen.getByText('Повторить вход'));
      expect(await screen.findByText('Аккаунт уже в другом клубе')).toBeInTheDocument();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it.each([
    ['no_club_invite', 'Откройте приглашение клуба'],
    ['other_club', 'Аккаунт уже в другом клубе'],
    ['club_link_inactive', 'Ссылка больше не действует'],
  ])('Э1/Э2: отказ входа %s — свой экран, без «Не получилось войти»', async (code, title) => {
    fake.user = null;
    vi.stubGlobal('Telegram', { WebApp: { initData: 'signed-init-data', initDataUnsafe: {}, ready: () => undefined, expand: () => undefined, themeParams: {} } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: code }), { status: 403, headers: { 'Content-Type': 'application/json' } })));
    render(<App />);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.queryByText('Не получилось войти')).toBeNull();
  });

  describe('создание клуба по ссылке (0446)', () => {
    const answers = (...list: [number, unknown][]) => {
      const mock = vi.fn(async (_i: RequestInfo | URL, _init?: RequestInit) => {
        const [status, body] = list.length > 1 ? list.shift()! : list[0];
        return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      });
      vi.stubGlobal('Telegram', { WebApp: { initData: 'signed', initDataUnsafe: {}, ready: () => undefined, expand: () => undefined, themeParams: {} } });
      vi.stubGlobal('fetch', mock);
      return mock;
    };
    const fill = async () => {
      fireEvent.change(await screen.findByLabelText('Название клуба'), { target: { value: ' Клуб Мечта ' } });
      fireEvent.change(screen.getByLabelText('Валюта'), { target: { value: 'RUB' } });
      fireEvent.change(screen.getByLabelText('Время клуба по городу'), { target: { value: 'Europe/Moscow' } });
    };
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Создать клуб' }));

    it('повтор сохранения цвета не создает клуб заново', async () => {
      fake.user = null;
      const mock = answers([403, { error: 'create_club' }], [200, { token_hash: 't', created_club_id: 'new' }]);
      fake.rpc.club_setting_write = () => ({ error: { message: 'offline' } });
      render(<App />);
      await fill();
      expect(screen.getByRole('radio', { name: /MyFCApp/ })).toBeChecked();
      fireEvent.click(screen.getByRole('radio', { name: 'Красный' }));
      fake.user = { id: 'u' };
      send();
      const retry = await screen.findByText('Сохранить цвет еще раз');
      fake.rpc.club_setting_write = () => null;
      fireEvent.click(retry);
      await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toHaveLength(2));
      expect(fake.rpcCalls('club_setting_write')[1]).toMatchObject({ expected_club: 'new', setting_value: '#c8102e' });
      expect(mock.mock.calls.filter(([, init]) => String(init?.body).includes('"create_club"'))).toHaveLength(1);
    });

    it('потерянный ответ и обычный вход не меняют цвет клуба', async () => {
      fake.user = null;
      answers([403, { error: 'create_club' }], [500, {}], [200, { token_hash: 't' }]);
      render(<App />);
      await fill();
      send();
      await screen.findByRole('alert');
      fake.user = { id: 'u' };
      send();
      expect(await screen.findByText(/Подтвердить цвет не удалось/)).toBeInTheDocument();
      expect(screen.queryByText('Сохранить цвет еще раз')).toBeNull();
      fireEvent.click(screen.getByText('Продолжить'));
      expect(fake.rpcCalls('club_setting_write')).toHaveLength(0);
    });

    it('К1, К2: форма, проверка полей, создание и вход', async () => {
      fake.user = null;
      const mock = answers([403, { error: 'create_club' }], [200, { token_hash: 't' }]);
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Создайте свой клуб' })).toBeInTheDocument();
      send();
      expect(screen.getByRole('alert')).toHaveTextContent('Укажите название клуба.');
      fireEvent.change(screen.getByLabelText('Название клуба'), { target: { value: 'Клуб' } });
      send();
      expect(screen.getByRole('alert')).toHaveTextContent('Выберите валюту.');
      expect(mock).toHaveBeenCalledTimes(1);
      await fill();
      fake.user = { id: 'u' };
      fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null }];
      send();
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Создайте свой клуб' })).toBeNull());
      expect(JSON.parse(String(mock.mock.calls[1][1]?.body))).toEqual({ initData: 'signed', create_club: { title: 'Клуб Мечта', short_title: null, currency: 'RUB', time_zone: 'Europe/Moscow' } });
    });

    it('К8: ошибка сервера оставляет введенное; К4: сгоревшая ссылка открывает свой экран', async () => {
      fake.user = null;
      answers([403, { error: 'create_club' }], [500, { error: 'club_create' }], [403, { error: 'club_link_inactive' }]);
      render(<App />);
      await fill();
      send();
      expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось создать клуб.');
      expect(screen.getByLabelText('Название клуба')).toHaveValue(' Клуб Мечта ');
      send();
      expect(await screen.findByRole('heading', { name: 'Ссылка больше не действует' })).toBeInTheDocument();
    });

    // 0457, раздел Г: гость Kickstart с сохраненной сессией
    const byLink = () => vi.stubGlobal('Telegram', { WebApp: { initData: 'signed', initDataUnsafe: { start_param: `new_${'a'.repeat(32)}` }, ready: () => undefined, expand: () => undefined, themeParams: {} } });

    it('Г1, Г7: гость Kickstart с живой сессией видит форму, подтверждает переход и только потом создает клуб', async () => {
      const mock = answers([403, { error: 'create_club', move: true }], [200, { token_hash: 't' }]);
      byLink();
      render(<App />);
      expect(await screen.findByText('Сейчас вы гость Kickstart. После создания клуба вы перейдете в него.')).toBeInTheDocument();
      await fill();
      send();
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'Вы перейдете из Kickstart в свой клуб?' })).getByRole('button', { name: 'Отмена' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mock).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Название клуба')).toHaveValue(' Клуб Мечта ');
      send();
      fireEvent.click(await screen.findByRole('button', { name: 'Перейти и создать клуб' }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Создайте свой клуб' })).toBeNull());
      expect(JSON.parse(String(mock.mock.calls[1][1]?.body))).toEqual({ initData: 'signed', create_club: { title: 'Клуб Мечта', short_title: null, currency: 'RUB', time_zone: 'Europe/Moscow', move: true } });
    });

    it('Г3: тренер Kickstart с живой сессией по ссылке видит отказ', async () => {
      answers([403, { error: 'other_club' }]);
      byLink();
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Аккаунт уже в другом клубе' })).toBeInTheDocument();
    });

    it('Г7: сервер недоступен — открывается прежняя сессия', async () => {
      const mock = answers([500, { error: 'internal' }]);
      byLink();
      fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
      expect(JSON.parse(String(mock.mock.calls[0][1]?.body))).toEqual({ initData: 'signed' });
    });

    it('Г7: без ссылки new_ живая сессия открывается без нового входа', async () => {
      const mock = answers([403, { error: 'create_club', move: true }]);
      fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
      expect(mock.mock.calls.map(c => JSON.parse(String(c[1]?.body)))).not.toContainEqual({ initData: 'signed' });
    });
  });

  it('строки профиля нет и восстановить вход нечем: ошибка профиля, а не первый вход', async () => {
    fake.db.users = [];
    render(<App />);
    expect(await screen.findByText('Профиль недоступен')).toBeInTheDocument();
    expect(screen.queryByText(WELCOME)).toBeNull();
  });

  const parentNoKids = () => { fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }]; };
  const guestLink = async () => screen.findByRole('button', { name: 'Просто посмотреть клуб' });

  it('becomeGuest: успех переводит в «О клубе» (путь не сломан)', async () => {
    parentNoKids();
    saves();
    render(<App />);
    fireEvent.click(await guestLink());
    await guestBar();
    expect(fake.rpcCalls('set_my_role')).toEqual([{ r: 'guest' }]);
  });

  it('becomeGuest: ошибка RPC — понятное сообщение, роль не меняется, повтор работает', async () => {
    parentNoKids();
    fake.rpc.set_my_role = () => ({ error: { message: 'permission denied for function set_my_role', code: '42501' } });
    render(<App />);
    fireEvent.click(await guestLink());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Не удалось');
    expect(document.body.textContent).not.toMatch(/set_my_role|permission denied|42501/);
    expect(screen.getByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    saves();
    fireEvent.click(screen.getByRole('button', { name: 'Просто посмотреть клуб' }));
    await guestBar();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('becomeGuest: отклоненный Promise — сообщение про соединение, без необработанного отказа, повтор работает', async () => {
    parentNoKids();
    fake.rpc.set_my_role = () => Promise.reject(new TypeError('Failed to fetch'));
    render(<App />);
    fireEvent.click(await guestLink());
    expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте соединение');
    expect(document.body.textContent).not.toContain('Failed to fetch');
    saves();
    fireEvent.click(screen.getByRole('button', { name: 'Просто посмотреть клуб' }));
    await guestBar();
  });

  // #1332: ошибочно выбравший «Родителя» не застревает на экранах ожидания
  it.each([
    ['pending', 'Запрос отправлен'],
    ['approved', 'Ребенок пока не отображается'],
  ] as const)('заявка %s: «Сменить роль» открывает выбор роли, «Назад» возвращает, на сервер ничего не уходит', async (status, title) => {
    parentNoKids();
    fake.db.player_guardians = [];
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status, players: null }];
    render(<App />);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сменить роль' }));
    expect(await screen.findByRole('heading', { name: 'Добро пожаловать в FC KickStart' })).toBeInTheDocument();
    expect(fake.rpcCalls('set_my_role')).toEqual([]);
    expect(fake.db.link_requests).toEqual([{ id: 'r1', user_id: 'u', status, players: null }]);
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
  });

  it('заявка ждет: выбор «Гость» в смене роли сохраняет роль и открывает «О клубе»', async () => {
    parentNoKids();
    fake.db.player_guardians = [];
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'pending', players: null }];
    saves();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Сменить роль' }));
    fireEvent.click(await screen.findByRole('button', { name: /Гость/ }));
    await guestBar();
    expect(fake.rpcCalls('set_my_role')).toEqual([{ r: 'guest' }]);
    expect(fake.db.link_requests).toHaveLength(1);
  });

  it('becomeGuest: двойное нажатие во время запроса не отправляет второй запрос', async () => {
    parentNoKids();
    let done!: () => void;
    fake.rpc.set_my_role = (a: { r: string }) => new Promise(res => { done = () => { fake.db.users[0].chosen_role = a.r; res(null); }; });
    render(<App />);
    const b = await guestLink();
    fireEvent.click(b);
    fireEvent.click(b);
    await waitFor(() => expect(fake.rpcCalls('set_my_role')).toHaveLength(1));
    done();
    await guestBar();
    expect(fake.rpcCalls('set_my_role')).toHaveLength(1);
  });
});

describe('вкладка «Профиль» ребенка (ПР-1, ПР-2, ПР-8)', () => {
  it('привязанный ребенок: пять вкладок, «Профиль» открывает свой экран, «Сменить роль» остается в «О клубе»', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'child' }];
    fake.db.child_links = [{ user_id: 'u', player_id: 'own', players: { id: 'own', full_name: 'Саша', groups: { name: 'U9' } } }];
    fake.db.match_players = [];
    render(<App />);
    expect(await labels()).toEqual(['Главная', 'Матчи', 'Расписание', 'О клубе', 'Профиль']);
    fireEvent.click((await bar()).getByRole('button', { name: 'Профиль' }));
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeInTheDocument();
    expect(await current()).toEqual(['Профиль']);
    expect(screen.getByText('Мой профиль игрока')).toBeInTheDocument();
    fireEvent.click((await bar()).getByRole('button', { name: 'О клубе' }));
    expect(await screen.findByRole('button', { name: 'Сменить роль' })).toBeInTheDocument();
  });

  it('ошибка привязки не предлагает ввести код до успешного повтора', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'child' }];
    fake.errors.child_links = 'offline';
    render(<App />);
    const retry = await screen.findByRole('button', { name: 'Повторить' });
    expect(screen.queryByText('Введите код')).toBeNull();
    delete fake.errors.child_links;
    fake.db.child_links = [];
    fireEvent.click(retry);
    expect(await screen.findByText('Введите код')).toBeInTheDocument();
  });

  it('ребенок без привязки: «Профиль» есть, строк про игрока нет', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'child' }];
    fake.db.child_links = [];
    render(<App />);
    expect(await labels()).toEqual(['Главная', 'Расписание', 'О клубе', 'Профиль']);
    fireEvent.click((await bar()).getByRole('button', { name: 'Профиль' }));
    expect(await screen.findByRole('button', { name: 'Выйти' })).toBeInTheDocument();
    expect(screen.queryByText('Мой профиль игрока')).toBeNull();
  });
});

describe('#1277: список доптренировки при переключении вкладок и аккаунтов', () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let auth: ReturnType<typeof mockShellAuth> | undefined;
  const copyName = 'Скопировать список записавшихся';
  const child = (player_id: string, full_name: string) => ({ session_id: 'e1', player_id, paid: false, attended: null, players: { full_name } });
  const seed = (...rows: ReturnType<typeof child>[]) => {
    fake.db.extra_sessions = [{ id: 'e1', starts_on: '2099-01-10', amount: 20, place: 'Зал', extra_bookings: [...rows] }];
    fake.db.extra_bookings = [...rows];
  };
  const open = async () => {
    fireEvent.click((await bar()).getByRole('button', { name: 'Еще' }));
    fireEvent.click(await screen.findByRole('button', { name: /Дополнительные.*Доп\. тренировки/ }));
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    await waitFor(() => expect(screen.getByRole('button', { name: copyName })).toBeEnabled());
  };
  const startRemoval = (name: string) => {
    let finish!: () => void;
    fake.rpc.extra_remove_player = () => new Promise<void>(done => {
      finish = () => {
        fake.db.extra_bookings = fake.db.extra_bookings.filter(b => b.players?.full_name !== name);
        done();
      };
    });
    const row = screen.getByText(name).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Убрать' }));
    return () => finish();
  };
  const stubClipboard = () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    return writeText;
  };

  afterEach(() => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    auth?.restore();
    auth = undefined;
  });

  it.each([false, true])('возврат с нижней вкладки не копирует удаляемого игрока (ответ уже пришел: %s)', async finishedBeforeReturn => {
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null }];
    seed(child('p1', 'Иванов Петр'), child('p2', 'Сидоров Ян'));
    const writeText = stubClipboard();
    render(<App />);
    await open();
    const finish = startRemoval('Иванов Петр');
    await waitFor(() => expect(fake.rpcCalls('extra_remove_player')).toHaveLength(1));
    fireEvent.click((await bar()).getByRole('button', { name: 'Игроки' }));
    expect(await current()).toEqual(['Игроки']);
    expect(screen.queryByRole('button', { name: copyName })).not.toBeInTheDocument();
    if (finishedBeforeReturn) {
      await act(async () => { finish(); });
      // Новое чтение общего списка после завершения операции уже видит подтвержденную запись.
      fake.db.extra_sessions[0].extra_bookings = fake.db.extra_bookings;
    }
    fireEvent.click((await bar()).getByRole('button', { name: 'Еще' }));
    const copy = await screen.findByRole('button', { name: copyName });
    if (!finishedBeforeReturn) {
      expect(copy).toBeDisabled();
      fireEvent.click(copy);
      expect(writeText).not.toHaveBeenCalled();
      await act(async () => { finish(); });
    }
    await waitFor(() => expect(copy).toBeEnabled());
    fireEvent.click(copy);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Сидоров Ян');
  });

  it('после выхода другой аккаунт не ждет операцию прежнего аккаунта с тем же ID занятия', async () => {
    auth = mockShellAuth();
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null }, { id: 'u2', is_admin: true, chosen_role: null }];
    seed(child('old', 'Исходная Запись'));
    const writeText = stubClipboard();
    const first = render(<App />);
    await open();
    const finish = startRemoval('Исходная Запись');
    await waitFor(() => expect(fake.rpcCalls('extra_remove_player')).toHaveLength(1));
    await auth.change('SIGNED_OUT', null);
    first.unmount();
    fake.user = { id: 'u2' };
    seed(child('new', 'Новая Запись'));
    render(<App />);
    await open();
    const copy = await screen.findByRole('button', { name: copyName });
    expect(copy).toBeEnabled();
    await act(async () => { finish(); });
    fireEvent.click(copy);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Новая Запись');
  });
});
