import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { fake, supabase } from '../test/fakeSupabase';
import AdminSection from './AdminSection';

const name = 'Игрок Фикстуры';
function seed() {
  fake.db.users = [{ id: 'u', is_admin: true, club_id: 'fixture-club' }];
  fake.db.groups = [{ id: 'g1', name: 'U10', club_id: 'fixture-club' }];
  fake.db.players = [{ id: 'p1', club_id: 'fixture-club', full_name: name, group_id: 'g1', birth_date: '2016-09-05', status: 'active', external_id: 'KS-0002', pay_mode: 'subscription' }];
  fake.db.equipment_orders = [{ id: 'o1', player_id: 'p1', ordered_on: '2026-09-10', number: '7' }];
}
const route = () => render(<NavProvider initial="players"><NavRoot root="players"><AdminSection id="players" groups={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);

it('возврат из правки на той же странице сохраняет готовую карточку', async () => {
  seed();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  route();
  fireEvent.click(await screen.findByText(name));
  expect(await screen.findByText('Номер: 7')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Сменить на «Платит за визит»' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Изменить данные' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Отмена' }));
  expect(screen.getByText('Номер: 7')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Сменить на «Платит за визит»' })).toBeInTheDocument();
  expect(screen.queryByRole('status', { name: 'Загрузка' })).toBeNull();
});

it('выход прекращает ожидающую проверку раздела', async () => {
  seed();
  const held = fake.hold('users');
  let notify!: (event: string, session: null) => void;
  const unsubscribe = vi.fn();
  const before = supabase.auth.onAuthStateChange;
  supabase.auth.onAuthStateChange = (onEvent: typeof notify) => {
    notify = onEvent; return { data: { subscription: { unsubscribe } } };
  };
  try {
    const view = route();
    await waitFor(() => expect(fake.holds.users).toHaveLength(0));
    await act(async () => { notify('SIGNED_OUT', null); held.release(); });
    expect(await screen.findByText('Нет прав на это действие.')).toBeInTheDocument();
    expect(screen.queryByText(name)).not.toBeInTheDocument();
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  } finally { supabase.auth.onAuthStateChange = before; }
});

it('раздел не открывает список без подтвержденной роли администратора', async () => {
  seed();
  fake.db.users[0].is_admin = false;
  route();
  expect(await screen.findByText('Нет прав на это действие.')).toBeInTheDocument();
  expect(screen.queryByText(name)).not.toBeInTheDocument();
});
