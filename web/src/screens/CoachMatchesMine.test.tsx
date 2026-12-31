import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import CoachMatches from './CoachMatches';

// Условия: docs/acceptance/matches-mine-club.md
const all = [{ id: 'g1', name: 'U9-A' }, { id: 'g2', name: 'U9-B' }, { id: 'g3', name: 'U11' }, { id: 'g4', name: 'Индивидуальные / Вратарские' }];
const mine = [all[0]];
const match = (id: string, team: string, opponent: string, played_on = '2026-10-10') =>
  ({ id, club_id: 'c1', team, played_on, opponent, goals_for: 1, goals_against: 0, tournament_id: null as string | null });
const chip = (name: string) => within(screen.getByRole('group', { name: 'Чьи матчи' })).getByRole('button', { name });
const event = (id: string, name: string, team: string) =>
  ({ id, name, kind: 'championship', team, starts_on: null, closed_at: null, players: 0, matches: 0 });

beforeEach(() => {
  fake.db.matches = [match('a', 'U9', 'Общий'), match('b', 'U9-A', 'Свой'), match('c', 'U9-B', 'Соседний'), match('d', 'U11', 'Чужой')];
});

describe('«Матчи»: «Мои команды» и «Все матчи клуба»', () => {
  it('М1, М2, М4: тренеру открываются матчи своей группы и общие матчи возраста', async () => {
    render(<CoachMatches groups={all} allTeams mine={mine} />);
    expect(await screen.findByText('Свой')).toBeInTheDocument();
    expect(screen.getByText('Общий')).toBeInTheDocument();
    expect(screen.queryByText('Соседний')).toBeNull();
    expect(screen.queryByText('Чужой')).toBeNull();
    expect(chip('Мои команды')).toHaveAttribute('aria-pressed', 'true');
  });

  it('М3, М4: «Все матчи клуба» показывает все, выбор сохраняется при возвращении в раздел', async () => {
    render(<CoachMatches groups={all} allTeams mine={mine} />);
    await screen.findByText('Свой');
    fireEvent.click(chip('Все матчи клуба'));
    expect(await screen.findByText('Чужой')).toBeInTheDocument();
    expect(screen.getByText('Соседний')).toBeInTheDocument();
    expect(screen.getByText('Свой')).toBeInTheDocument();
    cleanup();
    render(<CoachMatches groups={all} allTeams mine={mine} />);
    expect(await screen.findByText('Чужой')).toBeInTheDocument();
    expect(chip('Все матчи клуба')).toHaveAttribute('aria-pressed', 'true');
  });

  it('М4: администратору с группами открываются все матчи, «Мои команды» по нажатию', async () => {
    render(<CoachMatches groups={all} admin mine={mine} />);
    expect(await screen.findByText('Чужой')).toBeInTheDocument();
    fireEvent.click(chip('Мои команды'));
    expect(await screen.findByText('Свой')).toBeInTheDocument();
    expect(screen.queryByText('Чужой')).toBeNull();
  });

  it.each([{ name: 'групп нет', own: [] }, { name: 'группа не играет матчи', own: [all[3]] }])('М5: $name — переключателя нет, список полный', async ({ own }) => {
    render(<CoachMatches groups={all} admin mine={own} />);
    expect(await screen.findByText('Чужой')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Чьи матчи' })).toBeNull();
  });

  it('М6: в «Мои команды» только свои команды, чужой выбор из «Всех матчей» не применяется', async () => {
    render(<CoachMatches groups={all} allTeams mine={mine} />);
    await screen.findByText('Свой');
    await waitFor(() => expect(within(screen.getByLabelText('Команда')).getAllByRole('option').map(o => o.textContent).sort()).toEqual(['U9', 'U9-A', 'Все команды']));
    fireEvent.click(chip('Все матчи клуба'));
    await screen.findByText('Чужой');
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U11' } });
    await waitFor(() => expect(screen.queryByText('Свой')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Мои команды' }));
    expect(await screen.findByText('Свой')).toBeInTheDocument();
    expect(screen.getByLabelText('Команда')).toHaveValue('');
  });

  it('М7: свой матч за пределами последних 150 матчей клуба виден сразу', async () => {
    fake.db.matches = [...Array.from({ length: 160 }, (_, i) => match(`x${String(i).padStart(3, '0')}`, 'U11', `Чужой ${i}`)), match('old', 'U9', 'Давний', '2026-09-01')];
    render(<CoachMatches groups={all} allTeams mine={mine} />);
    expect(await screen.findByText('Давний')).toBeInTheDocument();
    expect(screen.queryByText(/^Чужой/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
  });

  it('М2: события чужих команд в «Мои команды» не показываются', async () => {
    fake.rpc.event_list = () => [event('t1', 'Своя лига', 'U9'), event('t2', 'Чужая лига', 'U11')];
    render(<CoachMatches groups={all} allTeams mine={mine} />);
    expect(await screen.findByText(/Своя лига/)).toBeInTheDocument();
    expect(screen.queryByText(/Чужая лига/)).toBeNull();
    fireEvent.click(chip('Все матчи клуба'));
    expect(await screen.findByText(/Чужая лига/)).toBeInTheDocument();
  });

  it('М8: у своих команд матчей нет — пояснение и переключатель на месте', async () => {
    fake.db.matches = [match('d', 'U11', 'Чужой')];
    render(<CoachMatches groups={all} allTeams mine={mine} />);
    expect(await screen.findByText(/У ваших команд матчей пока нет/)).toBeInTheDocument();
    fireEvent.click(chip('Все матчи клуба'));
    expect(await screen.findByText('Чужой')).toBeInTheDocument();
  });
});
