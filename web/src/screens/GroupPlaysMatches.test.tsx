import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import matchesSource from './CoachMatches.tsx?raw';
import { fake } from '../test/fakeSupabase';
import { CreateFlow } from '../test/rsvpHarness';
import CoachMatches from './CoachMatches';
import { RsvpDetail } from './CoachRsvp';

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

describe('«Заполнить состав команды» и сохраненный матч читают тот же признак', () => {
  const NONE = 'У команды нет групп, которые играют матчи. Добавьте игроков поиском ниже.';
  const draft = { id: 'n1', club_id: 'c1', team: 'U10', played_on: '2026-11-20', opponent: null, starts_at: new Date(Date.now() + 5 * 86400000).toISOString(), lifecycle_status: 'draft', kind: 'friendly', tournament_id: null };
  const fill = async () => fireEvent.click(await screen.findByRole('button', { name: 'Заполнить состав команды' }));
  beforeEach(() => {
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.matches = [draft];
    fake.rpc.match_rsvp_summary = () => [{ invited: 0, yes: 0, no: 0, unanswered: 0, reminders: 0, last_reminder_at: null }];
    fake.rpc.match_rsvp_roster = () => [];
    fake.rpc.match_rsvp_seed = () => 3;
  });

  it.each([
    ['признак пуст: обе группы, как раньше', [null, null], ['g1', 'g2']],
    ['U10-B не играет: только U10-A', [true, false], ['g1']],
    ['U10-B отключена, у U10-A признак пуст', [null, false], ['g1']],
  ] as const)('%s', async (_name, [a, b], ids) => {
    render(<RsvpDetail id="n1" groups={list([null, a, b, null])} onBack={() => {}} />);
    await fill();
    expect(await screen.findByText(`Добавлено игроков: ${ids.length * 3}`)).toBeInTheDocument();
    expect(fake.rpcCalls('match_rsvp_seed')).toEqual(ids.map(g => ({ m: 'n1', p_group: g })));
  });

  it('играющих групп нет: подсказка, запрос не уходит', async () => {
    render(<RsvpDetail id="n1" groups={list([null, false, false, null])} onBack={() => {}} />);
    await fill();
    expect(await screen.findByText(NONE)).toBeInTheDocument();
    expect(fake.rpcCalls('match_rsvp_seed')).toHaveLength(0);
  });

  it('повтор после сбоя первого заполнения не добавляет отключенную группу', async () => {
    fake.rpc.match_rsvp_create_draft = () => 'n1';
    let calls = 0;
    fake.rpc.match_rsvp_seed = () => (++calls === 1 ? { data: null, error: { message: 'boom' } } : 3);
    render(<CreateFlow groups={FLIPPED} all />);
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U10' } });
    fireEvent.change(screen.getByLabelText('Дата и время (Тбилиси)'), { target: { value: '2026-11-20T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать черновик' }));
    expect(await screen.findByText(/состав не добавлен/)).toBeInTheDocument();
    await fill();
    expect(await screen.findByText('Добавлено игроков: 3')).toBeInTheDocument();
    expect(fake.rpcCalls('match_rsvp_seed')).toEqual([{ m: 'n1', p_group: 'g1' }, { m: 'n1', p_group: 'g1' }]);
  });

  it('сохраненный матч U10: в составе для выбора нет детей отключенной первой группы', async () => {
    const groups = list([null, false, true, null]);
    fake.db.groups = groups;
    fake.db.matches = [{ id: 'm1', club_id: 'c1', team: 'U10', played_on: '2026-10-10', opponent: 'Олимп', goals_for: 1, goals_against: 0, tournament_id: null }];
    fake.db.match_players = [];
    fake.db.players = [
      { id: 'pa', full_name: 'Алиев Анар', group_id: 'g1', status: 'active' },
      { id: 'pb', full_name: 'Беридзе Бека', group_id: 'g2', status: 'active' },
    ];
    render(<CoachMatches groups={groups} allTeams />);
    fireEvent.click(await screen.findByText('Олимп'));
    expect(await screen.findByText('Беридзе Бека')).toBeInTheDocument();
    expect(screen.queryByText('Алиев Анар')).toBeNull();
  });
});

// подмена Supabase в тестах отдает все поля строки, поэтому сам запрос признака проверяется по исходнику
// #1656: группа «U10» отключена, играет «U10-A»
describe('группа с именем команды и группы с буквой', () => {
  const mixed = [{ id: 'x', name: 'U10', plays_matches: false }, { id: 'xa', name: 'U10-A', plays_matches: true }];
  const saved = (team: string) => {
    fake.db.groups = mixed;
    fake.db.players = [{ id: 'p1', full_name: 'Из отключенной', group_id: 'x', status: 'active' }, { id: 'p2', full_name: 'Из играющей', group_id: 'xa', status: 'active' }];
    fake.db.matches = [{ id: 'm1', club_id: 'c1', team, played_on: '2026-10-10', opponent: 'Олимп', goals_for: 1, goals_against: 0 }];
    fake.db.match_players = [];
  };
  it('команда U10 есть в списке нового события', async () => {
    render(<CoachMatches groups={mixed} admin />);
    await openEventForm();
    expect(options('Команда')).toEqual(['U10']);
  });
  it('сохраненный матч U10: состав из играющей группы, отключенная не подставлена', async () => {
    saved('U10');
    render(<CoachMatches groups={mixed} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    expect(await screen.findByText('Из играющей')).toBeInTheDocument();
    expect(screen.queryByText('Из отключенной')).toBeNull();
  });
  it('сохраненный матч U10: ребенок отключенной группы, который уже записан, остается', async () => {
    saved('U10');
    fake.db.match_players = [{ match_id: 'm1', player_id: 'p1', played: true, goals: 2, best: false, performance_rating: null }];
    render(<CoachMatches groups={mixed} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    expect(await screen.findByText('Из отключенной')).toBeInTheDocument();
  });
});

// #1663: состав формы результата следует за выбором «группа / вся команда» и за свежими признаками
describe('состав нового матча при смене охвата', () => {
  const both = list([null, true, true, null]); // U10-A и U10-B играют
  const openResult = async () => {
    fake.db.groups = both;
    fake.db.players = [{ id: 'pa', full_name: 'Алиев Анар', group_id: 'g1', status: 'active' }, { id: 'pb', full_name: 'Беридзе Бека', group_id: 'g2', status: 'active' }];
    render(<CoachMatches groups={both} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U10'));
  };
  const scope = async (value: string) => fireEvent.change(await screen.findByLabelText('Группа'), { target: { value } });

  it('вся U10 и только U10-A: одна и та же группа в выборе, а состав разный', async () => {
    await openResult();
    expect(await screen.findByText('Беридзе Бека')).toBeInTheDocument();
    await scope('g:g1');
    await waitFor(() => expect(screen.queryByText('Беридзе Бека')).toBeNull());
    expect(await screen.findByText('Алиев Анар')).toBeInTheDocument();
    await scope('t:g1');
    expect(await screen.findByText('Беридзе Бека')).toBeInTheDocument();
  });

  it('группы не прочитались: ошибка с «Повторить», а не неполный состав', async () => {
    fake.errors.groups = 'boom';
    await openResult();
    expect(await screen.findByText('Не удалось загрузить состав')).toBeInTheDocument();
    expect(screen.queryByText('Алиев Анар')).toBeNull();
    delete fake.errors.groups;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Беридзе Бека')).toBeInTheDocument();
  });

  it('U10-A отключили, пока экран был открыт: в новый матч ее дети не попадают', async () => {
    await openResult();
    await screen.findByText('Беридзе Бека');
    fake.db.groups = list([null, false, true, null]);
    await scope('g:g2');
    await scope('t:g1');
    expect(await screen.findByText('Беридзе Бека')).toBeInTheDocument();
    expect(screen.queryByText('Алиев Анар')).toBeNull();
  });

  it.each<[string, () => unknown[]]>([
    ['группу удалили', () => both.filter(g => g.id !== 'g1')],
    ['играющих групп у команды не осталось', () => list([null, false, false, null])],
  ])('%s, пока экран был открыт: состава нет, сохранить нельзя, после проверки все возвращается', async (_, next) => {
    await openResult();
    await screen.findByText('Беридзе Бека');
    fake.db.groups = next() as typeof both;
    await scope('g:g1');
    expect(await screen.findByText(/Выбранная группа больше не играет матчи или удалена/)).toBeInTheDocument();
    expect(screen.queryByText('Алиев Анар')).toBeNull();
    const save = screen.queryByRole('button', { name: 'Сохранить матч' });
    if (save) fireEvent.click(save);
    expect(fake.calls.filter(c => c.kind === 'rpc' && /^save_match|^set_match_team/.test(c.name))).toEqual([]);
    fake.db.groups = both;
    fireEvent.click(screen.getByRole('button', { name: 'Проверить еще раз' }));
    expect(await screen.findByText('Алиев Анар')).toBeInTheDocument();
    expect(screen.queryByText(/Выбранная группа больше не играет/)).toBeNull();
  });
});

it('списки групп для этих экранов запрашивают признак', () => {
  const picks = (s: string) => [...s.matchAll(/from\('groups'\)\.select\('([^']*)'\)|from\('coach_groups'\)\.select\('groups\(([^)]*)\)'\)/g)].map(m => m[1] ?? m[2]);
  expect(picks(appSource)).toHaveLength(3);
  expect(picks(matchesSource).filter(c => c.includes('name'))).toHaveLength(1);
  for (const cols of [...picks(appSource), ...picks(matchesSource).filter(c => c.includes('name'))]) expect(cols).toContain('plays_matches');
});
