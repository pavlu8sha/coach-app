import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import CoachMatches from './CoachMatches';
import { setClubZone } from '../lib/clubTime';
import { NavProvider, NavRoot, resetDetachedNav, useNav } from '../nav';

const groups = [{ id: 'g1', name: 'U9' }];
const allGroups = [{ id: 'g1', name: 'U9' }, { id: 'g2', name: 'U11' }];

function seed() {
  fake.db.matches = [{ id: 'm1', club_id: 'c1', team: 'U9', played_on: '2026-10-10', opponent: 'Олимп', goals_for: 3, goals_against: 1 }];
  fake.db.players = [
    { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
    { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
    { id: 'p9', full_name: 'Гость Игорь', group_id: 'g2', status: 'active' },
  ];
  fake.db.match_players = [{ match_id: 'm1', player_id: 'p1', played: true, goals: 2, best: false, performance_rating: 4 }, { match_id: 'm1', player_id: 'p9', played: true, goals: 0, best: true, performance_rating: 5 }];
  // модель оценки действует с 2026-01-01 (в тестах матч от 2026-10-10); тесты исторических дат подменяют версии
  fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }, { id: 'g2', name: 'U11', club_id: 'c1' }];
  fake.db.points_rule_versions = [{ club_id: 'c1', effective_from: '2026-01-01', params: { match: { model: 'rating' } } }];
  fake.rpc.save_match = a => a.m ?? 'm-new';
}
const openNewEvent = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Еще/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Новое событие' }));
};
const stepper = (name: string, label: string) => within(screen.getByRole('group', { name })).getByRole('button', { name: label });

describe('«Матчи» по категориям', () => {
  it('соревнования идут отдельными разделами, товарищеские остаются отдельно', async () => {
    fake.db.matches = [
      { id: 'a', team: 'U9', played_on: '2026-10-10', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
      { id: 'b', team: 'U9', played_on: '2026-10-03', opponent: 'Динамо', goals_for: 0, goals_against: 0 },
      { id: 'c', team: 'U9', played_on: '2026-09-05', opponent: 'Локо', goals_for: 2, goals_against: 2 },
      { id: 'd', team: 'U9', played_on: '2026-08-16', opponent: 'Newton', goals_for: 1, goals_against: 0 },
    ];
    fake.rpc.match_tournaments = () => [
      { match_id: 'a', tournament_id: 't1', tournament_name: 'Championship 1', tournament_kind: 'championship', match_kind: 'game' },
      { match_id: 'b', tournament_id: 't1', tournament_name: 'Championship 1', tournament_kind: 'championship', match_kind: 'game' },
      { match_id: 'c', tournament_id: null, tournament_name: null, tournament_kind: null, match_kind: 'friendly' },
      { match_id: 'd', tournament_id: 't9', tournament_name: 'Newton cup', tournament_kind: 'cup', match_kind: 'game' },
    ];
    render(<CoachMatches groups={groups} />);
    expect(await screen.findByText('Championship 1')).toBeInTheDocument();
    const calls = fake.rpcCalls('match_tournaments');
    expect(calls).toHaveLength(1);
    expect([...calls[0].p_match_ids].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(screen.getByRole('button', { name: /Локо/ })).toBeInTheDocument();
    expect(screen.getByText(/Newton cup/)).toBeInTheDocument();
  });
});

describe('«Матчи»: сколько сыграло', () => {
  it('в списке и в заголовке состава показано число игравших', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    expect(await screen.findByText(/играло 2/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Олимп'));
    expect(await screen.findByRole('heading', { name: /Состав · играло 2/ })).toBeInTheDocument();
  });
});

describe('«Матчи» тренера', () => {
  it('лучший игрок уходит в запрос, играющие и голы сохраняются', async () => {
    seed();
    fake.db.match_players = (fake.db.match_players as { player_id: string }[]).filter(r => r.player_id !== 'p9');
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(within(screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement).getByRole('button', { name: 'Назначить лучшим игроком' }));
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    const a = fake.rpcCalls('save_match')[0];
    expect(a).toMatchObject({ m: 'm1', g: 'g1', d: '2026-10-10', opp: 'Олимп', gf: 3, ga: 1 });
    expect(a.roster).toEqual([
      { player_id: 'p1', played: true, goals: 2, best: true, performance_rating: 4 },
      { player_id: 'p2', played: false, goals: 0, best: false, performance_rating: null },
    ]);
  });

  it('обычное сохранение дожидается повторной загрузки состава и сохраняет обновленный состав', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    const held = fake.hold('players');
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    // hold снят только когда эффект reload реально начал запрос players
    await waitFor(() => expect(fake.holds.players ?? []).toHaveLength(0), { timeout: 2000 });
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Иванов Петр' })).not.toBeInTheDocument();
    expect(screen.queryByText('Сохранить матч')).not.toBeInTheDocument();
    // второй ответ отличается от первого состава: новый игрок виден только после release
    fake.db.players = [...fake.db.players, { id: 'p3', full_name: 'Новиков Лев', group_id: 'g1', status: 'active' }];
    held.release();
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument());
    await screen.findByText('Иванов Петр');
    fireEvent.click(await screen.findByRole('button', { name: 'Показать всех игроков команды (2)' }));
    await screen.findByText('Новиков Лев');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Сидоров Ян' }));
    fireEvent.click(within(screen.getByText('Сидоров Ян').closest('.ks-card') as HTMLElement).getByRole('button', { name: 'Оценка B: Сидоров Ян' }));
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(2));
    expect(fake.rpcCalls('save_match')[1].roster).toContainEqual({ player_id: 'p2', played: true, goals: 0, best: false, performance_rating: 3 });
    expect(fake.rpcCalls('save_match')[1].roster).toContainEqual({ player_id: 'p3', played: false, goals: 0, best: false, performance_rating: null });
    expect(fake.rpcCalls('save_match_tech')).toHaveLength(0);
  });

  it('технический результат: смена признака сохраняется одним запросом save_match_tech, без обычного сохранения (#504)', async () => {
    seed();
    fake.rpc.save_match_tech = () => 'm1';
    fake.rpc.set_match_technical = () => null;
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByLabelText('Технический результат (матч не играли)'));
    expect(screen.getByText(/баллы игрокам не начисляются/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match_tech')).toHaveLength(1));
    expect(fake.rpcCalls('save_match_tech')[0]).toMatchObject({ m: 'm1', g: 'g1', tm: null, d: '2026-10-10', opp: 'Олимп', tech: true });
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
    expect(fake.rpcCalls('set_match_technical')).toHaveLength(0);
  });

  it('в форме матча нет текста о старых правилах баллов (#504)', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    expect(screen.queryByText(/лучшему игроку — 3/)).toBeNull();
    expect(screen.queryByText(/победа \+2/)).toBeNull();
    expect(screen.queryByText(/каждый гол \+1/)).toBeNull();
    expect(screen.queryByText(/не больше 5 за матч/)).toBeNull();
    expect(screen.getByText(/оценка тренера от D до A\+, лучшему игроку матча еще \+1, всего не больше 6 за матч/)).toBeInTheDocument();
    expect(screen.getByText(/Голы и результат команды на баллы игрока не влияют/)).toBeInTheDocument();
  });

  it('у тренера есть поиск игроков клуба, но нет удаления матча', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    expect(screen.getByLabelText('Найти игрока')).toBeInTheDocument();
    expect(screen.queryByText('Удалить матч')).toBeNull();
    expect(screen.getByText('Гость Игорь')).toBeInTheDocument(); // игрок из состава, не из группы
  });

  it('новый матч: голов у игроков больше счета — ошибка до обращения к базе', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U9'));
    await screen.findByText('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Забила наша команда'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Забил соперник'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Иванов Петр' }));
    fireEvent.click(stepper('Голы: Иванов Петр', 'Больше'));
    fireEvent.click(stepper('Голы: Иванов Петр', 'Больше'));
    fireEvent.click(screen.getByText('Сохранить матч'));
    expect(await screen.findByText('Голов у игроков больше, чем забила команда.')).toBeInTheDocument();
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
  });

  it('счет из одного числа отклоняется', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U9'));
    await screen.findByText('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Забила наша команда'), { target: { value: '2' } });
    fireEvent.click(screen.getByText('Сохранить матч'));
    expect(await screen.findByText(/оба числа счета/)).toBeInTheDocument();
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
  });

  it('снятие отметки «играл» снимает и лучшего игрока', async () => {
    seed();
    fake.db.match_players = (fake.db.match_players as { player_id: string }[]).filter(r => r.player_id !== 'p9');
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Назначить лучшим игроком' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Иванов Петр' }));
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(fake.rpcCalls('save_match')[0].roster[0]).toEqual({ player_id: 'p1', played: false, goals: 0, best: false, performance_rating: null });
  });

  it('ошибку базы показывает по-русски', async () => {
    seed();
    fake.rpc.save_match = () => ({ error: { message: 'only one best player' } });
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByText('Сохранить матч'));
    expect(await screen.findByText('Лучший игрок может быть только один.')).toBeInTheDocument();
  });
});

describe('«Матчи»: оценка тренера (0223)', () => {
  const card = (name: string) => screen.getByText(name).closest('.ks-card') as HTMLElement;
  const open = async () => {
    seed();
    fake.db.match_players = (fake.db.match_players as { player_id: string }[]).filter(r => r.player_id !== 'p9');
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
  };

  it('сохраненная оценка показана на форме, итог баллов считается автоматически, голы на него не влияют', async () => {
    await open();
    expect(within(card('Иванов Петр')).getByRole('button', { name: 'Оценка A: Иванов Петр' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(card('Иванов Петр')).getByText('Баллов за матч: 4')).toBeInTheDocument();
    fireEvent.click(stepper('Голы: Иванов Петр', 'Больше'));
    expect(within(card('Иванов Петр')).getByText('Баллов за матч: 4')).toBeInTheDocument();
    fireEvent.click(within(card('Иванов Петр')).getByRole('button', { name: 'Назначить лучшим игроком' }));
    expect(within(card('Иванов Петр')).getByText('Баллов за матч: 5')).toBeInTheDocument();
    fireEvent.click(within(card('Иванов Петр')).getByRole('button', { name: 'Оценка A+: Иванов Петр' }));
    expect(within(card('Иванов Петр')).getByText('Баллов за матч: 6')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Начислить/ })).toBeNull();
  });

  it('оценка уходит в запрос; снятие «Играл» сбрасывает оценку, повторная отметка начинается без нее', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Назначить лучшим игроком' }));
    fireEvent.click(screen.getByRole('button', { name: 'Показать всех игроков команды (1)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Сидоров Ян' }));
    fireEvent.click(within(card('Сидоров Ян')).getByRole('button', { name: 'Оценка B: Сидоров Ян' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Сидоров Ян' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Сидоров Ян' }));
    expect(within(card('Сидоров Ян')).getByRole('button', { name: 'Оценка B: Сидоров Ян' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(within(card('Сидоров Ян')).getByRole('button', { name: 'Оценка C: Сидоров Ян' }));
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(fake.rpcCalls('save_match')[0].roster).toEqual([
      { player_id: 'p1', played: true, goals: 2, best: true, performance_rating: 4 },
      { player_id: 'p2', played: true, goals: 0, best: false, performance_rating: 2 },
    ]);
  });

  it('при внесенном счете без оценки у игравшего сохранение отклоняется до обращения к базе', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Оценка A: Иванов Петр' })); // повторное нажатие снимает оценку
    fireEvent.click(screen.getByText('Сохранить матч'));
    expect(await screen.findByText('Выставьте оценку каждому, кто играл.')).toBeInTheDocument();
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
  });

  it('при внесенном счете без лучшего игрока сохранение отклоняется до обращения к базе', async () => {
    await open();
    fireEvent.click(screen.getByText('Сохранить матч'));
    expect(await screen.findByText('Выберите лучшего игрока матча.')).toBeInTheDocument();
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
  });

  it('матч до даты модели оценки (ноябрь) сохраняется без оценок и лучшего, итог баллов не показывается', async () => {
    seed();
    fake.db.match_players = (fake.db.match_players as { player_id: string }[]).filter(r => r.player_id !== 'p9').map(r => ({ ...r, performance_rating: null }));
    fake.db.points_rule_versions = [{ club_id: 'c1', effective_from: '2026-12-01', params: { match: { model: 'rating' } } }, { club_id: 'c1', effective_from: '2026-11-01', params: { match: { played: 1 } } }];
    fake.db.matches = [{ id: 'm1', team: 'U9', played_on: '2026-11-20', opponent: 'Олимп', goals_for: 3, goals_against: 1 }];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(screen.queryByText('Выставьте оценку каждому, кто играл.')).toBeNull();
    expect(screen.queryByText('Выберите лучшего игрока матча.')).toBeNull();
    expect(screen.queryByText(/Баллов за матч:/)).toBeNull();
  });

  it('технический результат: оценки не обязательны', async () => {
    await open();
    fake.rpc.save_match_tech = () => 'm1';
    fireEvent.click(screen.getByRole('button', { name: 'Оценка A: Иванов Петр' }));
    fireEvent.click(screen.getByLabelText('Технический результат (матч не играли)'));
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match_tech')).toHaveLength(1));
    expect(fake.rpcCalls('save_match_tech')[0].roster[0]).toMatchObject({ player_id: 'p1', played: true, performance_rating: null });
  });

  it('ошибки сервера по оценкам показаны по-русски', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Назначить лучшим игроком' }));
    for (const [msg, text] of [['ratings incomplete', 'Выставьте оценку каждому, кто играл.'], ['best player required', 'Выберите лучшего игрока матча.'], ['invalid rating', 'Оценка должна быть от D до A+.'], ['rating without playing', 'Оценку можно выставить только тому, кто играл.']]) {
      fake.rpc.save_match = () => ({ error: { message: msg } });
      fireEvent.click(screen.getByText('Сохранить матч'));
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });
});

describe('«Матчи» администратора', () => {
  it('видит игроков не из группы, ищет и добавляет любого игрока клуба, передает группу пустой для чужой команды', async () => {
    seed();
    fake.db.matches.push({ id: 'm2', team: 'Ушедшая команда', played_on: '2026-09-01', opponent: 'Старый', goals_for: 1, goals_against: 0 });
    render(<CoachMatches groups={allGroups} admin />);
    expect(await screen.findByText('Старый')).toBeInTheDocument(); // видны матчи всех команд
    fireEvent.click(screen.getByText('Олимп'));
    expect(await screen.findByText('Гость Игорь')).toBeInTheDocument(); // игрок из состава, не из группы
    fake.db.players.push({ id: 'p8', full_name: 'Иваненко Олег', group_id: 'g2', status: 'active' });
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'иванен' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить' }));
    expect(await screen.findByRole('checkbox', { name: 'Иваненко Олег' })).toBeInTheDocument();
  });

  it('не предлагает физическое удаление исторического матча администратору', async () => {
    seed();
    render(<CoachMatches groups={allGroups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Удалить матч' })).not.toBeInTheDocument();
    expect(fake.rpcCalls('delete_match')).toHaveLength(0);
  });

  const removeRpc = () => {
    fake.rpc.remove_match_player = a => {
      fake.db.match_players = (fake.db.match_players as { match_id: string; player_id: string }[]).filter(r => !(r.match_id === a.m && r.player_id === a.p));
      return null;
    };
  };

  it('администратор убирает из матча ушедшего игрока через remove_match_player', async () => {
    seed();
    removeRpc();
    render(<CoachMatches groups={allGroups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Гость Игорь');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать из матча: Гость Игорь' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(screen.queryByText('Гость Игорь')).not.toBeInTheDocument());
    expect(fake.rpcCalls('remove_match_player')).toEqual([{ m: 'm1', p: 'p9' }]);
    expect((fake.db.match_players as { player_id: string }[]).some(r => r.player_id === 'p9')).toBe(false);
    expect(await screen.findByText(/Гость Игорь убран из матча\./)).toBeInTheDocument();
  });

  it('модель оценки берется из версий клуба матча, а не другого клуба', async () => {
    seed();
    fake.db.match_players = (fake.db.match_players as { player_id: string }[]).filter(r => r.player_id !== 'p9').map(r => ({ ...r, performance_rating: null }));
    // на одну дату: у клуба группы g1 (c1) модели оценки еще нет, у клуба c2 она уже действует
    fake.db.points_rule_versions = [
      { club_id: 'c2', effective_from: '2026-10-01', params: { match: { model: 'rating' } } },
      { club_id: 'c1', effective_from: '2026-10-01', params: { match: { played: 1 } } },
    ];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(screen.queryByText('Выставьте оценку каждому, кто играл.')).toBeNull();
  });

  it('одинаковое название команды в двух клубах: правила берутся по club_id матча, а не по первой группе', async () => {
    seed();
    // группа g0 клуба c2 с тем же названием U9 стоит первой в списке тренера; матч принадлежит клубу c1
    fake.db.groups = [{ id: 'g0', name: 'U9', club_id: 'c2' }, { id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.match_players = (fake.db.match_players as { player_id: string }[]).filter(r => r.player_id !== 'p9').map(r => ({ ...r, performance_rating: null }));
    fake.db.points_rule_versions = [
      { club_id: 'c2', effective_from: '2026-10-01', params: { match: { model: 'rating' } } },
      { club_id: 'c1', effective_from: '2026-10-01', params: { match: { played: 1 } } },
    ];
    render(<CoachMatches groups={[{ id: 'g0', name: 'U9' }, { id: 'g1', name: 'U9' }]} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(screen.queryByText('Выставьте оценку каждому, кто играл.')).toBeNull();
  });

  it('и наоборот: у клуба матча модель оценки действует, у другого клуба нет', async () => {
    seed();
    fake.db.match_players = (fake.db.match_players as { player_id: string }[]).filter(r => r.player_id !== 'p9').map(r => ({ ...r, performance_rating: null }));
    fake.db.points_rule_versions = [
      { club_id: 'c2', effective_from: '2026-10-01', params: { match: { played: 1 } } },
      { club_id: 'c1', effective_from: '2026-10-01', params: { match: { model: 'rating' } } },
    ];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByText('Сохранить матч'));
    expect(await screen.findByText('Выставьте оценку каждому, кто играл.')).toBeInTheDocument();
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
  });

  it('убранного лучшего игрока заменяет тренер: новый лучший автоматически не назначается', async () => {
    seed();
    removeRpc();
    render(<CoachMatches groups={allGroups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Гость Игорь');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать из матча: Гость Игорь' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/назначен лучшим игроком/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Убрать' }));
    expect(await screen.findByText(/Он был лучшим игроком: выберите нового лучшего/)).toBeInTheDocument();
    expect(screen.queryByText('★ Лучший игрок матча')).not.toBeInTheDocument();
    // без выбора тренера матч не отправляется: понятное предупреждение, запроса нет
    fireEvent.click(screen.getByText('Сохранить матч'));
    expect(await screen.findByText('Выберите лучшего игрока матча.')).toBeInTheDocument();
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
    fireEvent.click(within(screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement).getByRole('button', { name: 'Назначить лучшим игроком' }));
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(fake.rpcCalls('save_match')[0].roster).toEqual(expect.arrayContaining([expect.objectContaining({ player_id: 'p1', best: true })]));
  });

  it('тренер видит «Убрать из матча» сразу, без переключателя, и убирает игрока через remove_match_player', async () => {
    seed();
    removeRpc();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать из матча: Иванов Петр' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument());
    expect(fake.rpcCalls('remove_match_player')).toEqual([{ m: 'm1', p: 'p1' }]);
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
    expect(await screen.findByText('Иванов Петр убран из матча.')).toBeInTheDocument();
  });

  it('при отказе функции игрок остается в составе и показана ошибка', async () => {
    seed();
    fake.rpc.remove_match_player = () => ({ data: null, error: { message: 'forbidden' } });
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать из матча: Иванов Петр' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Убрать' }));
    expect(await screen.findByText('Нет прав на это действие для выбранной группы.')).toBeInTheDocument();
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
  });

  it('тренер видит матчи всех команд и может фильтровать по команде', async () => {
    seed();
    fake.db.matches = [...(fake.db.matches as any[]), { id: 'm2', team: 'U11', played_on: '2026-10-12', opponent: 'Спартак', goals_for: 1, goals_against: 0 }];
    render(<CoachMatches groups={allGroups} allTeams />);
    expect(await screen.findByText('Олимп')).toBeInTheDocument();
    expect(screen.getByText('Спартак')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U11' } });
    expect(await screen.findByText('Спартак')).toBeInTheDocument();
    expect(screen.queryByText('Олимп')).not.toBeInTheDocument();
  });

  it('список команд в фильтре идет в едином порядке групп', async () => {
    seed();
    fake.db.matches = ['U9-B', 'Ortachala U12', 'U13-A', 'U9', 'U7', 'U10'].map((team, i) => ({ id: 'o' + i, team, played_on: '2026-10-1' + i, opponent: 'Т' + i, goals_for: 1, goals_against: 0 }));
    render(<CoachMatches groups={allGroups} allTeams />);
    const sel = await screen.findByLabelText('Команда');
    expect(Array.from(sel.querySelectorAll('option')).map(o => o.textContent)).toEqual(['Все команды', 'U7', 'U9', 'U9-B', 'U10', 'U13-A', 'Ortachala U12']);
  });
});

describe('«Новое событие»', () => {
  it('событие без игр показывается со счетчиками, состав открывается и меняется', async () => {
    fake.db.matches = [];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' }];
    let roster = [{ player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'festival', name: 'Фестиваль осени', starts_on: '2026-11-01', players: roster.length, games: 0 }];
    fake.rpc.event_roster = () => roster;
    fake.rpc.event_roster_add = a => { roster = [...roster, { player_id: (a.ids as string[])[0], full_name: 'Иванов Петр', group_name: 'U9' }]; return null; };
    render(<CoachMatches groups={groups} allTeams />);
    expect(await screen.findByText('Фестиваль осени · U9')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Состав и игры события'));
    await screen.findByText('Сидоров Ян');
    fireEvent.click(screen.getByText('Добавить всю команду U9'));
    const dialog = await screen.findByRole('dialog', { name: 'Добавить игроков в состав?' });
    expect(within(dialog).getByText('1')).toBeInTheDocument();
    expect(within(dialog).getByText(/взнос события/)).toBeInTheDocument();
    expect(fake.rpcCalls('event_roster_add')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Добавить в состав' }));
    await waitFor(() => expect(fake.rpcCalls('event_roster_add')).toHaveLength(1));
    expect(fake.rpcCalls('event_roster_add')[0]).toMatchObject({ t: 'e1', ids: ['p1'] });
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
  });

  it('«Добавить всю команду»: без подтверждения ничего не добавляется; уже добавленных окно не считает', async () => {
    fake.db.matches = [];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
    ];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'festival', name: 'Фестиваль осени', starts_on: '2026-11-01', players: 1, games: 0 }];
    fake.rpc.event_roster = () => [{ player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9' }];
    fake.rpc.event_roster_add = () => null;
    render(<CoachMatches groups={groups} allTeams />);
    await screen.findByText('Фестиваль осени · U9');
    fireEvent.click(screen.getByText('Состав и игры события'));
    await screen.findByText('Сидоров Ян');
    fireEvent.click(screen.getByText('Добавить всю команду U9'));
    const dialog = await screen.findByRole('dialog', { name: 'Добавить игроков в состав?' });
    expect(within(dialog).getByText('1')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fake.rpcCalls('event_roster_add')).toHaveLength(0);
  });

  it('«Добавить всю команду»: если все уже в составе, окно не открывается и запрос не уходит', async () => {
    fake.db.matches = [];
    fake.db.players = [{ id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'festival', name: 'Фестиваль осени', starts_on: '2026-11-01', players: 1, games: 0 }];
    fake.rpc.event_roster = () => [{ player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9' }];
    render(<CoachMatches groups={groups} allTeams />);
    await screen.findByText('Фестиваль осени · U9');
    fireEvent.click(screen.getByText('Состав и игры события'));
    await screen.findByText('Сидоров Ян');
    fireEvent.click(screen.getByText('Добавить всю команду U9'));
    expect(await screen.findByText('Вся команда уже в составе.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.rpcCalls('event_roster_add')).toHaveLength(0);
  });

  it('«Добавить матч»: одно окно; чемпионат открывает событие, где добавляется игра', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'championship', name: 'Чемпионат осени', starts_on: '2026-10-01', players: 0, games: 0 }];
    fake.rpc.event_roster = () => [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    const card = screen.getByLabelText('Добавить матч');
    expect(within(card).getByText('Товарищеский или кубковый матч')).toBeInTheDocument();
    fireEvent.click(within(card).getByText('Чемпионат осени'));
    expect(await screen.findByRole('button', { name: 'Добавить матчи (серия)' })).toBeInTheDocument();
    expect(screen.queryByText('Сохранить матч')).not.toBeInTheDocument();
  });

  it('«Добавить матч»: команда для товарищеского выбирается сразу, форма открывается с этой группой', async () => {
    seed();
    render(<CoachMatches groups={allGroups} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U11'));
    expect(await screen.findByRole('heading', { name: 'Новый матч' })).toBeInTheDocument();
    expect(screen.getByLabelText('Группа')).toHaveValue('g:g2');
  });

  it('«Добавить матч»: выбор группы U13-B оставляет в составе детей группы и записывает команду матча U13-B', async () => {
    seed();
    const ab = [{ id: 'g1', name: 'U13-A' }, { id: 'g2', name: 'U13-B' }];
    fake.db.matches = [];
    fake.db.groups = ab;
    fake.db.players = [
      { id: 'pa', full_name: 'Алиев Анар', group_id: 'g1', status: 'active' },
      { id: 'pb', full_name: 'Беридзе Бека', group_id: 'g2', status: 'active' },
    ];
    fake.rpc.save_match = () => 'm-b';
    fake.rpc.set_match_team_group = () => null;
    render(<CoachMatches groups={ab} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U13'));
    expect(await screen.findByRole('heading', { name: 'Новый матч' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Матч только этой группы/ })).not.toBeInTheDocument(); // отдельной галочки нет
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'g:g2' } });
    expect(await screen.findByText('Беридзе Бека')).toBeInTheDocument();
    expect(screen.queryByText('Алиев Анар')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить матч' }));
    await waitFor(() => expect(fake.rpcCalls('set_match_team_group')).toHaveLength(1));
    expect(fake.rpcCalls('set_match_team_group')[0]).toEqual({ m: 'm-b', g: 'g2', exact: true });
    // после сохранения состав остается только группы
    await screen.findByText(/Матч сохранен/);
    expect(screen.queryByText('Алиев Анар')).not.toBeInTheDocument();
    expect(screen.queryByText('Алиев Анар')).not.toBeInTheDocument();
  });

  it('«Добавить матч»: выбор команды U13 открывает «U13 (все группы)»: состав всех групп, команда матча не меняется; можно переключиться на группу и обратно', async () => {
    seed();
    const ab = [{ id: 'g1', name: 'U13-A' }, { id: 'g2', name: 'U13-B' }];
    fake.db.matches = [];
    fake.db.groups = ab;
    fake.db.players = [
      { id: 'pa', full_name: 'Алиев Анар', group_id: 'g1', status: 'active' },
      { id: 'pb', full_name: 'Беридзе Бека', group_id: 'g2', status: 'active' },
    ];
    fake.rpc.save_match = () => 'm-all';
    fake.rpc.set_match_team_group = () => null;
    render(<CoachMatches groups={ab} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U13'));
    expect(await screen.findByRole('heading', { name: 'Новый матч' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'U13 (все группы)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Группа')).toHaveValue('t:g1');
    expect(await screen.findByText('Алиев Анар')).toBeInTheDocument();
    expect(await screen.findByText('Беридзе Бека')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить матч' }));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(fake.rpcCalls('set_match_team_group')).toHaveLength(0);
  });

  it('«Добавить матч»: группа без буквы (U11) команду матча не меняет', async () => {
    seed();
    fake.rpc.set_match_team_group = () => null;
    render(<CoachMatches groups={allGroups} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U11'));
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить матч' }));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(fake.rpcCalls('set_match_team_group')).toHaveLength(0);
  });

  it('«Добавить матч»: команда без своей группы (U12 из кубка) не подменяется первой группой', async () => {
    seed();
    fake.rpc.event_list = () => [{ id: 'e5', team: 'U12', kind: 'cup', name: 'Newton cup', starts_on: '2026-06-14', players: 0, games: 0, status: 'finished' }];
    render(<CoachMatches groups={allGroups} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U12'));
    expect(await screen.findByRole('heading', { name: 'Новый матч' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Группа')).not.toBeInTheDocument();
    expect(screen.getByText(/В клубе нет группы «U12»/)).toBeInTheDocument();
  });

  it('«Добавить матч»: администратор создает матч команды без группы через save_match_team', async () => {
    seed();
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    fake.rpc.event_list = () => [{ id: 'e5', team: 'U12', kind: 'cup', name: 'Newton cup', starts_on: '2026-06-14', players: 0, games: 0, status: 'finished' }];
    fake.rpc.save_match_team = a => { calls.push({ name: 'save_match_team', args: a }); return 'm-u12'; };
    fake.rpc.save_match = a => { calls.push({ name: 'save_match', args: a }); return 'm-x'; };
    render(<CoachMatches groups={allGroups} admin />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U12'));
    expect(await screen.findByText(/состав собирайте поиском/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить матч' }));
    await waitFor(() => expect(calls.some(c => c.name === 'save_match_team' && c.args.tm === 'U12')).toBe(true));
    expect(calls.some(c => c.name === 'save_match')).toBe(false);
  });

  it('разделы команд не смешивают одно соревнование, фильтр оставляет только выбранную команду', async () => {
    fake.db.matches = [
      { id: 'a', team: 'U9', played_on: '2020-01-01', opponent: 'Олимпи', goals_for: 2, goals_against: 0 },
      { id: 'b', team: 'U11', played_on: '2020-01-02', opponent: 'Динамо', goals_for: 0, goals_against: 1 },
    ];
    fake.rpc.match_tournaments = () => ['a', 'b'].map(match_id => ({ match_id, tournament_id: 'cup', tournament_name: 'Newton', match_kind: 'game' }));
    render(<CoachMatches groups={allGroups} admin />);
    const first = within(await screen.findByRole('region', { name: 'U9' }));
    const second = within(screen.getByRole('region', { name: 'U11' }));
    expect(first.getByRole('heading', { name: 'U9' })).toBeVisible();
    fireEvent.click(first.getByRole('button', { name: /История матчей/ }));
    expect(first.getByRole('button', { name: /Олимпи/ })).toBeVisible();
    expect(second.getByRole('button', { name: /История матчей/, expanded: false })).toBeVisible();
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U11' } });
    expect(await screen.findByRole('heading', { name: 'U11' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'U9' })).toBeNull();
  });

  it('между двумя играми кубка видна ближайшая товарищеская, а история доступна один раз', async () => {
    fake.db.matches = [
      { id: 'a', team: 'U9', played_on: '2099-01-03', opponent: 'Олимпи' },
      { id: 'b', team: 'U9', played_on: '2099-01-01', opponent: 'Динамо' },
      { id: 'c', team: 'U9', played_on: '2099-01-02', opponent: 'Локо' },
      { id: 'd', team: 'U9', played_on: '2020-01-02', opponent: 'Волна' },
    ];
    fake.rpc.match_tournaments = () => ['a', 'b', 'd'].map(match_id => ({ match_id, tournament_id: 'cup', tournament_name: 'Newton', match_kind: 'game' }));
    render(<CoachMatches groups={groups} />);
    const list = within(await screen.findByRole('region', { name: 'U9' }));
    expect(list.getAllByRole('button', { name: /Динамо|Олимпи|Локо/ }).map(b => b.querySelector('.ks-row-title')?.textContent)).toEqual(['Динамо', 'Локо', 'Олимпи']);
    expect(list.getByRole('button', { name: /Олимпи.*Newton/ })).toBeVisible();
    expect(list.getByRole('button', { name: /История матчей/, expanded: false })).toBeVisible();
  });

  it('технический результат, отмена и черновик не меняют дату последней сыгранной игры', async () => {
    fake.db.matches = [
      { id: 'a', team: 'U9', played_on: '2020-01-01', opponent: 'Олимпи', goals_for: 2, goals_against: 1 },
      { id: 'b', team: 'U9', played_on: '2020-01-03', opponent: 'Динамо', technical: true, goals_for: 3, goals_against: 0 },
      { id: 'c', team: 'U9', played_on: '2020-01-02', opponent: 'Локо', goals_for: 0, goals_against: 0 },
      { id: 'd', team: 'U9', played_on: '2099-01-02', opponent: 'Волна', lifecycle_status: 'cancelled' },
      { id: 'e', team: 'U9', played_on: '2020-01-04', opponent: 'Метеор', lifecycle_status: 'draft' },
    ];
    fake.rpc.match_tournaments = () => ['a', 'b', 'd', 'e'].map(match_id => ({ match_id, tournament_id: 'cup', tournament_name: 'Newton', match_kind: 'game' }));
    render(<CoachMatches groups={groups} />);
    const friendly = await screen.findByRole('button', { name: /Локо/ });
    expect(friendly.compareDocumentPosition(screen.getByRole('region', { name: 'Newton' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('по одинаковому названию: отдельная история каждого турнира, сортировка по последней игре', async () => {
    fake.db.matches = [
      { id: 'm1', team: 'U9', played_on: '2020-10-01', opponent: 'Первый матч', goals_for: 2, goals_against: 1 },
      { id: 'm2', team: 'U9', played_on: '2020-10-20', opponent: 'Архивная игра', goals_for: 1, goals_against: 0 },
      { id: 'm3', team: 'U9', played_on: '2020-10-05', opponent: 'Без турнира' },
    ];
    fake.rpc.event_list = () => [
      { id: 'e1', team: 'U9', kind: 'cup', name: 'Кубок города', players: 0, games: 1, status: 'active' },
      { id: 'e2', team: 'U9', kind: 'cup', name: 'Кубок города', players: 0, games: 1, status: 'finished' },
    ];
    fake.rpc.match_tournaments = () => [
      { match_id: 'm1', tournament_id: 'e1', tournament_name: 'Кубок города', tournament_kind: 'cup', match_kind: 'game' },
      { match_id: 'm2', tournament_id: 'e2', tournament_name: 'Кубок города', tournament_kind: 'cup', match_kind: 'game' },
    ];
    render(<CoachMatches groups={groups} />);
    const active = await screen.findByRole('region', { name: /Кубок города.*Идет/ });
    const finished = screen.getByRole('region', { name: /Кубок города.*Завершен/ });
    const standalone = screen.getByRole('button', { name: /Без турнира/ });
    expect(standalone.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(finished.compareDocumentPosition(standalone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const activeHistory = within(active).getByRole('button', { name: 'История матчей (1)', expanded: false });
    const finishedHistory = within(finished).getByRole('button', { name: 'История матчей (1)', expanded: false });
    expect(activeHistory.getAttribute('aria-controls')).not.toBe(finishedHistory.getAttribute('aria-controls'));
    expect(screen.queryByRole('button', { name: /Первый матч|Архивная игра/ })).toBeNull();
    fireEvent.click(finishedHistory);
    expect(screen.getByRole('button', { name: /Архивная игра/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Первый матч/ })).toBeNull();
    fireEvent.click(activeHistory);
    expect(screen.getByRole('button', { name: /Первый матч/ })).toBeInTheDocument();
    expect(finishedHistory).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: /Первый матч/ }));
    expect(await screen.findByRole('button', { name: /Назад/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByRole('button', { name: /Первый матч/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Архивная игра/ })).toBeInTheDocument();
  });

  it('показывает все ближайшие матчи по времени клуба, сворачивает только историю', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-15T21:30:00Z')); // в Тбилиси уже 16 декабря.
      const base = { team: 'U9', goals_for: null, goals_against: null, lifecycle_status: 'published' };
      fake.db.matches = [
        { ...base, id: 'm5', played_on: '2026-12-17', opponent: 'Завтра' },
        { ...base, id: 'm4', played_on: '2026-12-16', starts_at: '2026-12-16T16:00:00+04:00', opponent: 'Сегодня вечером' },
        { ...base, id: 'm2', played_on: '2026-12-16', starts_at: '2026-12-16T10:00:00+04:00', opponent: 'Сегодня утром' },
        { ...base, id: 'm3', played_on: '2026-12-16', opponent: 'Сегодня без времени' },
        { ...base, id: 'm6', played_on: '2026-12-19', opponent: 'Отмененный будущий', lifecycle_status: 'cancelled' },
        { ...base, id: 'm7', played_on: '2026-12-15', opponent: 'Вчера нет счета' },
        { ...base, id: 'm8', played_on: '2026-12-16', opponent: 'Сегодня сыграли', goals_for: 2, goals_against: 1 },
        { ...base, id: 'm9', played_on: '2026-12-19', opponent: 'Технический итог', technical: true, goals_for: 3, goals_against: 0 },
        { ...base, id: 'm10', played_on: '2026-12-14', opponent: 'Отложенный черновик', lifecycle_status: 'draft' },
        { ...base, id: 'm11', played_on: '2026-12-18', opponent: 'Будущий в завершенном' },
        { ...base, id: 'm12', played_on: '2026-12-18', opponent: 'Только будущий' },
      ];
      fake.rpc.event_list = () => [
        { id: 'e1', team: 'U9', kind: 'cup', name: 'Смешанный', players: 0, games: 10, status: 'active' },
        { id: 'e2', team: 'U9', kind: 'cup', name: 'Завершенное событие', players: 0, games: 1, status: 'finished' },
        { id: 'e3', team: 'U9', kind: 'cup', name: 'Без истории', players: 0, games: 1, status: 'active' },
        { id: 'e4', team: 'U9', kind: 'cup', name: 'Пустое событие', players: 0, games: 0, status: 'active' },
      ];
      fake.rpc.match_tournaments = () => fake.db.matches.map(({ id }) => ({
        match_id: id, tournament_id: id === 'm11' ? 'e2' : id === 'm12' ? 'e3' : 'e1',
        tournament_name: id === 'm11' ? 'Завершенное событие' : id === 'm12' ? 'Без истории' : 'Смешанный',
        tournament_kind: 'cup', match_kind: 'game',
      }));
      render(<CoachMatches groups={groups} />);
      const mixed = within(await screen.findByRole('region', { name: /Смешанный/ }));
      expect(mixed.getAllByRole('button').filter(x => x.classList.contains('ks-row')).map(x => x.querySelector('.ks-row-title')?.textContent)).toEqual([
        'Сегодня утром', 'Сегодня вечером', 'Сегодня без времени', 'Завтра',
      ]);
      expect(mixed.getByRole('button', { name: /Сегодня утром.*10:00.*Предстоит/ })).toBeInTheDocument();
      expect(mixed.getByRole('button', { name: /Сегодня вечером.*16:00.*Предстоит/ })).toBeInTheDocument();
      expect(mixed.getByRole('button', { name: /Сегодня без времени.*Без счета/ })).toBeInTheDocument();
      const disclosure = mixed.getByRole('button', { name: 'История матчей (5)', expanded: false });
      expect(mixed.queryByRole('button', { name: /Отмененный будущий|Вчера нет счета|Сегодня сыграли|Технический итог|Отложенный черновик/ })).toBeNull();
      fireEvent.click(disclosure);
      expect(mixed.getByRole('button', { name: /Отложенный черновик.*Черновик/ })).toBeInTheDocument();
      expect(mixed.getByRole('button', { name: /Отмененный будущий.*Отменен/ })).toBeInTheDocument();
      expect(mixed.getByRole('button', { name: /Вчера нет счета.*Без счета/ })).toBeInTheDocument();
      expect(mixed.getByRole('button', { name: /Сегодня сыграли.*2:1/ })).toBeInTheDocument();
      expect(mixed.getByRole('button', { name: /Технический итог.*3:0/ })).toBeInTheDocument();
      fireEvent.click(disclosure);
      expect(mixed.getByRole('button', { name: /Сегодня утром/ })).toBeInTheDocument();
      for (const name of [/Без истории/, /Завершенное событие/, /Пустое событие/]) {
        const region = within(screen.getByRole('region', { name }));
        expect(region.queryByRole('button', { name: /История матчей/ })).toBeNull();
        expect(region.getByRole('button', { name: /Состав и игры события/ })).toBeInTheDocument();
      }
      expect(screen.getByRole('button', { name: /Будущий в завершенном/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Только будущий/ })).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  // docs/acceptance/coach-match-upcoming-by-time.md
  it.each([
    ['ПН1: за минуту до начала', '2026-12-25T13:29:00Z', 'Asia/Tbilisi', 'Предстоит'],
    ['ПН2: ровно в начало', '2026-12-25T13:30:00Z', 'Asia/Tbilisi', 'Без счета'],
    ['ПН2: после начала', '2026-12-25T15:00:00Z', 'Asia/Tbilisi', 'Без счета'],
    ['ПН4: другой пояс клуба, до начала', '2026-12-25T13:29:00Z', 'America/New_York', 'Предстоит'],
    ['ПН4: другой пояс клуба, после начала', '2026-12-25T13:31:00Z', 'America/New_York', 'Без счета'],
  ])('%s: отметка сегодняшнего матча без счета', async (_name, now, zone, label) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(now));
      setClubZone(zone);
      const base = { team: 'U9', played_on: '2026-12-25', starts_at: '2026-12-25T13:30:00Z', goals_for: null, goals_against: null, lifecycle_status: 'published' };
      fake.db.matches = [{ ...base, id: 'm1', opponent: 'Кубковый' }, { ...base, id: 'm2', opponent: 'Товарищеский' }];
      fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Кубок', players: 0, games: 1, status: 'active' }];
      fake.rpc.match_tournaments = () => [
        { match_id: 'm1', tournament_id: 'e1', tournament_name: 'Кубок', tournament_kind: 'cup', match_kind: 'game' },
        { match_id: 'm2', tournament_id: null, tournament_name: null, tournament_kind: null, match_kind: 'friendly' },
      ];
      render(<CoachMatches groups={groups} />);
      for (const opponent of ['Кубковый', 'Товарищеский']) {
        expect(await screen.findByRole('button', { name: new RegExp(`${opponent}.*${label}`) })).toBeInTheDocument();
      }
    } finally { vi.useRealTimers(); setClubZone('Asia/Tbilisi'); }
  });

  it('ПН6: матч начался, пока список открыт: отметка меняется без выхода с экрана', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-25T13:29:00Z'));
      fake.db.matches = [{ id: 'm1', team: 'U9', played_on: '2026-12-25', starts_at: '2026-12-25T13:30:00Z', opponent: 'Олимп', goals_for: null, goals_against: null, lifecycle_status: 'published' }];
      render(<CoachMatches groups={groups} />);
      expect(await screen.findByRole('button', { name: /Олимп.*Предстоит/ })).toBeInTheDocument();
      // Запрос часов начинается после подписки на focus; моделируем возвращение к уже открытому экрану.
      await waitFor(() => expect(fake.rpcCalls('server_now')).toHaveLength(1));
      vi.setSystemTime(new Date('2026-12-25T13:31:00Z'));
      fireEvent.focus(window);
      expect(await screen.findByRole('button', { name: /Олимп.*Без счета/ })).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('«Добавить матч»: завершенные соревнования не предлагаются, в списке они помечены', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [
      { id: 'e1', team: 'U9', kind: 'championship', name: 'Championship 2', starts_on: '2026-10-20', players: 0, games: 0, status: 'active' },
      { id: 'e2', team: 'U9', kind: 'championship', name: 'Championship 1', starts_on: '2026-09-01', players: 0, games: 0, status: 'finished' },
    ];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    const card = screen.getByLabelText('Добавить матч');
    expect(within(card).getByText('Championship 2')).toBeInTheDocument();
    expect(within(card).queryByText('Championship 1')).not.toBeInTheDocument();
    expect(screen.getByText('Завершен')).toBeInTheDocument();
    expect(screen.getByText('Идет')).toBeInTheDocument();
  });

  it('администратор завершает и возвращает соревнование, тренеру кнопки нет', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'championship', name: 'Championship 2', starts_on: '2026-10-20', players: 0, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.event_set_status = () => null;
    const first = render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Завершить соревнование' }));
    await waitFor(() => expect(fake.rpcCalls('event_set_status')).toEqual([{ t: 'e1', s: 'finished' }]));
    expect(await screen.findByRole('button', { name: 'Вернуть в работу' })).toBeInTheDocument();
    expect(screen.getByText('Завершен')).toBeInTheDocument(); // статус соревнования выделен в шапке события
    first.unmount();
    resetDetachedNav(); // второй экран — как новый вход
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    await screen.findByText('Матчи турнира', { selector: 'h2' });
    expect(screen.queryByRole('button', { name: /Завершить соревнование|Вернуть в работу/ })).not.toBeInTheDocument();
  });

  it('0270: администратор отменяет турнир с причиной, затем возвращает; отмененный не предлагается в «Добавить матч»', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Кубок', starts_on: '2026-12-23', players: 3, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.event_cancel = () => null;
    fake.rpc.event_restore = () => null;
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    const cancelBtn = await screen.findByRole('button', { name: 'Отменить турнир' });
    expect(cancelBtn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина отмены турнира'), { target: { value: ' Не набрали команды ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отменить турнир' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Не набрали команды')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отменить турнир' }));
    await waitFor(() => expect(fake.rpcCalls('event_cancel')).toEqual([{ t: 'e1', reason: 'Не набрали команды' }]));
    expect(await screen.findByText(/Турнир отменен: Не набрали команды\. Состав/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Матчи турнира' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Добавить матчи (серия)' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть турнир' }));
    await waitFor(() => expect(fake.rpcCalls('event_restore')).toEqual([{ t: 'e1' }]));
    expect(await screen.findByRole('button', { name: 'Завершить соревнование' })).toBeInTheDocument();
  });

  it('0270: администратор удаляет пустое событие после подтверждения; ошибка «не пустое» показывается понятно; у события с играми кнопки нет', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Кубок', starts_on: '2026-12-23', players: 0, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    let fail = true;
    fake.rpc.event_delete = () => (fail ? { data: null, error: { message: 'event not empty' } } : null);
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить событие' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить событие' }));
    await waitFor(() => expect(fake.rpcCalls('event_delete')).toEqual([{ t: 'e1' }]));
    expect(await screen.findByText(/удалить его нельзя/)).toBeInTheDocument();
    fail = false;
  });

  it('0270: события с играми не удалить из экрана, а тренеру отмена и удаление не показываются', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Кубок', starts_on: '2026-12-23', players: 2, games: 2, status: 'active' }];
    fake.rpc.event_roster = () => [];
    const first = render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    await screen.findByRole('button', { name: 'Отменить турнир' });
    expect(screen.queryByRole('button', { name: 'Удалить событие' })).not.toBeInTheDocument();
    first.unmount();
    resetDetachedNav();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    await screen.findByText('Матчи турнира', { selector: 'h2' });
    expect(screen.queryByRole('button', { name: /Отменить турнир|Удалить событие|Вернуть турнир/ })).not.toBeInTheDocument();
  });

  it('0270: отмененное событие не предлагается в «Добавить матч» и помечено «отменен»', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [
      { id: 'e1', team: 'U9', kind: 'championship', name: 'Championship 2', starts_on: '2026-10-20', players: 0, games: 0, status: 'active' },
      { id: 'e2', team: 'U9', kind: 'cup', name: 'Кубок отменен', starts_on: '2026-12-23', players: 0, games: 0, status: 'cancelled' },
    ];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    const card = screen.getByLabelText('Добавить матч');
    expect(within(card).getByText('Championship 2')).toBeInTheDocument();
    expect(within(card).queryByText('Кубок отменен')).not.toBeInTheDocument();
    expect(screen.getByText('Отменен')).toBeInTheDocument();
  });

  describe('матч чемпионата и ушедшие игроки', () => {
    const setupChamp = (rows: Record<string, unknown>[]) => {
      fake.db.matches = [{ id: 'm1', team: 'U9', played_on: '2026-11-02', opponent: 'Олимп', goals_for: null, goals_against: null }];
      fake.db.players = [
        { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
        { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'inactive' },
      ];
      fake.db.match_players = rows;
      fake.rpc.match_tournaments = () => [{ match_id: 'm1', tournament_id: 't1', tournament_name: 'Ч1', tournament_kind: 'championship', match_kind: 'game' }];
      fake.rpc.event_roster = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9' }, { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9' }];
    };

    it('игрок со статусом «не занимается» не предлагается в составе матча события', async () => {
      setupChamp([]);
      render(<CoachMatches groups={groups} />);
      fireEvent.click(await screen.findByText('Олимп'));
      await screen.findByText('Иванов Петр');
      expect(screen.queryByText('Сидоров Ян')).not.toBeInTheDocument();
    });

    it('если у ушедшего игрока уже есть запись в этом матче, он остается в нем', async () => {
      setupChamp([{ match_id: 'm1', player_id: 'p2', played: true, goals: 0, best: false }]);
      render(<CoachMatches groups={groups} />);
      fireEvent.click(await screen.findByText('Олимп'));
      expect(await screen.findByText('Сидоров Ян')).toBeInTheDocument();
    });
  });

  it('в составе события у каждого игрока кнопка «Убрать», пометки «играл в матче» нет', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'championship', name: 'Ч2', starts_on: '2026-11-01', players: 2, games: 0 }];
    fake.rpc.event_roster = () => [
      { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9' },
      { player_id: 'p2', full_name: 'Руб Дан', group_name: 'U10' },
    ];
    render(<CoachMatches groups={groups} allTeams />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    await screen.findByText('Руб Дан');
    expect(screen.getByRole('button', { name: 'Убрать: Иванов Петр' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Убрать: Руб Дан' })).toBeInTheDocument();
    expect(screen.queryByText('играл в матче')).toBeNull();
  });

  it('тренеру кнопка «Новое событие» не показывается, подсказка отправляет к администратору (0194)', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [];
    fake.rpc.event_create = () => 'e-new';
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    expect(screen.getByText(/Чемпионаты и фестивали создает администратор/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Еще/ })).toBeNull(); // у тренера меню «⋯» нет, «Новое событие» недоступно
    expect(screen.queryByRole('menuitem', { name: 'Новое событие' })).toBeNull();
    expect(fake.rpcCalls('event_create')).toHaveLength(0);
  });

  it('администратору кнопка «Новое событие» показывается, создание уходит в базу', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [];
    fake.rpc.event_create = () => 'e-new';
    render(<CoachMatches groups={groups} allTeams admin />);
    await openNewEvent();
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Чемпионат 2' } });
    fireEvent.click(screen.getByText('Создать событие'));
    await waitFor(() => expect(fake.rpcCalls('event_create')).toHaveLength(1));
    expect(fake.rpcCalls('event_create')[0]).toMatchObject({ k: 'championship', tm: 'U9', nm: 'Чемпионат 2' });
  });

  it('администратор: взнос за чемпионат подставляется из настроек клуба (свой у команды или общий), введенный вручную важнее (#339)', async () => {
    fake.db.matches = [];
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [
      { club_id: 'c1', key: 'matches.champFee', scope: '', value: '200' },
      { club_id: 'c1', key: 'matches.champFee', scope: 'U9', value: '300' },
    ];
    fake.rpc.event_list = () => [];
    fake.rpc.event_create = () => 'e-new';
    render(<CoachMatches groups={groups} allTeams admin />);
    await openNewEvent();
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Чемпионат 2' } });
    await waitFor(() => expect(screen.getByLabelText(/Взнос/)).toHaveAttribute('placeholder', '300'));
    fireEvent.click(screen.getByText('Создать событие'));
    await waitFor(() => expect(fake.rpcCalls('event_create')).toHaveLength(1));
    expect(fake.rpcCalls('event_create')[0]).toMatchObject({ tm: 'U9', fee: 300 });
  });

  it('администратор: взнос за чемпионат подставляется из настроек клуба (свой у команды или общий), введенный вручную важнее (#339)', async () => {
    fake.db.matches = [];
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [
      { club_id: 'c1', key: 'matches.champFee', scope: '', value: '200' },
      { club_id: 'c1', key: 'matches.champFee', scope: 'U9', value: '300' },
    ];
    fake.rpc.event_list = () => [];
    fake.rpc.event_create = () => 'e-new';
    render(<CoachMatches groups={groups} allTeams admin />);
    await openNewEvent();
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Чемпионат 2' } });
    await waitFor(() => expect(screen.getByLabelText(/Взнос/)).toHaveAttribute('placeholder', '300'));
    fireEvent.click(screen.getByText('Создать событие'));
    await waitFor(() => expect(fake.rpcCalls('event_create')).toHaveLength(1));
    expect(fake.rpcCalls('event_create')[0]).toMatchObject({ tm: 'U9', fee: 300 });
  });

  it('состав копируется из выбранного события, по умолчанию не копируется', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'championship', name: 'Ч1', starts_on: '2026-11-01', players: 2, games: 0 }];
    fake.rpc.event_create = () => 'e-new';
    render(<CoachMatches groups={groups} admin />);
    await openNewEvent();
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Ч2' } });
    fireEvent.click(screen.getByText('Создать событие'));
    await waitFor(() => expect(fake.rpcCalls('event_create')).toHaveLength(1));
    expect(fake.rpcCalls('event_create')[0]).toMatchObject({ copy_from: null });
    await openNewEvent();
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Ч3' } });
    fireEvent.change(screen.getByLabelText('Скопировать состав из события'), { target: { value: 'e1' } });
    fireEvent.click(screen.getByText('Создать событие'));
    await waitFor(() => expect(fake.rpcCalls('event_create')).toHaveLength(2));
    expect(fake.rpcCalls('event_create')[1]).toMatchObject({ nm: 'Ч3', copy_from: 'e1' });
  });
});

describe('Взносы события (администратор)', () => {
  const setup = () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'championship', name: 'Ч1', starts_on: '2026-11-01', players: 2, games: 0 }];
    fake.rpc.event_roster = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9' }, { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9' }];
    fake.rpc.event_fees = () => [
      { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 50, paid: 50 },
      { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 50, paid: 20 },
    ];
    fake.rpc.event_payments = () => [{ id: 'x1', player_id: 'p1', full_name: 'Иванов Петр', amount: 50, paid_on: '2026-10-20', method: 'Перевод', comment: null, cancelled: false }];
    fake.rpc.event_pay_req = () => 1;
    fake.rpc.event_discount = () => null;
    fake.rpc.event_cancel_payment = () => null;
  };

  it('показывает долги и записывает оплату выбранным со способом и датой', async () => {
    setup();
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    expect(await screen.findByText('Долг 30 ₾')).toBeInTheDocument();
    expect(screen.getByText('Оплачен')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Платит: Сидоров Ян'));
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Наличные' } });
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByText('Записать оплату (1)'));
    await waitFor(() => expect(fake.rpcCalls('event_pay_req')).toHaveLength(1));
    expect(fake.rpcCalls('event_pay_req')[0]).toMatchObject({ t: 'e1', ids: ['p2'], amt: null, mth: 'Наличные' });
  });

  it('показывает причину, прежнюю сумму и автора последней скидки', async () => {
    setup();
    fake.rpc.fee_discounts = () => [{ player_id: 'p2', old_amount: 50, new_amount: 40, reason: 'договоренность с родителем', by_name: 'Админ', at: '2026-11-02T10:00:00+04:00' }];
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    expect(await screen.findByText(/Скидка: было 50 ₾, стало 40 ₾ · договоренность с родителем · Админ/)).toBeInTheDocument();
    expect(fake.rpcCalls('fee_discounts')[0]).toEqual({ k: 'event', ref: 'e1' });
  });

  it('скидка и отмена оплаты уходят в базу', async () => {
    setup();
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    await screen.findByText('Долг 30 ₾');
    fireEvent.click(screen.getByLabelText('Скидка: Сидоров Ян'));
    fireEvent.change(screen.getByLabelText('Сумма к оплате'), { target: { value: '40' } });
    fireEvent.click(screen.getByText('Применить'));
    // без причины скидка не уходит в базу
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByRole('button', { name: 'Применить скидку' })).toBeDisabled();
    expect(fake.rpcCalls('event_discount')).toHaveLength(0);
    fireEvent.change(dlg.getByLabelText(/Причина/), { target: { value: 'договоренность с родителем' } });
    fireEvent.click(dlg.getByRole('button', { name: 'Применить скидку' }));
    await waitFor(() => expect(fake.rpcCalls('event_discount')).toHaveLength(1));
    expect(fake.rpcCalls('event_discount')[0]).toMatchObject({ t: 'e1', pid: 'p2', due: 40, why: 'договоренность с родителем' });
    fireEvent.click(screen.getByLabelText('Отменить оплату: Иванов Петр'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    await waitFor(() => expect(fake.rpcCalls('event_cancel_payment')).toHaveLength(1));
  });

  it('тренер блока взносов не видит', async () => {
    setup();
    render(<CoachMatches groups={groups} allTeams />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    await screen.findByText('Сидоров Ян');
    expect(screen.queryByText('Взносы')).toBeNull();
  });
});

describe('Взносы за матч (администратор)', () => {
  it('у товарищеского матча можно назначить взнос играющим и принять оплату', async () => {
    seed();
    let fees: { player_id: string; full_name: string; group_name: string; due: number; paid: number }[] = [];
    fake.rpc.match_fees_list = () => fees;
    fake.rpc.match_payments_list = () => [];
    fake.rpc.match_fee_add = a => { fees = (a.ids as string[]).map(id => ({ player_id: id, full_name: id === 'p1' ? 'Иванов Петр' : 'Гость Игорь', group_name: 'U9', due: Number(a.amt), paid: 0 })); return fees.length; };
    fake.rpc.match_pay_req = () => 1;
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Взносы');
    fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '20' } });
    fireEvent.click(await screen.findByText(/Добавить игроков состава во взнос/));
    await waitFor(() => expect(fake.rpcCalls('match_fee_add')).toHaveLength(1));
    expect(fake.rpcCalls('match_fee_add')[0]).toMatchObject({ m: 'm1', amt: 20 });
    expect([...(fake.rpcCalls('match_fee_add')[0].ids as string[])].sort()).toEqual(['p1', 'p9']); // когда игравшие отмечены, добавляются только они (0233); весь состав добавляется до игры, см. следующий тест
    fireEvent.click(await screen.findByLabelText('Платит: Иванов Петр'));
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByText(/Записать оплату/));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
    expect(fake.rpcCalls('match_pay_req')[0]).toMatchObject({ m: 'm1', amt: null });
  });

  it('взнос назначается и оплата принимается до игры: в матче еще никто не отмечен «Играл»', async () => {
    seed();
    fake.db.match_players = []; // матч сохранен заранее, состав не отмечен
    let fees: { player_id: string; full_name: string; group_name: string; due: number; paid: number }[] = [];
    fake.rpc.match_fees_list = () => fees;
    fake.rpc.match_payments_list = () => [];
    fake.rpc.match_fee_add = a => { fees = (a.ids as string[]).map(id => ({ player_id: id, full_name: id === 'p1' ? 'Иванов Петр' : 'Сидоров Ян', group_name: 'U9', due: Number(a.amt), paid: 0 })); return fees.length; };
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Взносы');
    fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '20' } });
    fireEvent.click(await screen.findByText(/Добавить игроков состава во взнос/));
    await waitFor(() => expect(fake.rpcCalls('match_fee_add')).toHaveLength(1));
    expect([...(fake.rpcCalls('match_fee_add')[0].ids as string[])].sort()).toEqual(['p1', 'p2']);
    expect(screen.queryByText(/Сначала отметьте в составе/)).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Платит: Иванов Петр')).toBeInTheDocument();
  });

  it('игрока добавили в состав после назначения взноса: кнопка берет уже назначенную сумму, поле можно не заполнять', async () => {
    seed();
    fake.rpc.match_fees_list = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 25, paid: 0 }];
    fake.rpc.match_payments_list = () => [];
    fake.rpc.match_fee_add = () => 1;
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Взносы');
    fireEvent.click(await screen.findByText(/Добавить игроков состава во взнос/));
    await waitFor(() => expect(fake.rpcCalls('match_fee_add')).toHaveLength(1));
    expect(fake.rpcCalls('match_fee_add')[0]).toMatchObject({ m: 'm1', amt: 25 });
    expect(fake.rpcCalls('match_fee_add')[0].ids as string[]).not.toContain('p1');
  });

  it('после сохранения матча взнос неигравших снимается: вызывается match_fees_sync_played, показано число; до игры (никто не «Играл») не вызывается', async () => {
    seed();
    fake.rpc.save_match = () => 'm-sync';
    fake.rpc.match_fees_list = () => [];
    fake.rpc.match_payments_list = () => [];
    fake.rpc.match_fees_sync_played = () => 2;
    render(<CoachMatches groups={allGroups} allTeams />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('U11'));
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить матч' }));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    await screen.findByText(/Матч сохранен/);
    expect(fake.rpcCalls('match_fees_sync_played')).toHaveLength(0); // никто не отмечен «Играл»
    fireEvent.click((await screen.findAllByRole('checkbox'))[1]); // [0] это «Технический результат»
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить матч' }));
    await waitFor(() => expect(fake.rpcCalls('match_fees_sync_played')).toHaveLength(1));
    expect(fake.rpcCalls('match_fees_sync_played')[0]).toEqual({ m: 'm-sync' });
    expect(await screen.findByText(/Убрано из взноса неигравших: 2/)).toBeInTheDocument();
  });

  it('админ убирает из взноса матча неоплаченного игрока; у оплатившего и у тренера кнопки нет', async () => {
    seed();
    let fees = [
      { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 25, paid: 0 },
      { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 25, paid: 25 },
    ];
    fake.rpc.match_fees_list = () => fees;
    fake.rpc.match_payments_list = () => [{ id: 'x1', player_id: 'p2', full_name: 'Сидоров Ян', amount: 25, paid_on: '2026-10-10', method: 'Наличные', comment: null, cancelled: false }];
    fake.rpc.match_fee_remove = () => { fees = fees.filter(f => f.player_id !== 'p1'); return null; };
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Взносы');
    expect(screen.queryByRole('button', { name: 'Убрать из взноса: Сидоров Ян' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать из взноса: Иванов Петр' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_remove')).toHaveLength(1));
    expect(fake.rpcCalls('match_fee_remove')[0]).toEqual({ m: 'm1', pid: 'p1' });
  });

  it('тренер принимает взносы за товарищеский матч, без скидки и отмены платежа', async () => {
    seed();
    fake.rpc.match_fees_list = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 20, paid: 0 }];
    fake.rpc.match_payments_list = () => [{ id: 'x1', player_id: 'p1', full_name: 'Иванов Петр', amount: 5, paid_on: '2026-10-10', method: 'Наличные', comment: null, cancelled: false }];
    fake.rpc.match_pay_req = () => 1;
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Взносы');
    expect(screen.queryByLabelText('Скидка: Иванов Петр')).toBeNull();
    expect(screen.queryByLabelText('Отменить оплату: Иванов Петр')).toBeNull();
    fireEvent.click(await screen.findByLabelText('Платит: Иванов Петр'));
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Перевод' } });
    fireEvent.click(screen.getByText(/Записать оплату/));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
  });

  it('у матча чемпионата администратор видит взнос гостя (играл, но не заявлен в этом чемпионате)', async () => {
    seed();
    fake.rpc.match_tournaments = () => [{ match_id: 'm1', tournament_id: 't1', tournament_name: 'Ч1', tournament_kind: 'championship', match_kind: 'game' }];
    fake.rpc.event_roster = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9' }];
    fake.rpc.champ_guest_ids = () => [{ player_id: 'p9' }];
    fake.rpc.match_fees_list = () => [{ player_id: 'p9', full_name: 'Гость Игорь', group_name: 'U11', due: 25, paid: 0 }];
    fake.rpc.match_payments_list = () => [];
    fake.rpc.fee_discounts = () => [];
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Взносы');
    expect(screen.getByText(/Не заявлены в этом чемпионате, разовый взнос за матч: Гость Игорь/)).toBeInTheDocument();
    expect(screen.getByText('Долг 25 ₾')).toBeInTheDocument();
  });

  it('#998: позднее назначение гостевого взноса вызывает один отдельный RPC', async () => {
    seed();
    fake.rpc.match_tournaments = () => [{ match_id: 'm1', tournament_id: 't1', tournament_name: 'Ч1', tournament_kind: 'championship', match_kind: 'game' }];
    fake.rpc.event_roster = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9' }];
    fake.rpc.champ_guest_ids = () => [{ player_id: 'p9' }];
    fake.rpc.match_fees_list = () => [];
    fake.rpc.match_payments_list = () => [];
    fake.rpc.match_guest_fee_status = () => ({ amount: null, can_assign: true });
    fake.rpc.match_guest_fee_assign = () => 1;
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Олимп'));
    expect(await screen.findByText('Гостевой взнос не задан.')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Назначить' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Гостевой взнос за матч, ₾'), { target: { value: '30,50' } });
    fireEvent.click(button);
    await screen.findByText('Новых гостевых взносов: 1.');
    expect(fake.rpcCalls('match_guest_fee_assign')).toEqual([{ m: 'm1', p_guest_fee: 30.5 }]);
    expect(fake.rpcCalls('match_fee_add')).toHaveLength(0);
    expect(fake.rpcCalls('match_set_fee')).toHaveLength(0);
  });

  it('у матча чемпионата тренеру взносов нет: только посещаемость и состав', async () => {
    seed();
    fake.rpc.match_tournaments = () => [{ match_id: 'm1', tournament_id: 't1', tournament_name: 'Ч1', tournament_kind: 'championship', match_kind: 'game' }];
    fake.rpc.event_roster = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9' }];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    await screen.findByText('Иванов Петр');
    expect(screen.queryByText('Взносы')).toBeNull();
  });
});

describe('Команды для матчей и событий', () => {
  it('в «Новом событии» нет индивидуальных, вратарских, weekends, Isani и суффиксов -A/-B', async () => {
    fake.db.matches = [];
    fake.rpc.event_list = () => [];
    const all = ['Isani', 'Ortachala U9', 'U10-A', 'U10-B', 'U7-A', 'U7-B', 'U13-C', 'weekends', 'Индивидуальные / Вратарские'].map((name, i) => ({ id: `g${i}`, name }));
    render(<CoachMatches groups={all} admin />);
    await openNewEvent();
    const opts = within(await screen.findByLabelText('Команда')).getAllByRole('option').map(o => o.textContent);
    expect(opts).toEqual(['U7', 'U10', 'U13', 'Ortachala U9']);
  });
});

describe('Состав сохраненного матча', () => {
  it('после сохранения видны только сыгравшие; остальных можно показать кнопкой', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText('Олимп'));
    expect(await screen.findByRole('checkbox', { name: 'Иванов Петр' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Сидоров Ян' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Показать всех игроков команды/ }));
    expect(await screen.findByRole('checkbox', { name: 'Сидоров Ян' })).toBeInTheDocument();
  });
});

describe('«Матчи» тренера и матчи с подтверждением участия', () => {
  const past = new Date(Date.now() - 3600_000).toISOString();
  const future = new Date(Date.now() + 5 * 86400_000).toISOString();
  const rsvp = (id: string, opponent: string, lifecycle_status: string, starts_at: string) => ({ id, team: 'U9', played_on: '2026-11-07', opponent, goals_for: null, goals_against: null, lifecycle_status, starts_at });

  it('матч с подтверждением (будущий, начавшийся, черновик, отмененный) виден в общем списке; черновик и отмененный с пометкой', async () => {
    fake.db.matches = [
      rsvp('d1', 'Черновик-соперник', 'draft', future),
      rsvp('f1', 'Будущий-соперник', 'published', future),
      rsvp('c1', 'Отмененный-соперник', 'cancelled', past),
      rsvp('s1', 'Начавшийся-соперник', 'published', past),
      { id: 'l1', team: 'U9', played_on: '2026-10-10', opponent: 'Старый-соперник', goals_for: 1, goals_against: 0 },
    ];
    fake.db.players = [];
    fake.db.match_players = [];
    render(<CoachMatches groups={groups} />);
    expect(await screen.findByText(/Начавшийся-соперник/)).toBeInTheDocument();
    expect(screen.getByText(/Будущий-соперник/)).toBeInTheDocument(); // решение владельца 2026-11-13: опубликованный матч виден сразу
    expect(screen.getByText(/Старый-соперник/)).toBeInTheDocument();
    const row = (name: RegExp) => screen.getByText(name).closest('.ks-row, li, div') as HTMLElement;
    expect(screen.getByText(/Черновик-соперник/)).toBeInTheDocument();
    expect(screen.getByText(/Отмененный-соперник/)).toBeInTheDocument();
    expect(screen.getAllByText('Черновик')).toHaveLength(1);
    expect(screen.getAllByText('Отменен')).toHaveLength(1);
    expect(row(/Старый-соперник/)).not.toHaveTextContent('Черновик');
  });

  it('отмененный матч с сохраненным счетом показывает «Отменен», а не счет', async () => {
    fake.db.matches = [{ ...rsvp('c2', 'Отмененный-со-счетом', 'cancelled', past), goals_for: 3, goals_against: 1 }];
    fake.db.players = [];
    fake.db.match_players = [];
    render(<CoachMatches groups={groups} />);
    const name = await screen.findByText(/Отмененный-со-счетом/);
    const row = name.closest('.ks-row, li, div') as HTMLElement;
    expect(within(row).getByText('Отменен')).toBeInTheDocument();
    expect(row).not.toHaveTextContent('3:1');
  });

  it('у начавшегося матча с подтверждением дата и соперник закрыты для правки', async () => {
    fake.db.matches = [rsvp('s1', 'Начавшийся-соперник', 'published', past)];
    fake.db.players = [];
    fake.db.match_players = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Начавшийся-соперник/));
    expect(await screen.findByLabelText('Дата')).toBeDisabled();
    expect(screen.getByPlaceholderText('Название команды')).toBeDisabled();
    expect(screen.getByText(/меняются в разделе «Состав и ответы»/)).toBeInTheDocument();
  });
});

describe('«Матчи»: «+ Матч» в шапке и меню «⋯»', () => {
  const future = new Date(Date.now() + 5 * 86400000).toISOString();
  const rsvp = (id: string, extra: Record<string, unknown> = {}) => ({ id, team: 'U9', played_on: '2099-01-01', opponent: 'Икс', goals_for: null, goals_against: null, lifecycle_status: 'published', starts_at: future, ...extra });

  it('нет больших кнопок в теле; «+ Матч» открывает окно «Добавить матч»', async () => {
    seed();
    render(<CoachMatches groups={groups} admin />);
    const add = await screen.findByRole('button', { name: '+ Матч' });
    expect(screen.queryByRole('button', { name: 'Добавить матч' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Новое событие' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Матчи с подтверждением' })).toBeNull();
    fireEvent.click(add);
    expect(screen.getByLabelText('Добавить матч')).toBeInTheDocument();
  });

  it('«+ Матч»: по умолчанию матч с подтверждением, переключатель «уже сыгран» показывает старое окно', async () => {
    seed();
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    const sw = screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' });
    expect(sw).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Создать матч' })).toBeInTheDocument();
    expect(screen.queryByText('Товарищеский или кубковый матч')).toBeNull();
    fireEvent.click(sw);
    expect(screen.getByText('Товарищеский или кубковый матч')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Создать матч' })).toBeNull();
  });

  it('«Создать матч» открывает форму «Новый матч»; при повторном открытии переключатель выключен', async () => {
    seed();
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать матч' }));
    expect(await screen.findByRole('heading', { name: 'Новый матч' })).toBeInTheDocument();
  });

  it('после создания матча открывается единый экран «Состав и ответы» с сообщением, «Назад» ведет в список (PR 3)', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [];
    fake.rpc.match_rsvp_summary = () => [{ invited: 0, yes: 0, no: 0, unanswered: 0, reminders: 0, last_reminder_at: null }];
    fake.rpc.match_rsvp_roster = () => [];
    fake.rpc.match_rsvp_seed = () => 7;
    fake.rpc.match_rsvp_create_draft = () => {
      fake.db.matches.push({ id: 'new1', team: 'U9', played_on: '2099-01-01', opponent: 'Новый-соперник', goals_for: null, goals_against: null, lifecycle_status: 'draft', starts_at: future, kind: 'friendly', venue: null, address: null, notes: null, tournament_id: null });
      return 'new1';
    };
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать матч' }));
    fireEvent.change(await screen.findByLabelText('Соперник'), { target: { value: 'Новый-соперник' } });
    fireEvent.change(screen.getByLabelText('Дата и время (Тбилиси)'), { target: { value: '2099-01-01T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать черновик' }));
    expect(await screen.findByText('Черновик создан, в состав добавлено игроков: 7')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Состав и ответы' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Результат' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByText(/Новый-соперник/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Матч' })).toBeInTheDocument();
  });

  it('только что созданный матч не создает пустую страницу и открывается даже вне фильтра', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.groups.push({ id: 'g2', name: 'U11', club_id: 'c1' });
    fake.db.matches = Array.from({ length: 150 }, (_, i) => ({
      id: 'old-' + i, team: 'U9', played_on: '2099-02-01', opponent: 'Существующий матч ' + i,
      goals_for: 1, goals_against: 0,
    })).concat([{ id: 'other', team: 'U11', played_on: '2099-03-01', opponent: 'Другая команда', goals_for: 1, goals_against: 0 }]);
    fake.rpc.match_rsvp_summary = () => [{ invited: 0, yes: 0, no: 0, unanswered: 0, reminders: 0, last_reminder_at: null }];
    fake.rpc.match_rsvp_roster = () => [];
    fake.rpc.match_rsvp_seed = () => 0;
    let createdTeam = 'U9';
    fake.rpc.match_rsvp_create_draft = () => {
      const id = 'new-' + createdTeam;
      fake.db.matches.push({ id, team: createdTeam, played_on: '2099-01-01', opponent: 'Создан ' + createdTeam,
        goals_for: null, goals_against: null, lifecycle_status: createdTeam === 'U11' ? 'published' : 'draft', starts_at: createdTeam === 'U11' ? '2026-01-01T09:00:00Z' : future, kind: 'friendly' });
      return id;
    };
    function StackBack() {
      const nav = useNav();
      return <button onClick={() => nav.back()}>Системный возврат</button>;
    }
    render(<NavProvider initial="cmatches"><NavRoot root="cmatches"><StackBack /><CoachMatches groups={allGroups} admin /></NavRoot></NavProvider>);
    fireEvent.change(await screen.findByLabelText('Команда'), { target: { value: 'U9' } });
    async function create(team: string) {
      fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
      fireEvent.click(screen.getByRole('button', { name: 'Создать матч' }));
      fireEvent.change(await screen.findByLabelText('Соперник'), { target: { value: 'Создан ' + team } });
      fireEvent.change(screen.getByLabelText('Дата и время (Тбилиси)'), { target: { value: '2099-01-01T11:00' } });
      fireEvent.click(screen.getByRole('button', { name: 'Создать черновик' }));
      await screen.findByRole('tab', { name: 'Состав и ответы' });
      if (team === 'U11') {
        fireEvent.click(screen.getByRole('tab', { name: 'Результат' }));
        const reloadsBeforeSave = fake.rpcCalls('event_list').length;
        fireEvent.click(await screen.findByRole('button', { name: 'Сохранить матч' }));
        await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
        await waitFor(() => expect(fake.rpcCalls('event_list')).toHaveLength(reloadsBeforeSave + 1));
        await act(async () => {});
        await screen.findByText(/Матч сохран/);
        expect(screen.getByRole('heading', { name: 'U11 · Создан U11' })).toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole('button', { name: 'Системный возврат' }));
    }
    await create('U9');
    expect(await screen.findByText('Создан U9')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
    createdTeam = 'U11';
    await create('U11');
    expect(screen.getByLabelText('Команда')).toHaveValue('U9');
    expect(screen.queryByText('Создан U11')).toBeNull();
  });

  it('#997: «Добавить матч» из события открывает ту же форму с выбранным событием, состав берется из заявки события', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Зимний кубок', starts_on: '2026-12-23', players: 3, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_summary = () => [{ invited: 0, yes: 0, no: 0, unanswered: 0, reminders: 0, last_reminder_at: null }];
    fake.rpc.match_rsvp_roster = () => [];
    fake.rpc.match_rsvp_seed = () => 3;
    fake.rpc.match_rsvp_create_draft = () => 'g1';
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить матч' }));
    expect(await screen.findByLabelText('Чемпионат или фестиваль')).toHaveValue('e1');
    expect(screen.getByLabelText('Тип')).toHaveValue('game');
    fireEvent.change(screen.getByLabelText('Дата и время (Тбилиси)'), { target: { value: '2099-01-01T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать черновик' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_create_draft')).toHaveLength(1));
    expect(fake.rpcCalls('match_rsvp_create_draft')[0]).toMatchObject({ p_kind: 'game', p_tournament: 'e1', p_team: 'U9' });
    expect(fake.rpcCalls('match_rsvp_seed')).toEqual([{ m: 'g1' }]); // состав события, без группы
    expect(fake.rpcCalls('event_add_game')).toHaveLength(0); // старый путь без приглашений не используется
  });

  it('#998: сумма гостя при создании чемпионатного матча передается отдельно от обычного взноса', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'championship', name: 'Чемпионат', starts_on: '2099-01-01', players: 3, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_seed = () => 3;
    fake.rpc.match_rsvp_create_guest_draft = () => 'g1';
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить матч' }));
    const fee = await screen.findByLabelText('Гостевой взнос за матч, ₾');
    expect(fee).toHaveValue('');
    expect(screen.queryByLabelText('Взнос за матч, ₾')).toBeNull();
    fireEvent.change(fee, { target: { value: '30.50' } });
    fireEvent.change(screen.getByLabelText('Дата и время (Тбилиси)'), { target: { value: '2099-01-01T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать черновик' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_create_guest_draft')).toHaveLength(1));
    expect(fake.rpcCalls('match_rsvp_create_guest_draft')[0]).toMatchObject({ p_kind: 'game', p_tournament: 'e1', p_guest_fee: 30.5 });
    expect(fake.rpcCalls('match_rsvp_create_guest_draft')[0]).not.toHaveProperty('p_fee');
    expect(fake.rpcCalls('match_rsvp_create_draft')).toHaveLength(0);
  });

  it('#997: серия матчей создается одним действием, публикуется одним вызовом, родителям одно сообщение', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Зимний кубок', starts_on: '2026-12-23', players: 3, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_create_series = () => ['s1', 's2', 's3'];
    fake.rpc.match_rsvp_publish_series = () => null;
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить матчи (серия)' }));
    fireEvent.change(await screen.findByLabelText('Матч 1: дата и время (Тбилиси)'), { target: { value: '2099-01-03T10:00' } });
    fireEvent.change(screen.getByLabelText('Матч 2: дата и время (Тбилиси)'), { target: { value: '2099-01-01T10:00' } });
    fireEvent.change(screen.getByLabelText('Матч 3: дата и время (Тбилиси)'), { target: { value: '2099-01-02T10:00' } });
    fireEvent.change(screen.getByLabelText('Матч 2: соперник'), { target: { value: 'Олимп' } });
    fireEvent.change(screen.getByLabelText('Место (для всех матчей)'), { target: { value: 'Стадион' } });
    fireEvent.change(screen.getByLabelText('Взнос за каждый матч, ₾'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать матчи' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_create_series')).toHaveLength(1));
    const call = fake.rpcCalls('match_rsvp_create_series')[0] as { p_club: string; p_tournament: string; p_fee: number; p_items: { starts_at: string; opponent: string; venue: string }[] };
    expect(call).toMatchObject({ p_club: 'c1', p_tournament: 'e1', p_fee: 30 });
    expect(call.p_items).toHaveLength(3);
    expect(call.p_items[1]).toMatchObject({ starts_at: '2099-01-01T10:00:00+04:00', opponent: 'Олимп', venue: 'Стадион' });
    expect(await screen.findByRole('heading', { name: 'Проверьте серию' })).toBeInTheDocument();
    expect(fake.rpcCalls('match_rsvp_publish_series')).toHaveLength(0); // пока только черновики
    fireEvent.click(screen.getByRole('button', { name: 'Опубликовать серию (одно сообщение)' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_publish_series')).toEqual([{ p_ids: ['s1', 's2', 's3'] }]));
    expect(await screen.findByText(/Серия опубликована: матчей 3\. Родители получили одно сообщение/)).toBeInTheDocument();
  });

  it('#997: серия: ошибка базы показывается понятно и ничего не публикуется; без даты не отправляется; день можно убрать, но меньше двух нельзя', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Зимний кубок', starts_on: '2026-12-23', players: 0, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_create_series = () => ({ data: null, error: { message: 'event roster is empty' } });
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить матчи (серия)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Создать матчи' }));
    expect(await screen.findByText('Укажите дату и время каждого матча.')).toBeInTheDocument();
    expect(fake.rpcCalls('match_rsvp_create_series')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Убрать матч 3' }));
    expect(screen.queryByLabelText('Матч 3: дата и время (Тбилиси)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Убрать матч/ })).not.toBeInTheDocument(); // осталось два
    fireEvent.change(screen.getByLabelText('Матч 1: дата и время (Тбилиси)'), { target: { value: '2099-01-01T10:00' } });
    fireEvent.change(screen.getByLabelText('Матч 2: дата и время (Тбилиси)'), { target: { value: '2099-01-02T10:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать матчи' }));
    expect(await screen.findByText('В заявке турнира нет игроков: сначала добавьте состав в событии')).toBeInTheDocument();
    expect(fake.rpcCalls('match_rsvp_publish_series')).toHaveLength(0);
  });

  it('#997 P2: двойное нажатие «Создать матчи» и «Опубликовать серию» отправляет по одному запросу', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Зимний кубок', starts_on: '2026-12-23', players: 3, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_create_series = () => ['s1', 's2'];
    fake.rpc.match_rsvp_publish_series = () => null;
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить матчи (серия)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать матч 3' }));
    fireEvent.change(screen.getByLabelText('Матч 1: дата и время (Тбилиси)'), { target: { value: '2099-01-01T10:00' } });
    fireEvent.change(screen.getByLabelText('Матч 2: дата и время (Тбилиси)'), { target: { value: '2099-01-02T10:00' } });
    const create = screen.getByRole('button', { name: 'Создать матчи' });
    act(() => { create.click(); create.click(); }); // два нажатия до перерисовки: кнопка еще не отключена
    await screen.findByRole('heading', { name: 'Проверьте серию' });
    expect(fake.rpcCalls('match_rsvp_create_series')).toHaveLength(1);
    const publish = screen.getByRole('button', { name: 'Опубликовать серию (одно сообщение)' });
    act(() => { publish.click(); publish.click(); });
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_publish_series')).toHaveLength(1));
  });

  it('#997 P1/P2: черновики серии определяются по series_id: независимые черновики того же турнира не попадают в публикацию, каждая серия публикуется одним вызовом', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    const d = (id: string, opp: string, day: string, series: string | null) => ({ id, team: 'U9', played_on: `2099-01-0${day}`, opponent: opp, goals_for: null, goals_against: null, lifecycle_status: 'draft', starts_at: `2099-01-0${day}T06:00:00Z`, series_id: series });
    fake.db.matches = [
      d('a1', 'Олимп', '2', 'S1'), d('a2', 'Динамо', '1', 'S1'), // серия S1
      d('i1', 'Независимый', '3', null), d('i2', 'Еще независимый', '4', null), d('i3', 'И еще', '5', null), d('i4', 'Четвертый', '6', null), d('i5', 'Пятый', '7', null), d('i6', 'Шестой', '8', null), // шесть независимых: блока серии нет
      d('b1', 'Колхеты', '9', 'S2'), // от серии S2 остался один черновик: серии нет
    ];
    fake.rpc.match_tournaments = (a: { p_match_ids: string[] }) => a.p_match_ids.map(id => ({ match_id: id, tournament_id: 'e1', tournament_name: 'Зимний кубок', tournament_kind: 'cup', match_kind: 'game' }));
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Зимний кубок', starts_on: '2026-12-23', players: 3, games: 9, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_publish_series = () => null;
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    const blocks = await screen.findAllByLabelText('Черновики серии');
    expect(blocks).toHaveLength(1); // только S1; независимые и одиночный остаток серии не считаются серией
    expect(blocks[0]).toHaveTextContent('Матчей серии, еще не опубликованных: 2');
    expect(blocks[0]).toHaveTextContent('Публикация матчей по одному даст отдельное сообщение на каждый');
    expect(blocks[0]).toHaveTextContent('Динамо');
    expect(blocks[0]).not.toHaveTextContent('Независимый');
    fireEvent.click(within(blocks[0]).getByRole('button', { name: 'Опубликовать черновики серией' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_publish_series')).toEqual([{ p_ids: ['a2', 'a1'] }])); // только серия S1, по порядку начала
    expect(await screen.findByText(/Серия опубликована: матчей 2\. Родители получили одно сообщение/)).toBeInTheDocument();
  });

  it('публикация черновиков турнира остается доступной, когда в фильтре выбрана другая команда', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    const d = (id: string, day: string, series: string | null) => ({
      id, club_id: 'c1', team: 'U9', played_on: `2099-02-0${day}`, opponent: 'Соперник ' + id,
      goals_for: null, goals_against: null, lifecycle_status: 'draft',
      starts_at: `2099-02-0${day}T06:00:00Z`, series_id: series, tournament_id: 'e1',
    });
    fake.db.matches = [
      d('a1', '2', 'S1'), d('a2', '1', 'S1'),
      { id: 'u7', club_id: 'c1', team: 'U7', played_on: '2099-03-01', opponent: 'Другая команда', goals_for: 1, goals_against: 0, tournament_id: null },
    ];
    fake.rpc.match_tournaments = (a: { p_match_ids: string[] }) => a.p_match_ids.map(id => id.startsWith('a')
      ? { match_id: id, tournament_id: 'e1', tournament_name: 'Зимний кубок', tournament_kind: 'cup', match_kind: 'game' }
      : { match_id: id, tournament_id: null, tournament_name: null, tournament_kind: null, match_kind: 'friendly' });
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Зимний кубок', starts_on: '2099-02-01', players: 2, games: 2, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_publish_series = () => null;
    render(<CoachMatches groups={[{ id: 'g1', name: 'U7' }, { id: 'g2', name: 'U9' }]} admin />);
    expect(await screen.findByText('Другая команда')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U7' } });
    expect(await screen.findByText('Другая команда')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Матч уже сыгран, ввести результат' }));
    fireEvent.click(within(screen.getByLabelText('Добавить матч')).getByText('Зимний кубок'));
    const blocks = await screen.findAllByLabelText('Черновики серии');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toHaveTextContent('Матчей серии, еще не опубликованных: 2');
    fireEvent.click(within(blocks[0]).getByRole('button', { name: 'Опубликовать черновики серией' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_publish_series')).toEqual([{ p_ids: ['a2', 'a1'] }]));
  });

  it('#997 P1: после «Опубликовать позже» текст объясняет, что отдельная публикация даст отдельные сообщения', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [{ id: 'e1', team: 'U9', kind: 'cup', name: 'Зимний кубок', starts_on: '2026-12-23', players: 3, games: 0, status: 'active' }];
    fake.rpc.event_roster = () => [];
    fake.rpc.match_rsvp_create_series = () => ['s1', 's2'];
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText('Состав и игры события'));
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить матчи (серия)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать матч 3' }));
    fireEvent.change(screen.getByLabelText('Матч 1: дата и время (Тбилиси)'), { target: { value: '2099-01-01T10:00' } });
    fireEvent.change(screen.getByLabelText('Матч 2: дата и время (Тбилиси)'), { target: { value: '2099-01-02T10:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать матчи' }));
    expect(await screen.findByText(/публикация матчей по одному даст отдельное сообщение на каждый/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Опубликовать позже' }));
    expect(await screen.findByText(/в блоке «Черновики серии» на экране события/)).toBeInTheDocument();
    expect(screen.queryByText(/на экране каждого матча/)).not.toBeInTheDocument();
  });

  it('тренер с группами U9-A и U9-B создает матч общей команды U9: матч виден в списке и открывается единым экраном', async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    fake.rpc.event_list = () => [];
    fake.rpc.match_rsvp_summary = () => [{ invited: 0, yes: 0, no: 0, unanswered: 0, reminders: 0, last_reminder_at: null }];
    fake.rpc.match_rsvp_roster = () => [];
    fake.rpc.match_rsvp_seed = () => 9; // по одному вызову на группу: U9-A и U9-B
    fake.rpc.match_rsvp_create_draft = () => {
      fake.db.matches.push({ id: 'ng', team: 'U9', played_on: '2099-01-01', opponent: 'Общий-соперник', goals_for: null, goals_against: null, lifecycle_status: 'draft', starts_at: future, kind: 'friendly', venue: null, address: null, notes: null, tournament_id: null });
      return 'ng';
    };
    render(<CoachMatches groups={[{ id: 'ga', name: 'U9-A' }, { id: 'gb', name: 'U9-B' }] as any} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Матч' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать матч' }));
    fireEvent.change(await screen.findByLabelText('Команда'), { target: { value: 'U9' } });
    fireEvent.change(screen.getByLabelText('Соперник'), { target: { value: 'Общий-соперник' } });
    fireEvent.change(screen.getByLabelText('Дата и время (Тбилиси)'), { target: { value: '2099-01-01T11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать черновик' }));
    expect(await screen.findByText('Черновик создан, в состав добавлено игроков: 18')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Состав и ответы' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByText(/Общий-соперник/)).toBeInTheDocument();
  });

  it('меню «⋯»: у администратора только «Новое событие», пункт открывает экран и закрывает меню (PR 3)', async () => {
    seed();
    render(<CoachMatches groups={groups} admin />);
    const more = await screen.findByRole('button', { name: 'Еще' });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: 'Новое событие' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Матчи с подтверждением/ })).toBeNull();
    expect(screen.getAllByRole('menuitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Новое событие' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('button', { name: '+ Матч' })).toBeNull(); // открылась форма события
  });

  it('у тренера меню «⋯» нет совсем: раздела «Матчи с подтверждением» больше нет (PR 3)', async () => {
    seed();
    render(<CoachMatches groups={groups} />);
    await screen.findByRole('button', { name: '+ Матч' });
    expect(screen.queryByRole('button', { name: /^Еще/ })).toBeNull();
    expect(screen.queryByText(/Матчи с подтверждением/)).toBeNull();
  });

  it('предстоящие матчи не дают бейдж на «⋯» и пункта меню: матчи видны в общем списке', async () => {
    seed();
    fake.db.matches.push(rsvp('r1'), rsvp('r2'), rsvp('r3', { starts_at: '2020-01-01T10:00:00Z' }));
    render(<CoachMatches groups={groups} admin />);
    await screen.findAllByText(/Икс/);
    expect(screen.queryByRole('button', { name: /^Еще, \d/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Еще' }));
    expect(screen.queryByRole('menuitem', { name: /Матчи с подтверждением/ })).toBeNull();
  });

  it('Esc, клик вне и повторный клик закрывают меню; фокус возвращается на «⋯»', async () => {
    seed();
    render(<CoachMatches groups={groups} admin />);
    const more = await screen.findByRole('button', { name: 'Еще' });
    more.focus();
    fireEvent.click(more);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(more);
    fireEvent.click(more);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(more);
    fireEvent.click(more);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('клик и касание вне меню закрывают его, фокус остается на нажатом элементе, а не уходит на «⋯»', async () => {
    seed();
    render(<CoachMatches groups={groups} admin />);
    const more = await screen.findByRole('button', { name: 'Еще' });
    const add = screen.getByRole('button', { name: '+ Матч' });
    fireEvent.click(more);
    add.focus(); // клик по другому элементу переносит фокус на него
    fireEvent.mouseDown(add);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(add);
    fireEvent.click(more);
    fireEvent.touchStart(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).not.toBe(more);
  });

});

describe('Состав матча с подтверждением в форме результата', () => {
  const future = new Date(Date.now() + 5 * 86400_000).toISOString();
  const open = async () => {
    fake.db.matches = [{ id: 'r1', club_id: 'c1', team: 'U9', played_on: '2099-01-01', opponent: 'Икс', goals_for: null, goals_against: null, lifecycle_status: 'published', starts_at: future }];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
      { id: 'p3', full_name: 'Петров Лев', group_id: 'g1', status: 'active' },
      { id: 'p9', full_name: 'Гость Игорь', group_id: 'g2', status: 'active' },
    ];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }, { id: 'g2', name: 'U11', club_id: 'c1' }];
    fake.db.match_players = [];
    fake.db.points_rule_versions = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    fireEvent.click(await screen.findByRole('tab', { name: 'Результат' }));
    await screen.findByRole('heading', { name: /Состав/ });
  };

  it('показаны приглашенные (в том числе из другой группы), остальные скрыты за кнопкой, «Играл» не ставится', async () => {
    fake.db.match_invitations = [
      { match_id: 'r1', player_id: 'p1', status: 'invited' },
      { match_id: 'r1', player_id: 'p9', status: 'invited' },
      { match_id: 'r1', player_id: 'p2', status: 'removed' },
    ];
    await open();
    await waitFor(() => expect(screen.getByText('Гость Игорь')).toBeInTheDocument());
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
    expect(screen.queryByText('Петров Лев')).toBeNull();
    expect((screen.getAllByRole('checkbox') as HTMLInputElement[]).every(c => !c.checked)).toBe(true);
    expect(screen.queryByRole('button', { name: /Показать всех игроков команды/ })).toBeNull(); // остальных игроков группы ищут в «Добавить в состав»
  });

  it('исключенный, но с отметкой «Играл» остается в составе; приглашенный без отметки скрыт, когда игравшие отмечены', async () => {
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }, { match_id: 'r1', player_id: 'p2', status: 'removed' }];
    fake.db.match_players = [{ match_id: 'r1', player_id: 'p2', played: true, goals: 0, best: false, performance_rating: null }];
    fake.db.matches = [{ id: 'r1', club_id: 'c1', team: 'U9', played_on: '2099-01-01', opponent: 'Икс', goals_for: null, goals_against: null, lifecycle_status: 'published', starts_at: future }];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
      { id: 'p3', full_name: 'Петров Лев', group_id: 'g1', status: 'active' },
    ];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.points_rule_versions = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    fireEvent.click(await screen.findByRole('tab', { name: 'Результат' }));
    expect(await screen.findByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull(); // приглашен, но не «Играл»: скрыт (docs/MATCH_FEE_PLAYED_ONLY_ACCEPTANCE.md)
    expect(screen.getByRole('button', { name: /Показать всех игроков команды \(1\)/ })).toBeInTheDocument();
    expect(screen.queryByText('Петров Лев')).toBeNull();
  });

  it('после «Сохранить» состав остается приглашенными, в том числе когда никто не отмечен «Играл»', async () => {
    fake.rpc.save_match = (a: { m?: string }) => a.m ?? 'r1';
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }, { match_id: 'r1', player_id: 'p9', status: 'invited' }];
    await open();
    await screen.findByText('Гость Игорь');
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('Иванов Петр')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Показать всех игроков команды/ })).toBeNull();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
  });

  it('после «Сохранить» с одним отмеченным остальные приглашенные скрыты, «Показать всех» возвращает их', async () => {
    // как в базе: сохранение записывает отмеченных в match_players
    fake.rpc.save_match = (a: { m?: string; roster?: { player_id: string; played: boolean }[] }) => {
      fake.db.match_players = (a.roster ?? []).map(r => ({ match_id: 'r1', player_id: r.player_id, played: r.played, goals: 0, best: false, performance_rating: null }));
      return a.m ?? 'r1';
    };
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }, { match_id: 'r1', player_id: 'p9', status: 'invited' }];
    await open();
    await screen.findByText('Гость Игорь');
    fireEvent.click(within(screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement).getByRole('checkbox'));
    fireEvent.click(screen.getByText('Сохранить матч'));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('Иванов Петр')).toBeInTheDocument());
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
    await waitFor(() => expect(screen.queryByText('Гость Игорь')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /Показать всех игроков команды/ }));
    expect(screen.getByText('Гость Игорь')).toBeInTheDocument();
  });

  it('если в составе только приглашенные, кнопок «Убрать из матча» нет, вместо них пояснение; «Править состав» больше нет', async () => {
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }, { match_id: 'r1', player_id: 'p2', status: 'invited' }];
    fake.db.matches = [{ id: 'r1', club_id: 'c1', team: 'U9', played_on: '2099-01-01', opponent: 'Икс', goals_for: null, goals_against: null, lifecycle_status: 'published', starts_at: future }];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Иван', group_id: 'g1', status: 'active' },
    ];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.match_players = [];
    fake.db.points_rule_versions = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    fireEvent.click(await screen.findByRole('tab', { name: 'Результат' }));
    await screen.findByText('Иванов Петр');
    expect(screen.queryByRole('button', { name: 'Править состав' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Убрать из матча/ })).toBeNull();
    expect(screen.getByText(/Приглашенных добавляют и убирают в разделе «Состав и ответы»/)).toBeInTheDocument();
  });

  it('«Убрать из матча» скрыта у приглашенных и есть у добавленных вручную', async () => {
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }];
    fake.db.matches = [{ id: 'r1', club_id: 'c1', team: 'U9', played_on: '2099-01-01', opponent: 'Икс', goals_for: null, goals_against: null, lifecycle_status: 'published', starts_at: future }];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p9', full_name: 'Гость Игорь', group_id: 'g2', status: 'active' },
    ];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }, { id: 'g2', name: 'U11', club_id: 'c1' }];
    fake.db.match_players = [
      { match_id: 'r1', player_id: 'p1', played: true, goals: 0, best: false, performance_rating: null },
      { match_id: 'r1', player_id: 'p9', played: true, goals: 0, best: false, performance_rating: null },
    ];
    fake.db.points_rule_versions = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    fireEvent.click(await screen.findByRole('tab', { name: 'Результат' }));
    expect(await screen.findByRole('button', { name: 'Убрать из матча: Гость Игорь' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Убрать из матча: Иванов Петр' })).toBeNull();
  });

  it('матч без подтверждения: приглашения не читаются, вся группа как раньше', async () => {
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }];
    fake.db.matches = [{ id: 'r1', club_id: 'c1', team: 'U9', played_on: '2026-10-10', opponent: 'Икс', goals_for: null, goals_against: null }];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
    ];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.match_players = [];
    fake.db.points_rule_versions = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    expect(await screen.findByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
  });

  it('приглашения не прочитались: явная ошибка с «Повторить», вся группа не показывается; после повтора состав приглашенных', async () => {
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }];
    fake.errors.match_invitations = 'boom';
    fake.db.matches = [{ id: 'r1', club_id: 'c1', team: 'U9', played_on: '2099-01-01', opponent: 'Икс', goals_for: null, goals_against: null, lifecycle_status: 'published', starts_at: future }];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
    ];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.match_players = [];
    fake.db.points_rule_versions = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    fireEvent.click(await screen.findByRole('tab', { name: 'Результат' }));
    expect(await screen.findByText('Не удалось загрузить состав')).toBeInTheDocument();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
    delete fake.errors.match_invitations;
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
  });
});

describe('Единый экран матча с подтверждением', () => {
  const future = new Date(Date.now() + 5 * 86400_000).toISOString();
  const past = new Date(Date.now() - 3 * 3600_000).toISOString();
  const setup = (over: Record<string, unknown>) => {
    fake.db.matches = [{ id: 'r1', club_id: 'c1', team: 'U9', played_on: '2026-11-28', opponent: 'Икс', goals_for: null, goals_against: null, lifecycle_status: 'published', starts_at: future, ...over }];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' }];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.match_players = [];
    fake.db.match_invitations = [{ match_id: 'r1', player_id: 'p1', status: 'invited' }];
    fake.db.points_rule_versions = [];
    fake.rpc.match_rsvp_summary = () => [];
    fake.rpc.match_rsvp_roster = () => [];
  };
  const sel = (n: string) => screen.getByRole('tab', { name: n }).getAttribute('aria-selected');

  it('до начала открывается «Состав и ответы», переключение в обе стороны', async () => {
    setup({});
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await screen.findByRole('tablist', { name: 'Разделы матча' });
    expect(sel('Состав и ответы')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Результат' }));
    expect(sel('Результат')).toBe('true');
    await screen.findByRole('heading', { name: /Состав/ });
    fireEvent.click(screen.getByRole('tab', { name: 'Состав и ответы' }));
    expect(sel('Состав и ответы')).toBe('true');
  });

  it('в «Результате» у матча с подтверждением сумма взноса не вводится, а показана из матча (docs/MATCH_FEE_SINGLE_PLACE_ACCEPTANCE.md)', async () => {
    setup({ starts_at: past, fee: 30 });
    fake.rpc.match_fees_list = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 30, paid: 0 }];
    fake.rpc.match_payments_list = () => [];
    fake.rpc.fee_discounts = () => [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await screen.findByRole('tablist', { name: 'Разделы матча' });
    expect(await screen.findByText(/Сумма меняется в разделе «Состав и ответы»/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Взнос с игрока, ₾')).toBeNull();
  });

  it('после начала по умолчанию открывается «Результат»', async () => {
    setup({ starts_at: past });
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await screen.findByRole('tablist', { name: 'Разделы матча' });
    expect(sel('Результат')).toBe('true');
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
  });

  it('несохраненные отметки не теряются при переключении разделов', async () => {
    setup({ starts_at: past });
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    const row = (await screen.findByText('Иванов Петр')).closest('li, div') as HTMLElement;
    const box = within(row.parentElement as HTMLElement).getAllByRole('checkbox')[0] as HTMLInputElement;
    const was = box.checked;
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('tab', { name: 'Состав и ответы' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Результат' }));
    const again = within((await screen.findByText('Иванов Петр')).closest('li, div')!.parentElement as HTMLElement).getAllByRole('checkbox')[0] as HTMLInputElement;
    expect(again.checked).toBe(!was);
  });

  it('черновик: в «Результате» пояснение вместо формы', async () => {
    setup({ lifecycle_status: 'draft' });
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    fireEvent.click(await screen.findByRole('tab', { name: 'Результат' }));
    expect(await screen.findByText(/Результат вносится после публикации/)).toBeInTheDocument();
  });

  it('отмененный матч: пояснение вместо формы', async () => {
    setup({ lifecycle_status: 'cancelled' });
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    fireEvent.click(await screen.findByRole('tab', { name: 'Результат' }));
    expect(await screen.findByText(/отмененный матч результата не имеет/)).toBeInTheDocument();
  });

  const rosterRows = [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', status: 'invited', response: null, responded_by_name: null, responded_by_coach: false, responded_at: null, answer_until: null }];
  const openTab = async (name: string) => { fireEvent.click(await screen.findByRole('tab', { name })); };

  it('скрытый раздел недоступен: кнопки «Сохранить матч» нет, пока открыт «Состав и ответы»', async () => {
    setup({});
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await openTab('Результат');
    await screen.findByRole('button', { name: 'Сохранить матч' });
    expect(document.getElementById('hub-panel-roster')).toHaveAttribute('hidden');
    await openTab('Состав и ответы');
    expect(document.getElementById('hub-panel-result')).toHaveAttribute('hidden');
    expect(screen.queryByRole('button', { name: 'Сохранить матч' })).toBeNull();
  });

  it('нативная кнопка Telegram «Сохранить матч» видна только в разделе «Результат»', async () => {
    const app = { initData: 'x', themeParams: {}, MainButton: { setText: vi.fn(), show: vi.fn(), hide: vi.fn(), onClick: vi.fn(), offClick: vi.fn(), enable: vi.fn(), disable: vi.fn(), showProgress: vi.fn(), hideProgress: vi.fn(), setParams: vi.fn() } };
    (window as unknown as { Telegram?: unknown }).Telegram = { WebApp: app };
    try {
      setup({});
      render(<CoachMatches groups={groups} />);
      fireEvent.click(await screen.findByText(/Икс/));
      await openTab('Результат');
      await waitFor(() => expect(app.MainButton.setText).toHaveBeenCalledWith('Сохранить матч'));
      const showsInResult = app.MainButton.show.mock.calls.length;
      app.MainButton.hide.mockClear();
      await openTab('Состав и ответы');
      await waitFor(() => expect(app.MainButton.hide).toHaveBeenCalled());
      expect(app.MainButton.show.mock.calls.length).toBe(showsInResult);
    } finally {
      delete (window as unknown as { Telegram?: unknown }).Telegram;
    }
  });

  it('статус матча из «Состава» доходит до «Результата»: отменили, и форма заменяется пояснением', async () => {
    setup({});
    fake.rpc.match_rsvp_roster = () => rosterRows;
    fake.rpc.match_rsvp_remove = () => { (fake.db.matches[0] as Record<string, unknown>).lifecycle_status = 'cancelled'; return null; };
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await openTab('Результат');
    await screen.findByRole('button', { name: 'Сохранить матч' });
    await openTab('Состав и ответы');
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать из состава: Иванов Петр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_remove')).toHaveLength(1));
    await openTab('Результат');
    expect(await screen.findByText(/отмененный матч результата не имеет/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Сохранить матч' })).toBeNull();
  });

  it('смена данных в «Составе» не затирается при сохранении результата: форма перечитывается, save_match уходит со свежим соперником', async () => {
    setup({});
    fake.rpc.match_rsvp_roster = () => rosterRows;
    fake.rpc.match_rsvp_remove = () => { (fake.db.matches[0] as Record<string, unknown>).opponent = 'Динамо'; return null; };
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await openTab('Результат');
    await screen.findByRole('button', { name: 'Сохранить матч' });
    await openTab('Состав и ответы');
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать из состава: Иванов Петр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_remove')).toHaveLength(1));
    await openTab('Результат');
    await waitFor(() => expect(screen.getByDisplayValue('Динамо')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить матч' }));
    await waitFor(() => expect(fake.rpcCalls('save_match')).toHaveLength(1));
    expect(fake.rpcCalls('save_match')[0]).toMatchObject({ opp: 'Динамо' });
  });

  it('есть несохраненные отметки и «Состав» изменился: сохранение заблокировано до «Обновить форму»', async () => {
    setup({});
    fake.rpc.match_rsvp_roster = () => rosterRows;
    fake.rpc.match_rsvp_remove = () => { (fake.db.matches[0] as Record<string, unknown>).opponent = 'Динамо'; return null; };
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await openTab('Результат');
    await screen.findByRole('button', { name: 'Сохранить матч' });
    const box = screen.getAllByRole('checkbox').find(c => !(c as HTMLInputElement).checked && c.getAttribute('aria-label') !== 'Технический результат (матч не играли)') as HTMLElement;
    fireEvent.click(box);
    await openTab('Состав и ответы');
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать из состава: Иванов Петр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_remove')).toHaveLength(1));
    await openTab('Результат');
    expect(await screen.findByText(/Сохранение отметок заблокировано/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить матч' }));
    expect(await screen.findByText(/Данные матча изменились/)).toBeInTheDocument();
    expect(fake.rpcCalls('save_match')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Обновить форму/ }));
    await waitFor(() => expect(screen.getByDisplayValue('Динамо')).toBeInTheDocument());
    expect(screen.queryByText(/Сохранение отметок заблокировано/)).toBeNull();
  });

  it('черновик виден в общем списке с пометкой, без пункта меню и бейджа', async () => {
    fake.db.matches = [{ id: 'd1', team: 'U9', played_on: '2026-11-30', opponent: 'Черновик-соперник', goals_for: null, goals_against: null, lifecycle_status: 'draft', starts_at: future }];
    fake.db.players = [];
    fake.db.match_players = [];
    render(<CoachMatches groups={groups} admin />);
    await screen.findByText(/Черновик-соперник/);
    expect(screen.getByText('Черновик')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Еще, \d/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Еще/ }));
    expect(screen.queryByRole('menuitem', { name: /Матчи с подтверждением/ })).toBeNull();
  });

  it('стрелки переключают разделы, у вкладок есть связь с панелями', async () => {
    setup({});
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    const t1 = await screen.findByRole('tab', { name: 'Состав и ответы' });
    expect(t1).toHaveAttribute('aria-controls', 'hub-panel-roster');
    expect(screen.getByRole('tab', { name: 'Результат' })).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(t1, { key: 'ArrowRight' });
    await waitFor(() => expect(sel('Результат')).toBe('true'));
  });

  it('после начала в «Составе» нет поиска и «Убрать», есть пояснение и переход в «Результат»; добавление игрока идет в «Результате»', async () => {
    setup({ starts_at: past });
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' }, { id: 'p5', full_name: 'Кузнецов Лев', group_id: 'g1', status: 'active' }];
    fake.rpc.match_rsvp_roster = () => rosterRows;
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await screen.findByRole('button', { name: 'Сохранить матч' });
    await openTab('Состав и ответы');
    expect(await screen.findByText(/Матч начался: приглашения больше не меняются/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Убрать из состава/ })).toBeNull();
    expect(screen.queryByLabelText('Добавить игрока в состав')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Перейти к результату' }));
    await waitFor(() => expect(sel('Результат')).toBe('true'));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Кузн' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить' }));
    expect(await screen.findByText('Кузнецов Лев')).toBeInTheDocument();
    expect(fake.rpcCalls('match_rsvp_invite')).toHaveLength(0);
  });

  it('тренер в едином экране не видит «Отменить матч»; администратор видит', async () => {
    setup({});
    const { unmount } = render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await screen.findByText(/Перенос и отмену матча выполняет администратор/);
    expect(screen.queryByRole('button', { name: 'Отменить матч' })).toBeNull();
    unmount();
    render(<CoachMatches groups={groups} admin />);
    fireEvent.click(await screen.findByText(/Икс/));
    expect(await screen.findByRole('button', { name: 'Отменить матч' })).toBeInTheDocument();
  });

  it('ошибка «матч отменен» при сохранении результата показывается по-русски', async () => {
    setup({});
    fake.rpc.save_match = () => ({ data: null, error: { message: 'match is cancelled' } });
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Икс/));
    await openTab('Результат');
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить матч' }));
    expect(await screen.findByText(/Матч отменен: результат не вносится/)).toBeInTheDocument();
  });

  it('матч без подтверждения: вкладок нет', async () => {
    fake.db.matches = [{ id: 'm1', club_id: 'c1', team: 'U9', played_on: '2026-10-10', opponent: 'Олимп', goals_for: 3, goals_against: 1 }];
    fake.db.players = [];
    fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
    fake.db.match_players = [];
    fake.db.points_rule_versions = [];
    render(<CoachMatches groups={groups} />);
    fireEvent.click(await screen.findByText(/Олимп/));
    await screen.findByRole('heading', { name: /Состав/ });
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});

describe('«Матчи»: игры старых событий (зимние кубки 2026)', () => {
  // свежие матчи занимают весь лимит списка; игры события за январь остаются старше него и не должны пропадать
  const seedOld = (count: number) => {
    const recent = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, club_id: 'c1', team: 'U9', played_on: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`, opponent: `Свежий ${i}`, goals_for: 1, goals_against: 0, tournament_id: null }));
    const old = [
      { id: 'o1', club_id: 'c1', team: 'U9', played_on: '2026-02-15', opponent: 'Vazisubani', goals_for: 1, goals_against: 2, tournament_id: 't-vakho' },
      { id: 'o2', club_id: 'c1', team: 'U9', played_on: '2026-02-08', opponent: 'Gldani', goals_for: 1, goals_against: 6, tournament_id: 't-vakho' },
      { id: 'o3', club_id: 'c1', team: 'U9', played_on: '2026-02-01', opponent: 'Sansona', goals_for: 0, goals_against: 5, tournament_id: 't-vakho' },
    ];
    fake.db.matches = [...recent, ...old];
    fake.rpc.event_list = () => [{ id: 't-vakho', team: 'U9', kind: 'festival', name: 'Vakho cup', starts_on: '2026-02-01', players: 0, games: 3, status: 'finished' }];
    fake.rpc.match_tournaments = (a: { p_match_ids: string[] }) => a.p_match_ids.map(id => id.startsWith('o')
      ? { match_id: id, tournament_id: 't-vakho', tournament_name: 'Vakho cup', tournament_kind: 'festival', match_kind: 'game' }
      : { match_id: id, tournament_id: null, tournament_name: null, tournament_kind: null, match_kind: 'friendly' });
  };

  it('администратор: все три игры события видны, хотя свежих матчей больше лимита 150', async () => {
    seedOld(160);
    render(<CoachMatches groups={groups} admin />);
    expect(await screen.findByText('Vazisubani')).toBeInTheDocument();
    expect(screen.getByText('Gldani')).toBeInTheDocument();
    expect(screen.getByText('Sansona')).toBeInTheDocument();
  });

  it('тренер: игры события своей команды видны сверх лимита 60 и без дублей', async () => {
    seedOld(70);
    render(<CoachMatches groups={groups} />);
    expect(await screen.findByText('Vazisubani')).toBeInTheDocument();
    expect(screen.getByText('Sansona')).toBeInTheDocument();
    expect(screen.getAllByText('Gldani')).toHaveLength(1);
  });

  it('игры события чужой команды тренеру не добавляются', async () => {
    seedOld(70);
    fake.db.matches = fake.db.matches.map(m => (m.tournament_id === 't-vakho' ? { ...m, team: 'U13-B' } : m));
    fake.rpc.event_list = () => [{ id: 't-vakho', team: 'U13-B', kind: 'festival', name: 'Vakho cup', starts_on: '2026-02-01', players: 0, games: 3, status: 'finished' }];
    render(<CoachMatches groups={groups} />);
    await screen.findAllByText(/Свежий/);
    expect(screen.queryByText('Vazisubani')).toBeNull();
  });
});

describe('«Матчи»: архив по страницам (#847)', () => {
  const row = (n: number, team = 'U9') => ({
    id: `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`,
    club_id: 'c1',
    team,
    played_on: '2026-10-10',
    opponent: `Архив ${n}`,
    goals_for: 1,
    goals_against: 0,
    tournament_id: null as string | null,
  });
  const button = () => screen.getByRole('button', { name: 'Показать еще' });
  const archive = (n: number) => screen.queryByText(`Архив ${n}`, { exact: true });

  it.each([
    { role: 'admin', admin: true, allTeams: false, limit: 150 },
    { role: 'all teams', admin: false, allTeams: true, limit: 150 },
    { role: 'coach', admin: false, allTeams: false, limit: 60 },
  ])('$role: находит матч за лимитом, разрывая одну дату без дублей', async ({ admin, allTeams, limit }) => {
    const count = limit + 5;
    fake.db.matches = [
      ...Array.from({ length: count }, (_, i) => row(i + 1)), // не отсортированы в фикстуре
      ...(admin || allTeams ? [] : [row(500, 'U18')]),
      { ...row(0), played_on: '2026-10-09' },
    ];
    render(<CoachMatches groups={[{ id: 'g1', name: 'U9-A' }]} admin={admin} allTeams={allTeams} />);
    await screen.findByText(`Архив ${count}`);
    expect(screen.getAllByText(/^Архив \d+$/)).toHaveLength(limit);
    expect(archive(1)).toBeNull();
    // Удаление уже показанной записи не сдвигает ключ следующей страницы.
    fake.db.matches = fake.db.matches.filter(x => x.opponent !== `Архив ${count}`);
    fireEvent.click(button());
    await screen.findByText('Архив 1', { exact: true });
    expect(archive(0)).toBeInTheDocument();
    expect(screen.getAllByText(/^Архив \d+$/)).toHaveLength(count + 1);
    expect(archive(500)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
  });

  it('дочитывает после ошибки, сохраняет глубину при возврате и не дублирует игры событий', async () => {
    const oldGame = { ...row(1), tournament_id: 't' };
    fake.db.matches = [oldGame, ...Array.from({ length: 61 }, (_, i) => row(i + 2))];
    fake.db.players = [];
    fake.rpc.event_list = () => [{ id: 't', team: 'U9', kind: 'cup', name: 'Старый кубок', starts_on: '2026-10-10', players: 0, games: 1, status: 'finished' }];
    fake.rpc.match_tournaments = ({ p_match_ids }: { p_match_ids: string[] }) => p_match_ids.filter(id => id === oldGame.id)
      .map(id => ({ match_id: id, tournament_id: 't', tournament_name: 'Старый кубок', tournament_kind: 'cup', match_kind: 'game' }));
    render(<CoachMatches groups={groups} />);
    await screen.findByText('Архив 1', { exact: true });
    fake.errorsNext.matches = 'connection refused';
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить матчи');
    expect(archive(62)).toBeInTheDocument();
    expect(archive(2)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    const historic = await screen.findByText('Архив 2', { exact: true });
    expect(screen.getAllByText('Архив 1', { exact: true })).toHaveLength(1);
    fireEvent.click(historic);
    await screen.findByRole('heading', { name: /Состав/ });
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull());
    expect(archive(2)).toBeInTheDocument();
  });

  it('пагинация выбранной команды не показывает кнопку из-за чужих игр или уже подгруженного кубка', async () => {
    const cup = { ...row(1, 'U7'), tournament_id: 't' };
    fake.db.matches = [cup, ...Array.from({ length: 150 }, (_, n) => row(n + 2, 'U7')), ...Array.from({ length: 160 }, (_, n) => row(n + 500, 'U9'))];
    fake.rpc.event_list = () => [{ id: 't', team: 'U7', kind: 'cup', name: 'Зимний кубок', players: 0, games: 1 }];
    render(<CoachMatches groups={[{ id: 'a', name: 'U7' }, { id: 'b', name: 'U9' }]} admin />);
    await screen.findByText('Архив 659');
    expect(button()).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U7' } });
    await screen.findByText('Архив 151');
    expect(screen.getAllByText('Архив 1', { exact: true })).toHaveLength(1);
    expect(archive(659)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
    expect(screen.getByRole('option', { name: 'U9' })).toBeInTheDocument();
  });

  it('дочитывает матчи выбранной команды и игнорирует запоздалую страницу после смены фильтра', async () => {
    fake.db.matches = [...Array.from({ length: 155 }, (_, n) => row(n + 1, 'U7')), row(500, 'U9')];
    render(<CoachMatches groups={[{ id: 'a', name: 'U7' }, { id: 'b', name: 'U9' }]} admin />);
    await screen.findByText('Архив 155');
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U7' } });
    await screen.findByText('Архив 155');
    const pending = fake.hold('matches');
    fireEvent.click(button());
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U9' } });
    await screen.findByText('Архив 500');
    await act(async () => { pending.release(); });
    expect(archive(1)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U7' } });
    await screen.findByText('Архив 155');
    fireEvent.click(button());
    await screen.findByText('Архив 1');
    expect(screen.getAllByText(/^Архив \d+$/)).toHaveLength(155);
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
  });

  it.each([
    { from: 'администратор', initiallyAdmin: true },
    { from: 'назначение на команду', initiallyAdmin: false },
  ])('закрывает карточку после изменения области команд ($from)', async ({ initiallyAdmin }) => {
    const oldGroups = [{ id: 'a', name: 'U7' }];
    const newGroups = [{ id: 'b', name: 'U9' }];
    fake.db.matches = [row(1, 'U7'), row(2, 'U9')];
    const view = render(<CoachMatches groups={oldGroups} admin={initiallyAdmin} />);
    fireEvent.click(await screen.findByText('Архив 1'));
    expect(await screen.findByLabelText('Соперник')).toHaveValue('Архив 1');

    view.rerender(<CoachMatches groups={newGroups} />);
    expect(screen.queryByDisplayValue('Архив 1')).toBeNull();
    expect(await screen.findByText('Архив 2')).toBeInTheDocument();
    expect(screen.queryByLabelText('Соперник')).toBeNull();
    expect(archive(1)).toBeNull();
  });

  it('не смешивает ответ старой страницы с новой группой', async () => {
    fake.db.matches = [...Array.from({ length: 62 }, (_, i) => row(i + 1)), row(100, 'U11')];
    const view = render(<CoachMatches groups={groups} />);
    await screen.findByText('Архив 62');
    const pending = fake.hold('matches');
    fireEvent.click(button());
    expect(screen.getByRole('button', { name: 'Загрузка' })).toBeDisabled();
    view.rerender(<CoachMatches groups={[{ id: 'g2', name: 'U11' }]} />);
    await screen.findByText('Архив 100');
    await act(async () => { pending.release(); });
    expect(archive(1)).toBeNull();
    expect(archive(62)).toBeNull();
  });

  it('медленный или недоступный список команд не блокирует матчи и возврат на все команды', async () => {
    fake.db.matches = [row(1, 'U7'), row(2, 'U9')];
    const pending = fake.hold('matches');
    render(<CoachMatches groups={groups} admin />);
    try {
      expect(await screen.findByText('Архив 1')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U7' } });
      expect(await screen.findByText('Архив 1')).toBeInTheDocument();
      expect(archive(2)).toBeNull();
      await act(async () => { pending.release({ error: { message: 'offline' } }); });
      expect(await screen.findByRole('button', { name: 'Повторить загрузку' })).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Команда'), { target: { value: '' } });
      expect(await screen.findByText('Архив 2')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Повторить загрузку' })).toBeNull());
    } finally { await act(async () => { pending.release(); }); }
  });

  it('не читает весь каталог при переключении команды и в ограниченном тренерском списке', async () => {
    fake.db.matches = [row(1, 'U7'), row(2, 'U9')];
    const from = supabase.from.bind(supabase);
    let catalogs = 0;
    const spy = vi.spyOn(supabase, 'from').mockImplementation((...args: unknown[]) => {
      const q = from(...args);
      const select = q.select.bind(q);
      q.select = (...cols: unknown[]) => {
        if (args[0] === 'matches' && cols[0] === 'team') catalogs++;
        return select(...cols);
      };
      return q;
    });
    try {
      const view = render(<CoachMatches groups={groups} admin />);
      await screen.findByText('Архив 2');
      expect(catalogs).toBe(1);
      fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U7' } });
      await screen.findByText('Архив 1');
      expect(catalogs).toBe(1);
      view.rerender(<CoachMatches groups={groups} />);
      await screen.findByText('Архив 2');
      expect(catalogs).toBe(1);
      expect(screen.queryByLabelText('Команда')).toBeNull();
    } finally { spy.mockRestore(); }
  });

  it('архивная команда с матчами остается доступной в фильтре', async () => {
    fake.db.matches = [
      ...Array.from({ length: 150 }, (_, n) => row(n + 500, 'U7')),
      { ...row(1, 'U9'), played_on: '2026-10-01' },
    ];
    render(<CoachMatches groups={[{ id: 'a', name: 'U7' }, { id: 'b', name: 'U9' }]} admin />);
    await screen.findByText('Архив 649');
    expect(await screen.findByRole('option', { name: 'U9' })).toBeInTheDocument();
    expect(archive(1)).toBeNull();
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U9' } });
    expect(await screen.findByText('Архив 1')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'U7' })).toBeInTheDocument();
  });
});
