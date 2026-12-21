import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ChildProfile from './ChildProfile';
import ChildHome from './ChildHome';

vi.mock('../lib/telegram', async orig => ({ ...(await orig<typeof import('../lib/telegram')>()), closeApp: vi.fn() }));

const P = { id: 'p1', name: 'Иван', group: 'U9' };

describe('вкладка «Профиль» ребенка', () => {
  it('ПР-3, ПР-9: при привязке — шапка, профиль игрока и привязка; чужого и родительского нет', async () => {
    render(<ChildProfile player={P} onChangeRole={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Профиль' })).toBeInTheDocument();
    expect(screen.getByText('Ребенок · U9')).toBeInTheDocument();
    expect(screen.getByText('Привязан к игроку Иван. Отвязать может родитель.')).toBeInTheDocument();
    for (const t of [/Мои дети/, /Мои данные/, /Экипировка/, /Сборы/, /бомбардир/i, /Рейтинг/i]) expect(screen.queryByText(t)).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('ПР-2: без привязки нет строк про игрока, остальное на месте', () => {
    render(<ChildProfile player={null} onChangeRole={() => {}} />);
    expect(screen.queryByText('Мой профиль игрока')).toBeNull();
    expect(screen.queryByText('Привязка к игроку')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Темная' })).toBeInTheDocument();
    expect(screen.getByText('Сменить роль')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Выйти' })).toBeInTheDocument();
  });

  it('ПР-4: «Мой профиль игрока» открывает профиль и «Назад» возвращает на вкладку', async () => {
    fake.db.match_players = [];
    fake.db.players = [{ id: 'p1', full_name: 'Иван', birth_date: null, groups: { name: 'U9' } }];
    fake.rpc.player_training_history = () => [];
    render(<ChildProfile player={P} onChangeRole={() => {}} />);
    fireEvent.click(screen.getByText('Мой профиль игрока'));
    expect(await screen.findByRole('tablist', { name: 'Разделы профиля' })).toBeInTheDocument();
    expect(fake.rpcCalls('player_training_history')[0].p).toBe('p1');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeInTheDocument();
  });

  it('ПР-5: тема сохраняется и применяется сразу', () => {
    render(<ChildProfile player={P} onChangeRole={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Темная' }));
    expect(localStorage.getItem('ks-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    fireEvent.click(screen.getByRole('radio', { name: 'Авто' }));
    expect(localStorage.getItem('ks-theme')).toBeNull();
  });

  it('ПР-7: «Сменить роль» вызывает обработчик', () => {
    const onChangeRole = vi.fn();
    render(<ChildProfile player={P} onChangeRole={onChangeRole} />);
    fireEvent.click(screen.getByText('Сменить роль'));
    expect(onChangeRole).toHaveBeenCalledTimes(1);
  });

  it('ПР-6: «Выйти» просит подтверждение; отказ — выхода нет, согласие — signOut', async () => {
    const out = vi.spyOn((await import('../lib/supabase')).supabase.auth, 'signOut');
    render(<ChildProfile player={P} onChangeRole={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    expect(await screen.findByText('Выйти из аккаунта?')).toBeInTheDocument();
    expect(out).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByText('Выйти из аккаунта?')).toBeNull());
    expect(out).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    await screen.findByText('Выйти из аккаунта?');
    fireEvent.click(screen.getAllByRole('button', { name: 'Выйти' }).at(-1)!);
    await waitFor(() => expect(out).toHaveBeenCalledTimes(1));
  });

  it('ПР-8: на «Главной» нет кнопки «Мой профиль»', async () => {
    fake.db.match_players = [];
    render(<ChildHome player={P} />);
    expect(await screen.findByRole('heading', { name: 'Главная' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Мой профиль' })).toBeNull();
  });
});
