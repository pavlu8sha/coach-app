import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import matchesSource from './CoachMatches.tsx?raw';
import { fake } from '../test/fakeSupabase';
import { CreateFlow } from '../test/rsvpHarness';
import CoachMatches from './CoachMatches';

// Условия: docs/acceptance/group-flags-1008.md, «экраны»
const names = ['Isani', 'U10-A', 'U10-B', 'U11'];
const list = (flags: (boolean | null)[]) => names.map((name, i) => ({ id: `g${i}`, name, plays_matches: flags[i] }));
const EMPTY = list([null, null, null, null]);
const FLIPPED = list([true, true, false, false]); // Isani играет, U11 и U10-B нет
const options = (label: string) => within(screen.getByLabelText(label)).getAllByRole('option').map(o => o.textContent);

beforeEach(() => {
  fake.db.matches = [];
  fake.db.players = [];
  fake.rpc.event_list = () => [];
});

const openEventForm = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Еще/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Новое событие' }));
  await screen.findByLabelText('Команда');
};

describe('«Матчи» читают признак группы', () => {
  it('признак пуст: в «Новом событии» прежний список', async () => {
    render(<CoachMatches groups={EMPTY} admin />);
    await openEventForm();
    expect(options('Команда')).toEqual(['U10', 'U11']);
  });

  it('признак сильнее названия; команда без группы остается', async () => {
    fake.db.matches = [{ id: 'm1', club_id: 'c1', team: 'U10/U11', played_on: '2026-10-10', opponent: 'Олимп', goals_for: 1, goals_against: 0 }];
    render(<CoachMatches groups={FLIPPED} admin />);
    await screen.findByText('Олимп');
    await openEventForm();
    expect([...options('Команда')].sort()).toEqual(['Isani', 'U10', 'U10/U11']);
  });

  it.each([['администратор', true], ['тренер', false]])('«Добавить матч» (%s): кнопки команд по признаку', async (_who, admin) => {
    render(<CoachMatches groups={FLIPPED} admin={admin} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    const box = within(screen.getByLabelText('Добавить матч'));
    expect(box.getByText('Isani')).toBeInTheDocument();
    expect(box.getByText('U10')).toBeInTheDocument();
    expect(box.queryByText('U11')).toBeNull();
  });

  it('«Мои команды»: показаны матчи групп, которые играют по признаку', async () => {
    fake.db.matches = [{ id: 'm1', club_id: 'c1', team: 'Isani', played_on: '2026-10-10', opponent: 'Свой', goals_for: 1, goals_against: 0 },
      { id: 'm2', club_id: 'c1', team: 'U11', played_on: '2026-10-10', opponent: 'Чужой', goals_for: 1, goals_against: 0 }];
    render(<CoachMatches groups={FLIPPED} allTeams mine={[FLIPPED[0], FLIPPED[3]]} />);
    expect(await screen.findByText('Свой')).toBeInTheDocument();
    expect(screen.queryByText('Чужой')).toBeNull();
  });

  it('состав нового матча U10: только группы, которые играют', async () => {
    fake.db.groups = FLIPPED;
    fake.db.players = [
      { id: 'pa', full_name: 'Алиев Анар', group_id: 'g1', status: 'active' },
      { id: 'pb', full_name: 'Беридзе Бека', group_id: 'g2', status: 'active' },
    ];
    render(<CoachMatches groups={FLIPPED} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U10'));
    const groupOptions = within(await screen.findByLabelText('Группа')).getAllByRole('option').map(o => o.textContent);
    expect(groupOptions.join('|')).toContain('Isani');
    expect(groupOptions.join('|')).not.toContain('U11');
    expect(groupOptions.join('|')).not.toContain('U10-B');
    expect(await screen.findByText('Алиев Анар')).toBeInTheDocument();
    expect(screen.queryByText('Беридзе Бека')).toBeNull();
  });
});

describe('«Ответы на матчи» читают признак группы', () => {
  it('признак пуст: прежний список команд', async () => {
    render(<CreateFlow groups={EMPTY} all />);
    expect(await screen.findByLabelText('Команда')).toBeInTheDocument();
    expect(options('Команда')).toEqual(['U10', 'U10-A', 'U10-B', 'U11']);
  });

  it('признак сильнее названия, в состав U10 идет только играющая группа', async () => {
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.matches = [{ id: 'n1', club_id: 'c1', team: 'U10', played_on: '2026-11-20', opponent: null, goals_for: null, goals_against: null, lifecycle_status: 'draft' }];
    fake.rpc.match_rsvp_create_draft = () => 'n1';
    fake.rpc.match_rsvp_seed = () => 1;
    render(<CreateFlow groups={FLIPPED} all />);
    expect([...options('Команда')].sort()).toEqual(['Isani', 'U10', 'U10-A']);
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U10' } });
    fireEvent.change(screen.getByLabelText('Дата и время (Тбилиси)'), { target: { value: '2026-11-20T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать черновик' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_seed')).toEqual([{ m: 'n1', p_group: 'g1' }]));
  });
});

// подмена Supabase в тестах отдает все поля строки, поэтому сам запрос признака проверяется по исходнику
it('списки групп для этих экранов запрашивают признак', () => {
  const picks = (s: string) => [...s.matchAll(/from\('groups'\)\.select\('([^']*)'\)|from\('coach_groups'\)\.select\('groups\(([^)]*)\)'\)/g)].map(m => m[1] ?? m[2]);
  expect(picks(appSource)).toHaveLength(3);
  expect(picks(matchesSource).filter(c => c.includes('name'))).toHaveLength(1);
  for (const cols of [...picks(appSource), ...picks(matchesSource).filter(c => c.includes('name'))]) expect(cols).toContain('plays_matches');
});
