import { StrictMode, useState } from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from '../App';
import { NavProvider, NavRoot, useNavStore } from '../nav';
import { fake } from '../test/fakeSupabase';
import About from './About';

const closed = { id: 't1', stage: 'closed', revision: 1, full_name: 'Пробный Игрок', birth_year: 2017, group_name: null, starts_at: null, instructions: null };
const offered = { ...closed, id: 't2', stage: 'offered', full_name: 'Второй Игрок', starts_at: '2099-01-02T06:00:00Z' };
const searchLabel = 'Фамилия или имя ребенка';
const newTrialLabel = 'Имя и фамилия ребенка';

beforeEach(() => {
  fake.reset();
  fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
  fake.db.player_guardians = [];
  fake.db.link_requests = [];
  fake.db.coach_groups = [];
  fake.rpc.my_trials = () => [];
});

const btn = (name: string | RegExp) => screen.getByRole('button', { name });
const tab = async (name: string) => fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name }));
const inbox = async () => fireEvent.click(await screen.findByRole('button', { name: 'Мои заявки' }));

describe('пробная: вход из кабинета не предлагает новую заявку', () => {
  it('через кабинет видны закрытая заявка и действия по действующей, но начать новую нельзя', async () => {
    fake.db.player_guardians = [{ player_id: 'p1', user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Игрок клуба', group_id: 'g1', groups: { name: 'U10' } } }];
    fake.rpc.my_trials = () => [closed, offered];
    render(<App />);
    await tab('Профиль');
    fireEvent.click(btn(/^О клубе/));
    await inbox();
    expect(await screen.findByText('Заявка закрыта')).toBeInTheDocument();
    expect(btn('Подтвердить время')).toBeInTheDocument();
    for (const name of ['Подать новую заявку', 'Записаться на пробную', 'Записать еще одного ребенка']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByLabelText(newTrialLabel)).not.toBeInTheDocument();
  });

  it('игнорирует старую запись стека формы и возвращает в «О клубе» одним «Назад»', async () => {
    fake.rpc.my_trials = () => [closed];
    let store!: ReturnType<typeof useNavStore>;
    function Route() {
      store = useNavStore();
      const [show, setShow] = useState(false);
      if (show) return <NavRoot root="profile"><About role="parent" cabinet onChangeRole={() => {}} /></NavRoot>;
      return <button onClick={() => {
        store.push('profile', { screen: 'p.view', params: { v: 'about' } });
        store.push('profile', { screen: 'trial.inbox' });
        store.push('profile', { screen: 'trial.new', params: { restartFrom: closed.id } });
        store.push('profile', { screen: 'policy' });
        setShow(true);
      }}>Открыть</button>;
    }
    render(<StrictMode><NavProvider initial="profile"><Route /></NavProvider></StrictMode>);
    fireEvent.click(btn('Открыть'));
    expect(await screen.findByText('Заявка закрыта')).toBeInTheDocument();
    expect(screen.queryByLabelText(newTrialLabel)).not.toBeInTheDocument();
    expect(store.entries('profile').map(e => e.screen)).toEqual(['profile', 'p.view', 'trial.inbox']);
    fireEvent.click(btn('Назад'));
    expect(store.entries('profile').map(e => e.screen)).toEqual(['profile', 'p.view']);
    expect(await screen.findByRole('heading', { name: 'FC KickStart Tbilisi' })).toBeInTheDocument();
  });

  it('у гостя закрытая заявка по-прежнему открывает форму повторной подачи', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'guest' }];
    fake.rpc.my_trials = () => [closed];
    render(<App />);
    await inbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Подать новую заявку' }));
    expect(await screen.findByLabelText(newTrialLabel)).toBeInTheDocument();
  });
});

describe('пустое расписание: целевая навигация к привязке', () => {
  it('«Найти ребенка» заменяет ранее открытые «Мои заявки» и закрывается одним «Назад»', async () => {
    render(<App />);
    await inbox();
    await screen.findByRole('heading', { name: 'Мои заявки' });
    await tab('Расписание');
    fireEvent.click(await screen.findByRole('button', { name: 'Найти ребенка' }));
    expect(await screen.findByLabelText(searchLabel)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Мои заявки' })).not.toBeInTheDocument();
    fireEvent.click(btn('Назад'));
    expect(await screen.findByRole('button', { name: 'Найти ребенка' })).toBeInTheDocument();
    expect(screen.queryByLabelText(searchLabel)).not.toBeInTheDocument();
    expect(fake.rpcCalls('request_link')).toHaveLength(0);
  });

  it('повторный переход сохраняет черновик поиска, но «Назад» закрывает поиск без дублей', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Найти ребенка' }));
    fireEvent.change(await screen.findByLabelText(searchLabel), { target: { value: 'Timashev' } });
    await tab('Расписание');
    fireEvent.click(await screen.findByRole('button', { name: 'Найти ребенка' }));
    expect(await screen.findByLabelText(searchLabel)).toHaveValue('Timashev');
    fireEvent.click(btn('Назад'));
    await screen.findByRole('button', { name: 'Найти ребенка' });
    expect(screen.queryByLabelText(searchLabel)).not.toBeInTheDocument();
    fireEvent.click(btn('Найти ребенка'));
    expect(await screen.findByLabelText(searchLabel)).toHaveValue('');
  });

  it('статус открывается поверх уже начатого поиска, «Назад» возвращает в этот поиск', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Найти ребенка' }));
    fireEvent.change(await screen.findByLabelText(searchLabel), { target: { value: 'Timashev' } });
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'pending', players: null }];
    await tab('Расписание');
    fireEvent.click(await screen.findByRole('button', { name: 'Статус запроса' }));
    expect(await screen.findByRole('heading', { name: 'Статус привязки' })).toBeInTheDocument();
    fireEvent.click(btn('Назад'));
    expect(await screen.findByLabelText(searchLabel)).toHaveValue('Timashev');
  });

  it('подтвержденная привязка без ребенка возвращает к «Проверить снова», а не в старую вкладку заявок', async () => {
    render(<App />);
    await inbox();
    await screen.findByRole('heading', { name: 'Мои заявки' });
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'approved', players: null }];
    await tab('Расписание');
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть раздел «Ребенок»' }));
    expect(await screen.findByRole('button', { name: 'Проверить снова' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Мои заявки' })).not.toBeInTheDocument());
  });
});
