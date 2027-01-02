import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { fake, supabase } from '../test/fakeSupabase';
import { noChildLink } from './NoChildEmpty';
import ParentCalendar from './ParentCalendar';
import Schedule from './Schedule';

// #730: пустое расписание и календарь родителя без привязанного ребенка (docs/PARENT_SCHEDULE_NO_CHILD_730_ACCEPTANCE.md)
const req = (id: string, status: 'pending' | 'approved' | 'rejected') => ({ id, user_id: 'u', status, players: null });

async function bar() {
  return within(await screen.findByRole('navigation', { name: 'Разделы' }));
}
const current = async () => (await bar()).getAllByRole('button').filter(b => b.getAttribute('aria-current') === 'page').map(b => b.textContent);

async function openParentSchedule() {
  render(<App />);
  fireEvent.click((await bar()).getByRole('button', { name: 'Расписание' }));
}

beforeEach(() => {
  fake.reset();
  fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
  fake.db.player_guardians = [];
  fake.db.coach_groups = [];
  fake.db.link_requests = [];
});

describe('#730 приоритет состояний привязки (как на экране «Ребенок»)', () => {
  it('ожидание важнее подтвержденного и отклоненного; ошибка — неизвестно', () => {
    expect(noChildLink([])).toBe('none');
    expect(noChildLink(null)).toBe('unknown');
    expect(noChildLink([req('a', 'rejected'), req('b', 'pending')] as never)).toBe('pending');
    expect(noChildLink([req('a', 'rejected'), req('b', 'approved')] as never)).toBe('approved');
    expect(noChildLink([req('a', 'rejected')] as never)).toBe('rejected');
  });
});

describe('#730 «Расписание» родителя без ребенка', () => {
  it('Р1, Р2: нет запросов — «Найти ребенка» одним нажатием открывает поиск в разделе «Ребенок»; «Назад» ведет к шагам', async () => {
    await openParentSchedule();
    expect(await screen.findByText('Расписание появится, когда администратор клуба подтвердит, что это ваш ребенок.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Расписание' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Найти ребенка' }));
    expect(await screen.findByLabelText('Фамилия или имя ребенка')).toBeInTheDocument();
    expect(await current()).toEqual(['Ребенок']);
    expect(fake.rpcCalls('request_link')).toHaveLength(0); // переход ничего не отправляет
    // «Назад» с поиска — к шагам подключения, а не на пустое расписание
    fireEvent.click(document.querySelector('.ks-back')!);
    expect(await screen.findByRole('button', { name: 'Найти ребенка' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Фамилия или имя ребенка')).toBeNull();
    expect(await current()).toEqual(['Ребенок']);
  });

  it('Р2: повторный переход не кладет в стек второй поиск', async () => {
    await openParentSchedule();
    fireEvent.click(await screen.findByRole('button', { name: 'Найти ребенка' }));
    await screen.findByLabelText('Фамилия или имя ребенка');
    fireEvent.click((await bar()).getByRole('button', { name: 'Расписание' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Найти ребенка' }));
    await screen.findByLabelText('Фамилия или имя ребенка');
    fireEvent.click(document.querySelector('.ks-back')!); // один «Назад» — сразу шаги, второго поиска под ним нет
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Фамилия или имя ребенка')).toBeNull();
  });

  it('Р3: ожидающий запрос — «Запрос отправлен», без «Найти ребенка»; «Статус запроса» открывает статусы', async () => {
    fake.db.link_requests = [req('r1', 'pending')];
    await openParentSchedule();
    expect(await screen.findByText('Запрос отправлен')).toBeInTheDocument();
    expect(screen.getByText(/Отправлять запрос еще раз не нужно/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Статус запроса' }));
    expect(await screen.findByRole('heading', { name: 'Статус привязки' })).toBeInTheDocument();
    expect(await current()).toEqual(['Ребенок']);
  });

  it('Р4: подтвержденный запрос без доступа — не «ожидает», кнопка ведет в раздел «Ребенок»', async () => {
    fake.db.link_requests = [req('r1', 'approved')];
    await openParentSchedule();
    expect(await screen.findByText('Ребенок пока не отображается')).toBeInTheDocument();
    expect(screen.queryByText('Запрос отправлен')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть раздел «Ребенок»' }));
    expect(await current()).toEqual(['Ребенок']);
    expect(await screen.findByRole('button', { name: 'Проверить снова' })).toBeInTheDocument();
  });

  it('Р5: только отклоненный запрос — пояснение и «Найти ребенка»; с ожидающим — состояние ожидания', async () => {
    fake.db.link_requests = [req('r1', 'rejected')];
    const { unmount } = render(<Schedule linkCta />);
    expect(await screen.findByText(/Прошлый запрос был отклонен/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Найти ребенка' })).toBeInTheDocument();
    expect(screen.queryByText('Запрос отправлен')).toBeNull();
    unmount();
    fake.db.link_requests = [req('r1', 'rejected'), req('r2', 'pending')];
    render(<Schedule linkCta />);
    expect(await screen.findByText('Запрос отправлен')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
  });

  it('Р6: запросы не загрузились — прежний текст и переход в «Ребенок», без «Найти ребенка»', async () => {
    fake.errors.link_requests = 'boom';
    render(<Schedule linkCta />);
    expect(await screen.findByText('Расписание появится, когда администратор подтвердит связь с ребенком.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Открыть раздел «Ребенок»' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
  });

  it('Р8: без признака родителя (тренер, прежний вызов) поведение прежнее: без кнопок и без чтения запросов', async () => {
    render(<Schedule />);
    expect(await screen.findByText('Расписание появится, когда администратор подтвердит связь с ребенком.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(fake.rpcCalls('my_link_requests')).toHaveLength(0);
  });

  it('Р8: ребенок без группы (#733) — прежнее состояние, запросы не читаются', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'k1', full_name: 'Тимофей', group_id: null, groups: null } }];
    render(<Schedule linkCta />);
    expect(await screen.findByText('Группа еще не назначена')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
    expect(fake.rpcCalls('my_link_requests')).toHaveLength(0);
  });

  it('Р9: пока запросы грузятся, видна загрузка, а не пустое состояние', async () => {
    let release: (v: unknown) => void = () => undefined;
    fake.rpc.my_link_requests = () => new Promise(r => { release = r; });
    render(<Schedule linkCta />);
    await waitFor(() => expect(fake.rpcCalls('my_link_requests')).toHaveLength(1));
    expect(screen.queryByText('Подключите профиль ребенка')).toBeNull();
    expect(screen.queryByText('Пока пусто')).toBeNull();
    release([]);
    expect(await screen.findByText('Подключите профиль ребенка')).toBeInTheDocument();
  });
});

describe('#730 «Календарь» родителя без детей (Р7)', () => {
  it('нет запросов — текст про календарь и «Найти ребенка»', async () => {
    render(<ParentCalendar />);
    expect(await screen.findByText('Календарь появится, когда администратор клуба подтвердит, что это ваш ребенок.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Найти ребенка' })).toBeInTheDocument();
  });

  it('ожидающий запрос — без «Найти ребенка»', async () => {
    fake.db.link_requests = [req('r1', 'pending')];
    render(<ParentCalendar />);
    expect(await screen.findByText('Календарь появится, когда администратор клуба подтвердит запрос. Отправлять запрос еще раз не нужно.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Найти ребенка' })).toBeNull();
  });
});

it.each(['schedule', 'calendar'])('checks the parent identity once on empty %s', async section => {
  fake.reset();
  const auth = vi.spyOn(supabase.auth, 'getUser');
  try {
    render(section === 'schedule' ? <Schedule linkCta /> : <ParentCalendar />);
    expect(await screen.findByRole('button', { name: 'Найти ребенка' })).toBeInTheDocument();
    expect(auth).toHaveBeenCalledTimes(1);
  } finally {
    auth.mockRestore();
  }
});
