import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { NavProvider, NavRoot } from '../nav';
import GuardianCoverage from './GuardianCoverage';
import { VerifiedPlayers } from './Players';

const groups = [{ id: 'a', name: 'U9' }, { id: 'b', name: 'U12' }];
const players = [
  { id: 'p1', name: 'Alex Test', group_id: 'a', linked: true, child_active: true },
  { id: 'p2', name: 'Niko Test', group_id: 'a', linked: false, child_active: false },
  { id: 'p3', name: 'Ana Test', group_id: null, linked: true, child_active: false },
];
const open = () => {
  fake.rpc.player_access_coverage = () => ({ groups, players });
  render(<GuardianCoverage back={() => undefined} />);
};

describe('Привязки родителей', () => {
  it('открывается из игроков по запросу, назад сохраняет поиск', async () => {
    fake.rpc.player_access_coverage = () => ({ groups, players });
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: 'club-a' }];
    render(<NavProvider initial="players"><NavRoot root="players"><VerifiedPlayers /></NavRoot></NavProvider>);
    const button = await screen.findByRole('button', { name: 'Привязки родителей' });
    fireEvent.change(screen.getByLabelText('Поиск игроков'), { target: { value: 'Test' } });
    expect(fake.rpcCalls('player_access_coverage')).toHaveLength(0);
    fireEvent.click(button);
    await screen.findByText('Привязано · 2 / 3');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await waitFor(() => expect(screen.getByLabelText('Поиск игроков')).toHaveValue('Test'));
  });

  it('считает пустые группы и игроков без группы, раскрывает и сворачивает список', async () => {
    open();
    const counter = await screen.findByText('1 / 2');
    expect(screen.getByText('0 / 0')).toBeVisible();
    expect(screen.getByText('1 / 1').closest('summary')).toHaveTextContent('Без группы');
    expect(screen.queryByText('Niko Test')).toBeNull();
    fireEvent.click(counter);
    expect(await screen.findByText('Niko Test')).toBeVisible();
    expect(screen.getByText('Есть привязка')).toBeVisible();
    fireEvent.click(counter);
    await waitFor(() => expect(screen.queryByText('Niko Test')).toBeNull());
    fireEvent.click(screen.getByText('0 / 0'));
    expect(await screen.findByText('Нет активных игроков')).toBeVisible();
  });

  it('фильтры сочетаются, знаменатель группы остается полным', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Без привязки', pressed: false }));
    expect(screen.getByText('1 / 2')).toBeVisible();
    expect(screen.getByText('Niko Test')).toBeVisible();
    expect(screen.queryByText('Ana Test')).toBeNull();
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'none' } });
    expect(screen.getByText('Никого не нашли')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Привязаны', pressed: false }));
    expect(screen.getByText('Ana Test')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Поиск игроков'), { target: { value: ' Alex ' } });
    expect(screen.getByText('Найдено игроков: 0')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: '' } });
    expect(screen.getByText('Alex Test')).toBeVisible();
    expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1);
  });

  it('разделяет родительскую связь и детский доступ, сочетает фильтры', async () => {
    open();
    await screen.findByText('Детский доступ · 1 / 3');
    const child = screen.getByLabelText('Детский доступ');
    fireEvent.change(child, { target: { value: 'missing' } });
    expect(screen.getByText('Ana Test')).toBeVisible();
    expect(screen.getByText('Niko Test')).toBeVisible();
    expect(screen.queryByText('Alex Test')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Привязаны' }));
    expect(screen.queryByText('Niko Test')).toBeNull();
    expect(screen.getByText('Ana Test')).toBeVisible();
    fireEvent.change(child, { target: { value: 'active' } });
    expect(screen.getByText('Alex Test')).toBeVisible();
    expect(screen.queryByText('Ana Test')).toBeNull();
    expect(screen.getByText('Детский доступ · 1 / 2')).toBeVisible();
  });

  it.each([{ groups, players: [{ ...players[0], child_active: undefined }] },
    { groups, players: [{ ...players[1], child_active: true }] }, null, { error: { message: 'permission denied' } }, { groups }, { groups, players: [players[0], players[0]] },
    { groups: [], players }, { groups, players: [{ ...players[0], linked: null }] }])('не показывает ложные нули при ошибке %#', async bad => {
    fake.rpc.player_access_coverage = () => bad;
    render(<GuardianCoverage back={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить');
    expect(screen.queryByText(/0 \/ 0/)).toBeNull();
    fake.rpc.player_access_coverage = () => ({ groups, players });
    fireEvent.click(screen.getByText('Повторить'));
    await screen.findByText('Привязано · 2 / 3');
  });

  it('при смене группы и отзыве связи обновляет весь снимок', async () => {
    open();
    await screen.findByText('1 / 2');
    fake.rpc.player_access_coverage = () => ({ groups, players: [{ ...players[0], group_id: 'b', linked: false, child_active: false }, ...players.slice(1)] });
    fireEvent.click(screen.getByText('Обновить'));
    expect(screen.getByRole('status')).toBeVisible();
    await screen.findByText('Привязано · 1 / 3');
    expect(screen.getAllByText('0 / 1')).toHaveLength(2);
  });
});
