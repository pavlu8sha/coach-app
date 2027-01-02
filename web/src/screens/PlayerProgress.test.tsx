// Экран «Прогресс» (этап 3): условия П1-П5 из docs/MATCH_GRADES_PROGRESS_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import PlayerProgress, { progressAuthEvent, resetProgressCache } from './PlayerProgress';
import PlayerProfile from './PlayerProfile';
import PlayerCard from './PlayerCard';
import Group from './Group';

const mp = (player_id: string, played: boolean, rating: number | null, played_on: string, opponent = 'Динамо') => ({ match_id: `${player_id}${played_on}`, player_id, played, goals: 0, performance_rating: rating, matches: { played_on, opponent } });
const day = (n: number) => { const t = new Date(); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };

const seed = () => {
  fake.db.match_players = [
    mp('p1', true, 5, '2026-12-10'), mp('p1', true, 4, '2026-12-03', 'Локо'), mp('p1', true, null, '2026-12-02'), mp('p1', false, 3, '2026-12-01'),
    mp('p2', true, 1, '2026-12-10', 'Чужой'),
  ];
  fake.rpc.player_tournament_ratings = () => [
    { tournament_id: 't1', name: 'Фестиваль', rated_matches: 2, played_matches: 3, avg_rating: '4.50' },
    { tournament_id: 't2', name: 'Кубок', rated_matches: 1, played_matches: 1, avg_rating: '3.00' },
  ];
  fake.rpc.player_training_history = () => [{ day: day(1), status: 'present' }, { day: day(2), status: 'present' }, { day: day(3), status: 'absent' }];
};

describe('Прогресс: содержание (П2, П3)', () => {
  it('оценки матчей буквами, турниры, посещаемость; чужих игроков и числовых оценок нет', async () => {
    seed();
    render(<PlayerProgress playerId="p1" />);
    const matches = await screen.findByRole('region', { name: 'Оценки матчей' });
    expect(within(matches).getByText('A+')).toBeInTheDocument(); // 10.12
    expect(within(matches).getByText(/10\.12\.2026 · Динамо/)).toBeInTheDocument();
    expect(within(matches).getByText(/03\.12\.2026 · Локо/)).toBeInTheDocument();
    expect(within(matches).queryByText(/Чужой/)).toBeNull(); // другой игрок
    expect(within(matches).queryByText(/01\.12\.2026|02\.12\.2026/)).toBeNull(); // не играл или без оценки
    const tours = screen.getByRole('region', { name: 'Турниры' });
    expect(within(tours).getByText('Фестиваль')).toBeInTheDocument();
    expect(within(tours).getByText('A+ · 4,5')).toBeInTheDocument();
    expect(within(tours).getByText('Оценен 1 матч: B')).toBeInTheDocument();
    const att = screen.getByRole('region', { name: 'Посещаемость' });
    expect(within(att).getAllByText(/^Был: /).length).toBe(3);
    expect(fake.rpcCalls('player_tournament_ratings')[0]).toEqual({ p: 'p1' });
    expect(screen.queryByText(/место|рейтинг группы|бомбардир/i)).toBeNull();
  });

  it('сравнение только с собственным прошлым: последние и предыдущие матчи', async () => {
    fake.db.match_players = [
      ...[5, 5, 4, 5, 4].map((r, i) => mp('p1', true, r, `2026-12-${String(10 - i).padStart(2, '0')}`)),
      ...[2, 3, 2, 2, 3].map((r, i) => mp('p1', true, r, `2026-11-${String(20 - i).padStart(2, '0')}`)),
    ];
    fake.rpc.player_tournament_ratings = () => [];
    fake.rpc.player_training_history = () => [];
    render(<PlayerProgress playerId="p1" />);
    expect(await screen.findByText('Последние матчи (5)')).toBeInTheDocument();
    expect(screen.getByText('A+ · 4,6')).toBeInTheDocument();
    expect(screen.getByText('Предыдущие матчи (5)')).toBeInTheDocument();
    expect(screen.getByText('C · 2,4')).toBeInTheDocument();
  });

  it('П5: нет оценок и турниров, нет посещений: слова, а не нули и не пустой экран', async () => {
    fake.db.match_players = [];
    fake.rpc.player_tournament_ratings = () => [];
    fake.rpc.player_training_history = () => [];
    render(<PlayerProgress playerId="p1" />);
    expect(await screen.findByText('Оценок пока нет')).toBeInTheDocument();
    expect(screen.getByText('Оценок за турниры пока нет.')).toBeInTheDocument();
    expect(screen.getAllByText('Был: 0').length).toBe(3);
  });

  it('П5: поля с пустыми значениями (без названия турнира и соперника) не роняют экран', async () => {
    fake.db.match_players = [{ match_id: 'x', player_id: 'p1', played: true, goals: 0, performance_rating: 3, matches: { played_on: '2026-12-05', opponent: null } }];
    fake.rpc.player_tournament_ratings = () => [{ tournament_id: 't', name: null, rated_matches: 2, played_matches: 2, avg_rating: null }];
    fake.rpc.player_training_history = () => [];
    render(<PlayerProgress playerId="p1" />);
    expect(await screen.findByText('05.12.2026')).toBeInTheDocument();
    expect(screen.getByText('Турнир')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});

describe('Прогресс: загрузка и ошибки (П4)', () => {
  it('первая загрузка: заглушка, а не пустой экран; ошибка не выдается за «нет данных», повтор работает', async () => {
    seed();
    fake.rpc.player_tournament_ratings = () => ({ data: null, error: { message: 'boom' } });
    const { container } = render(<PlayerProgress playerId="p1" />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(await screen.findByText('Не удалось загрузить прогресс')).toBeInTheDocument();
    expect(screen.queryByText('Оценок пока нет')).toBeNull();
    seed();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('region', { name: 'Оценки матчей' })).toBeInTheDocument();
  });

  it('повторное открытие: данные в первом кадре, свежие подтягиваются тихо', async () => {
    seed();
    const first = render(<PlayerProgress playerId="p1" />);
    await screen.findByRole('region', { name: 'Оценки матчей' });
    first.unmount();
    render(<PlayerProgress playerId="p1" />);
    expect(screen.getByRole('region', { name: 'Оценки матчей' })).toBeInTheDocument(); // без ожидания
  });

  it('П4: A загрузил, выход, B открыл: данных A нет ни в одном кадре; поздний ответ A после сброса не принимается', async () => {
    seed();
    const a = render(<PlayerProgress playerId="p1" />);
    await screen.findByRole('region', { name: 'Оценки матчей' });
    a.unmount();
    progressAuthEvent('SIGNED_IN', { user: { id: 'uA' } });
    progressAuthEvent('SIGNED_IN', { user: { id: 'uB' } }); // смена пользователя
    const b = render(<PlayerProgress playerId="p1" />);
    expect(b.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText('Фестиваль')).toBeNull();
    // выход во время загрузки: ответ, начатый до выхода, не принимается
    let release: (v: unknown) => void = () => {};
    const gate = new Promise(r => { release = r; });
    b.unmount();
    resetProgressCache();
    fake.rpc.player_tournament_ratings = () => gate as never;
    const c = render(<PlayerProgress playerId="p1" />);
    progressAuthEvent('SIGNED_OUT', null);
    release([{ tournament_id: 't9', name: 'Поздний', rated_matches: 3, played_matches: 3, avg_rating: 5 }]);
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByText('Поздний')).toBeNull();
    c.unmount();
  });
});

const seedTestHistory = () => {
  fake.rpc.testing_history = () => [{ definition_id: 'd-route', name: 'Synthetic route test', unit: 's', protocol: '10 m', test_date: '2026-12-01', value: '0', skipped: false }];
};
const assertTestHistory = async () => {
  const h = within(await screen.findByRole('region', { name: 'История тестирований' }));
  expect(await h.findByRole('heading', { name: 'Synthetic route test · s' })).toBeVisible();
  expect(h.getByText('0 s')).toBeVisible();
  expect(fake.rpcCalls('testing_history')).toEqual([{ p_player: 'p1' }]);
};

describe('Прогресс: вкладка профиля (П1)', () => {
  it('в профиле игрока вкладка «Прогресс» открывает экран', async () => {
    seed(); seedTestHistory();
    fake.db.players = [{ id: 'p1', full_name: 'Аня Петрова', birth_date: '2016-04-02', groups: { name: 'U10-A' } }];
    render(<PlayerProfile playerId="p1" onBack={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Аня Петрова' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Прогресс' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Оценки матчей' })).toBeInTheDocument());
    await assertTestHistory();
  });
});

describe('Прогресс у сотрудников (П8, #1088)', () => {
  const player = { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', group_name: 'U9', external_id: null, birth_date: null, status: 'active' } as never;
  const row = () => { fake.db.players = [{ id: 'p1', created_at: '2026-09-01T00:00:00Z', ends_on: null, external_id: 'KS-0001' }]; }; // строка игрока обязательна (0248)

  it('администратор: вкладка в карточке игрока; до нажатия ничего не грузится', async () => {
    seed(); seedTestHistory();
    row();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    const tab = await screen.findByRole('tab', { name: 'Прогресс' });
    expect(fake.rpcCalls('player_tournament_ratings')).toHaveLength(0);
    fireEvent.click(tab);
    expect(within(await screen.findByRole('region', { name: 'Оценки матчей' })).getByText('A+')).toBeInTheDocument();
    expect(fake.rpcCalls('player_tournament_ratings')).toEqual([{ p: 'p1' }]);
    await assertTestHistory();
  });

  it('тренер: кнопка в карточке игрока своей группы открывает и скрывает прогресс, карточка не пропадает', async () => {
    seed(); seedTestHistory();
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' }];
    render(<Group groups={[{ id: 'g1', name: 'U9' }]} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const button = await screen.findByRole('button', { name: 'Прогресс' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(fake.rpcCalls('player_tournament_ratings')).toHaveLength(0);
    fireEvent.click(button);
    expect(within(await screen.findByRole('region', { name: 'Оценки матчей' })).getByText('A+')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ручные баллы' })).toBeInTheDocument();
    await assertTestHistory();
    fireEvent.click(screen.getByRole('button', { name: 'Скрыть прогресс' }));
    expect(screen.queryByRole('region', { name: 'Оценки матчей' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'История тестирований' })).toBeNull();
  });

  it('отказ базы — ошибка с повтором, а не «оценок нет»', async () => {
    seed();
    row();
    fake.rpc.player_tournament_ratings = () => ({ error: { message: 'forbidden', code: '42501' } });
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Прогресс' }));
    expect(await screen.findByText('Не удалось загрузить прогресс')).toBeInTheDocument();
    expect(screen.queryByText('Оценок пока нет')).toBeNull();
  });
});
