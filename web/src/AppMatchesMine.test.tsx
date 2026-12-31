import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';

const groups = [{ id: 'g1', name: 'U9-A' }, { id: 'g2', name: 'U11' }];
const match = (id: string, team: string, opponent: string, played_on: string) =>
  ({ id, club_id: 'c1', team, played_on, opponent, goals_for: 1, goals_against: 0, tournament_id: null });
const bar = () => within(screen.getByRole('navigation', { name: 'Разделы' }));
const chip = (name: string) => within(screen.getByRole('group', { name: 'Чьи матчи' })).getByRole('button', { name });

async function open(viaMore: boolean, assigned: boolean) {
  fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: 'c1' }];
  fake.db.groups = groups;
  fake.db.coach_groups = [
    ...(assigned ? [{ user_id: 'u', groups: groups[0] }] : []),
    { user_id: 'another', groups: groups[1] },
  ];
  fake.db.club_settings = [{ club_id: 'c1', key: 'admin_menu', scope: '', value: JSON.stringify({
    bar: ['sessions', 'players', 'money', ...(viaMore ? [] : ['cmatches'])],
  }) }];
  // The assigned team's match sits beyond first 150 club matches.
  fake.db.matches = [
    ...Array.from({ length: 160 }, (_, i) => match('foreign-' + String(i).padStart(3,'0'), 'U11', 'Чужой ' + i, '2026-10-10')),
    match('own','U9-A','Давний свой','2026-09-01'),
    match('age','U9','Общий возраст','2026-08-01'),
  ];
  render(<App />);
  await screen.findByRole('navigation', { name: 'Разделы' });
  await waitFor(() => expect(bar().getAllByRole('button').map(b => b.textContent)).toEqual(
    ['Отметки', 'Игроки', 'Оплаты', ...(viaMore ? [] : ['Матчи']), 'Еще'],
  ));
  if (viaMore) {
    fireEvent.click(bar().getByRole('button', { name: 'Еще' }));
    fireEvent.click(await screen.findByRole('button', { name: /Матчи.*События, матчи, составы и взносы/ }));
  } else fireEvent.click(bar().getByRole('button', { name: 'Матчи' }));
  await screen.findAllByText(/^Чужой \d+$/);
}

describe('#1415: назначенные команды администратора в обоих входах в реальные «Матчи»', () => {
  it.each([true, false])('с назначением: переключатель, фильтр и история; через Еще=%s', async viaMore => {
    await open(viaMore, true);
    expect(chip('Все матчи клуба')).toHaveAttribute('aria-pressed','true');
    expect(screen.queryByText('Давний свой')).toBeNull();
    expect(screen.getByRole('button',{name:'Показать еще'})).toBeInTheDocument();
    fireEvent.click(chip('Мои команды'));
    expect(await screen.findByText('Давний свой')).toBeInTheDocument();
    expect(screen.getByText('Общий возраст')).toBeInTheDocument();
    expect(screen.queryByText(/^Чужой \d+$/)).toBeNull();
    expect(screen.queryByRole('button',{name:'Показать еще'})).toBeNull();
    await waitFor(() => expect(within(screen.getByLabelText('Команда')).getAllByRole('option').map(x=>x.textContent).sort()).toEqual(['U9','U9-A','Все команды']));
    // Returning from a different bottom tab retains the same route and view.
    fireEvent.click(bar().getByRole('button',{name:'Игроки'}));
    fireEvent.click(bar().getByRole('button',{name:viaMore?'Еще':'Матчи'}));
    expect(await screen.findByText('Давний свой')).toBeInTheDocument();
    expect(chip('Мои команды')).toHaveAttribute('aria-pressed','true');
    fireEvent.click(chip('Все матчи клуба'));
    await waitFor(() => expect(screen.getAllByText(/^Чужой \d+$/).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button',{name:'Показать еще'}));
    expect(await screen.findByText('Давний свой')).toBeInTheDocument();
  });

  it.each([true, false])('без назначения: только полный список, даже если назначение есть у другого пользователя; через Еще=%s', async viaMore => {
    await open(viaMore, false);
    expect(screen.queryByRole('group',{name:'Чьи матчи'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Показать еще'}));
    expect(await screen.findByText('Давний свой')).toBeInTheDocument();
    expect(screen.queryByRole('group',{name:'Чьи матчи'})).toBeNull();
  });
});
