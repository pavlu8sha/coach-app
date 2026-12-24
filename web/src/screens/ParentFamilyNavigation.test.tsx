import { Profiler } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { fake } from '../test/fakeSupabase';
import Profile from './Profile';

const family = [
  { id: 'p1', full_name: 'Первый игрок', groups: { name: 'U9' } },
  { id: 'p2', full_name: 'Второй игрок', groups: { name: 'U11' } },
];
function seed() {
  fake.db.players = family;
  fake.db.users = [{ id: 'u' }];
  fake.db.player_guardians = family.map(players => ({ user_id: 'u', consent_revoked_at: null, players }));
  fake.rpc.child_linked = () => false;
}
async function enter() {
  render(<NavProvider initial="profile"><NavRoot root="profile"><Profile /></NavRoot></NavProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Мои дети' }));
}
const back = () => fireEvent.click(screen.getByRole('button', { name: 'Назад' }));

describe('#1265: профиль родителя → Мои дети → профиль выбранного ребенка', () => {
  it('открывает второго ребенка, возвращает фокус к его строке и не подменяет выбор при следующем входе', async () => {
    seed();
    await enter();
    for (const child of [family[1], family[0]]) {
      const name = new RegExp(child.full_name);
      fireEvent.click(await screen.findByRole('button', { name }));
      expect(await screen.findByRole('heading', { name: child.full_name })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Карточка игрока' })).toBeVisible();
      back();
      expect(await screen.findByRole('heading', { name: 'Мои дети' })).toBeVisible();
      expect(await screen.findByRole('button', { name })).toHaveFocus();
    }
    back();
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeVisible();
    expect(fake.rpcCalls('create_child_code')).toHaveLength(0);
    expect(fake.rpcCalls('unlink_child')).toHaveLength(0);
  });

  it('при первом коммите возвращенного списка фокус уже на выбранной строке', async () => {
    seed();
    let returning = false;
    const commits: boolean[] = [];
    render(<Profiler id="family" onRender={() => {
      if (!returning) return;
      const target = screen.queryByRole('button', { name: /Второй игрок/ });
      if (target) commits.push(document.activeElement === target);
    }}><NavProvider initial="profile"><NavRoot root="profile"><Profile /></NavRoot></NavProvider></Profiler>);
    fireEvent.click(await screen.findByRole('button', { name: 'Мои дети' }));
    fireEvent.click(await screen.findByRole('button', { name: /Второй игрок/ }));
    await screen.findByRole('heading', { name: 'Второй игрок' });
    returning = true;
    back();
    expect(await screen.findByRole('button', { name: /Второй игрок/ })).toHaveFocus();
    expect(commits[0], 'в первом коммите выбранная строка уже в фокусе').toBe(true);
  });

  it('не открывает строку из памяти, пока свежий список при повторном входе не подтвердил ребенка', async () => {
    seed();
    await enter();
    await screen.findByRole('button', { name: /Второй игрок/ });
    back();
    let done!: (children: unknown[]) => void;
    fake.rpc.my_children = () => new Promise(resolve => { done = resolve; });
    fireEvent.click(screen.getByRole('button', { name: 'Мои дети' }));
    await waitFor(() => expect(done).toBeTypeOf('function'));
    expect(screen.getByText('Второй игрок')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Второй игрок/ })).toBeNull();
    await act(async () => done([]));
    expect(await screen.findByText('Нет привязанных детей')).toBeVisible();
    expect(screen.queryByText('Второй игрок')).toBeNull();
    expect(screen.queryByRole('button', { name: /Карточка игрока/ })).toBeNull();
  });
});
