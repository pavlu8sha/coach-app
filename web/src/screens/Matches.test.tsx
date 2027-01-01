import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Matches, { teamNames } from './Matches';

function seed() {
  fake.user = { id: 'u1' } as any;
  fake.db.player_guardians = [{ user_id: 'u1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Иванов Петр', groups: { name: 'U9' } } }];
  fake.db.match_players = [];
  fake.db.matches = [
    { id: 'm1', team: 'U9', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
    { id: 'm2', team: 'U9', played_on: '2026-10-05', opponent: 'Динамо', goals_for: 0, goals_against: 2 },
    { id: 'm3', team: 'U9', played_on: '2026-10-09', opponent: 'Локомотив', goals_for: 4, goals_against: 0 },
  ];
  fake.rpc.match_tournaments = () => [
    { match_id: 'm1', tournament_name: 'Чемпионат 1', tournament_kind: 'championship', match_kind: 'game' },
    { match_id: 'm2', tournament_name: 'Чемпионат 1', tournament_kind: 'championship', match_kind: 'game' },
    { match_id: 'm3', tournament_name: null, tournament_kind: null, match_kind: 'friendly' },
  ];
  fake.rpc.my_tournaments = () => [];
}

describe('«Матчи» родителя: итоги и турнир', () => {
  it('0270: отмененный турнир ребенка показан с меткой «Отменен» и не считается предстоящим', async () => {
    seed();
    fake.rpc.my_tournaments = () => [
      { id: 't1', team: 'U9', kind: 'cup', name: 'Кубок отмена', starts_on: '2999-12-23', games: 0, status: 'cancelled', cancel_reason: 'Не набрали команды' },
      { id: 't2', team: 'U9', kind: 'cup', name: 'Кубок идет', starts_on: '2999-12-24', games: 0, status: 'active' },
    ];
    render(<Matches />);
    expect(await screen.findByText('Кубок отмена')).toBeInTheDocument();
    expect(screen.getByText('Отменен')).toBeInTheDocument();
    expect(screen.getByText('Турнир отменен: Не набрали команды')).toBeInTheDocument();
    const filter = within(screen.getByRole('group', { name: 'Фильтр матчей' }));
    const all = filter.getByRole('button', { name: 'Все', pressed: true });
    const upcoming = filter.getByRole('button', { name: 'Предстоящие', pressed: false });
    expect(filter.queryByRole('tab')).not.toBeInTheDocument();
    upcoming.focus();
    fireEvent.click(upcoming);
    expect(upcoming).toHaveFocus();
    expect(upcoming).toHaveAttribute('aria-pressed', 'true');
    expect(all).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(screen.queryByText('Кубок отмена')).not.toBeInTheDocument());
    expect(screen.getByText('Кубок идет')).toBeInTheDocument();
  });

  it('показывает командные итоги без личных голов других детей', async () => {
    seed();
    render(<Matches />);
    const card = await screen.findByLabelText('Итоги команды');
    const calls = fake.rpcCalls('match_tournaments');
    expect(calls).toHaveLength(1);
    expect(calls[0].p_match_ids).toEqual(['m3', 'm2', 'm1']);
    expect(within(card).getByText('Сыграно: 3')).toBeInTheDocument();
    const tiles = within(card).getByRole('group', { name: 'Результаты матчей' });
    expect(within(tiles).getByText('побед').parentElement).toHaveTextContent('2');
    expect(within(tiles).getByText('ничьих').parentElement).toHaveTextContent('0');
    expect(within(tiles).getByText('поражений').parentElement).toHaveTextContent('1');
    expect(within(card).getByText('Мячи: 7:3')).toBeInTheDocument();
    expect(within(card).getByText(/Лучший матч: Локомотив/)).toBeInTheDocument();
    expect(within(card).getAllByRole('listitem').map(e => e.getAttribute('aria-label'))).toEqual(['Победа', 'Поражение', 'Победа']);
  });

  it('прошедший матч без счета виден родителю и не входит в итоги', async () => {
    seed();
    (fake.db.matches as any[]).push({ id: 'm9', team: 'U9', played_on: '2026-08-16', opponent: null, goals_for: null, goals_against: null });
    (fake.rpc as any).match_tournaments = () => [{ match_id: 'm9', tournament_name: null, tournament_kind: null, match_kind: 'friendly' }];
    render(<Matches />);
    expect(await screen.findByText('Товарищеская игра')).toBeInTheDocument();
    expect(screen.getByText('Без счета')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Итоги команды')).getByText('Сыграно: 3')).toBeInTheDocument();
  });

  it('фильтр по турниру сужает список и итоги', async () => {
    seed();
    render(<Matches />);
    fireEvent.change(await screen.findByLabelText('Турнир'), { target: { value: 'Чемпионат 1' } });
    await waitFor(() => expect(screen.queryByText('Локомотив', { selector: 'span, div, b, strong' })).not.toBeInTheDocument());
    const card = screen.getByLabelText('Итоги команды');
    expect(within(card).getByText('Сыграно: 2')).toBeInTheDocument();
    expect(within(card).getByText('Мячи: 3:3')).toBeInTheDocument();
  });

  it('показывает турнир без матчей и не дублирует турнир с играми', async () => {
    seed();
    fake.rpc.my_tournaments = () => [
      { id: 't1', team: 'U12', kind: 'cup', name: 'Newton cup 2014-2015', starts_on: '2026-06-14', games: 0 },
      { id: 't2', team: 'U9', kind: 'championship', name: 'Чемпионат 1', starts_on: '2026-06-01', games: 3 },
    ];
    render(<Matches />);
    expect(await screen.findByText('Newton cup 2014-2015')).toBeInTheDocument();
    expect(screen.getByText('14.06.2026')).toBeInTheDocument();
    expect(screen.getByText('U12')).toBeInTheDocument();
    expect(screen.getByText('Матчей пока нет')).toBeInTheDocument();
    expect(screen.queryByText('01.06.2026')).not.toBeInTheDocument();
  });

  it('без данных о турнирах фильтра нет', async () => {
    seed();
    fake.rpc.match_tournaments = () => ({ error: { message: 'x' } });
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    expect(screen.queryByLabelText('Турнир')).not.toBeInTheDocument();
  });
});

describe('«Матчи» родителя: команда без суффикса группы', () => {
  function seedGroup(group: string) {
    fake.user = { id: 'u1' } as any;
    fake.db.player_guardians = [{ user_id: 'u1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Иванов Петр', groups: { name: group } } }];
    fake.db.match_players = [];
    fake.db.matches = [
      { id: 'm1', team: 'U10', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
      { id: 'm2', team: 'U13-A', played_on: '2026-10-05', opponent: 'Динамо', goals_for: 0, goals_against: 2 },
      { id: 'm3', team: 'U9', played_on: '2026-10-09', opponent: 'Локомотив', goals_for: 4, goals_against: 0 },
    ];
    fake.rpc.match_tournaments = () => [];
  }

  it('ребенок из U10-A видит матч команды U10, но не U13-A и не U9', async () => {
    seedGroup('U10-A');
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    expect(screen.getAllByText('Олимп', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Динамо', { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByText('Локомотив', { exact: false })).not.toBeInTheDocument();
  });

  it('ребенок из Ortachala U9 не видит матч команды U9 (суффикса нет, не склеивается с U9-A/U9-B)', async () => {
    seedGroup('Ortachala U9');
    render(<Matches />);
    await waitFor(() => expect(screen.queryByLabelText('Итоги команды')).not.toBeInTheDocument());
    expect(screen.queryByText('Локомотив', { exact: false })).not.toBeInTheDocument();
  });

  it('teamNames: название группы и название без суффикса -A/-B/-C только в конце', () => {
    expect(teamNames(['U10-A', 'U10-B'])).toEqual(['U10-A', 'U10', 'U10-B']);
    expect(teamNames(['U13-C'])).toEqual(['U13-C', 'U13']);
    expect(teamNames(['Ortachala U9', 'U11', 'weekends'])).toEqual(['Ortachala U9', 'U11', 'weekends']);
    expect(teamNames(['U9-AB', 'A-B-x'])).toEqual(['U9-AB', 'A-B-x']);
  });
});

// #733: привязанный ребенок без группы отличается от «нет привязанных детей»
describe('«Матчи» родителя: ребенок без группы (#733)', () => {
  const kid = (id: string, name: string, group: string | null) => ({ user_id: 'u1', consent_revoked_at: null, players: { id, full_name: name, groups: group ? { name: group } : null } });
  const noLink = /подтвердит связь/;
  function seedKids(rows: ReturnType<typeof kid>[]) {
    fake.reset();
    fake.user = { id: 'u1' } as any;
    fake.db.player_guardians = rows;
    fake.db.match_players = [];
    fake.db.matches = [{ id: 'm1', team: 'U10', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 }];
    fake.rpc.match_tournaments = () => [];
    fake.rpc.my_tournaments = () => [];
  }

  it('нет привязанных детей: прежнее пустое состояние', async () => {
    seedKids([]);
    render(<Matches />);
    expect(await screen.findByText('Пока пусто')).toBeInTheDocument();
    expect(screen.getByText(noLink)).toBeInTheDocument();
    expect(screen.queryByText('Группа еще не назначена')).toBeNull();
  });

  it('один ребенок без группы: «Группа еще не назначена», без слов о неподтвержденной связи, без командных матчей', async () => {
    seedKids([kid('p1', 'Тимофей Иванов', null)]);
    fake.rpc.match_rsvp_my_matches = () => [];
    render(<Matches />);
    expect(await screen.findByText('Группа еще не назначена')).toBeInTheDocument();
    expect(screen.getByText(/Тимофей Иванов/)).toBeInTheDocument();
    expect(screen.queryByText(noLink)).toBeNull();
    expect(screen.queryByText('Пока пусто')).toBeNull();
    // личные приглашения проверены (#1285), командные матчи и турниры без группы не запрашиваются
    expect(fake.rpcCalls('match_rsvp_my_matches')).toHaveLength(1);
    expect(fake.rpcCalls('match_tournaments')).toHaveLength(0);
    expect(fake.rpcCalls('my_tournaments')).toHaveLength(0);
    expect(screen.queryByText('Олимп', { exact: false })).toBeNull();
  });

  // #1285: личное приглашение ребенка без группы видно и на него можно ответить
  const future = new Date(Date.now() + 5 * 86400000).toISOString();
  const invite = (o: Record<string, unknown> = {}) => ({
    match_id: 'r1', lifecycle_status: 'published', kind: 'friendly', team: 'U10', opponent: 'Динамо', starts_at: future, venue: 'Стадион', address: null, notes: null,
    rescheduled: false, player_id: 'p1', player_name: 'Тимофей Иванов', response: null, responded_by_name: null, responded_at: null, answer_until: future, can_answer: true, ...o,
  });

  it('#1285: ребенок без группы с личным приглашением: приглашение видно, ответ отправляется, заметка только про командные матчи', async () => {
    seedKids([kid('p1', 'Тимофей Иванов', null)]);
    fake.rpc.match_rsvp_my_matches = () => [invite()];
    render(<Matches />);
    fireEvent.click(await screen.findByRole('button', { name: 'Тимофей Иванов: Будет' }));
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_answer')).toEqual([{ m: 'r1', p_player: 'p1', p_response: 'yes' }]));
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent('Тимофей Иванов');
    expect(note).toHaveTextContent('Матчи команды появятся после назначения группы');
    expect(screen.queryByRole('heading', { name: 'Группа еще не назначена' })).toBeNull();
    expect(screen.queryByText('Олимп', { exact: false })).toBeNull();
    expect(screen.queryByLabelText('Итоги команды')).toBeNull();
  });

  it('#1285: отозванное приглашение (функция его не отдает): прежнее «Группа еще не назначена»', async () => {
    seedKids([kid('p1', 'Тимофей Иванов', null)]);
    fake.rpc.match_rsvp_my_matches = () => [];
    render(<Matches />);
    expect(await screen.findByText('Группа еще не назначена')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Будет/ })).toBeNull();
  });

  it('#1285: сбой загрузки приглашений у ребенка без группы не выдается за «приглашений нет»', async () => {
    seedKids([kid('p1', 'Тимофей Иванов', null)]);
    fake.rpc.match_rsvp_my_matches = () => ({ error: { message: 'boom' } });
    render(<Matches />);
    expect(await screen.findByText('Не удалось загрузить подтверждения участия')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(screen.queryByText('Матчей пока нет')).toBeNull();
  });

  it('#1285: смешанная семья: приглашение ребенка без группы видно вместе с матчами группы брата', async () => {
    seedKids([kid('p2', 'Мария Иванова', 'U10-A'), kid('p1', 'Тимофей Иванов', null)]);
    fake.rpc.match_rsvp_my_matches = () => [invite()];
    render(<Matches />);
    expect(await screen.findByRole('button', { name: 'Тимофей Иванов: Будет' })).toBeInTheDocument();
    expect(screen.getByLabelText('Итоги команды')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Тимофей Иванов');
  });

  it('несколько детей, один без группы: матчи группы показаны, ребенок без группы назван в заметке', async () => {
    seedKids([kid('p1', 'Тимофей Иванов', 'U10-A'), kid('p2', 'Мария Иванова', null)]);
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    expect(screen.getAllByText('Олимп', { exact: false }).length).toBeGreaterThan(0);
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent('Группа еще не назначена');
    expect(note).toHaveTextContent('Мария Иванова');
    expect(note).not.toHaveTextContent('Тимофей Иванов');
    expect(screen.queryByText(noLink)).toBeNull();
  });

  it('все дети с группами: матчи как раньше, заметки нет', async () => {
    seedKids([kid('p1', 'Тимофей Иванов', 'U10-A')]);
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    expect(screen.queryByText('Группа еще не назначена', { exact: false })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('«Матчи» родителя: светофор, участие и оценка своего ребенка (PARENT_MATCHES_VISUAL_ACCEPTANCE)', () => {
  const rowOf = (t: string) => screen.getByText(t, { selector: '.ks-row-title' }).closest('.ks-mres') as HTMLElement;

  it('В2, О1: строки результатов со светофором и В/Н/П', async () => {
    seed();
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    fireEvent.click(screen.getByText('10.2026'));
    expect(rowOf('Олимп')).toHaveClass('w');
    expect(rowOf('Динамо')).toHaveClass('l');
    expect(within(rowOf('Динамо')).getByText('Поражение')).toHaveClass('danger');
  });

  it('В2, О2-О5: «играл» с голами, оценкой и звездой; «не играл» только по записи (#940)', async () => {
    seed();
    fake.db.match_players = [
      { match_id: 'm1', player_id: 'p1', played: true, goals: 1, best: true, performance_rating: 5 },
      { match_id: 'm2', player_id: 'p1', played: false, goals: 0, best: false, performance_rating: null },
    ];
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    fireEvent.click(screen.getByText('10.2026'));
    expect(rowOf('Олимп')).toHaveTextContent('Играл · голы: 1');
    expect(rowOf('Олимп')).toHaveTextContent('★ Лучший');
    expect(within(rowOf('Олимп')).getByRole('img', { name: 'Оценка A+' })).toBeInTheDocument();
    expect(rowOf('Олимп')).toHaveTextContent('+6 б.');
    expect(rowOf('Динамо')).toHaveTextContent('Не играл');
    expect(rowOf('Локомотив')).not.toHaveTextContent(/Играл|Не играл/); // #940: ребенка нет в заявке на m3, матч команды остается без пометки
  });

  it('В3: матч команды без записи ребенка остается в результатах без пометки', async () => {
    seed();
    (fake.db.matches as any[]).push({ id: 'm0', team: 'U9', played_on: '2026-09-01', opponent: 'Давний', goals_for: 1, goals_against: 0 });
    fake.db.match_players = [{ match_id: 'm2', player_id: 'p1', played: true, goals: 0, best: false, performance_rating: null }];
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    fireEvent.click(screen.getByText('09.2026'));
    expect(rowOf('Давний')).not.toHaveTextContent(/Играл|Не играл/);
    expect(rowOf('Давний')).toHaveClass('w');
  });

  it('П1: строка участия другого ребенка не попадает на экран', async () => {
    seed();
    fake.db.match_players = [{ match_id: 'm1', player_id: 'pX', played: true, goals: 9, best: true, performance_rating: 5 }];
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    fireEvent.click(screen.getByText('10.2026'));
    expect(rowOf('Олимп')).not.toHaveTextContent(/Играл|голы|Лучший/);
    expect(screen.queryByRole('img', { name: /Оценка/ })).toBeNull();
  });
});

describe('«Матчи» родителя: «Ближайшие» только по приглашению (parent-calendar-match-invited-only, 11-14)', () => {
  it('будущий матч команды без приглашения и без состава не показывается, результаты команды остаются', async () => {
    seed();
    fake.db.player_guardians = [{ user_id: 'u1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Иванов Петр', groups: { name: 'U13-C' } } }];
    fake.db.matches = [
      { id: 'r1', team: 'U13', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
      { id: 'f1', team: 'U13', played_on: '2999-12-19', opponent: 'FC Tbilisi 2025', goals_for: null, goals_against: null },
    ];
    fake.rpc.match_tournaments = () => [];
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    expect(screen.queryByText('FC Tbilisi 2025')).toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: 'Фильтр матчей' })).getByRole('button', { name: 'Предстоящие', pressed: false }));
    expect(await screen.findByText('Нет ближайших матчей')).toBeInTheDocument();
    expect(screen.getByText('Когда ребенка пригласят на матч, он появится здесь.')).toBeInTheDocument();
    expect(screen.queryByText('FC Tbilisi 2025')).toBeNull();
  });

  // #1284: одна проверка с календарем (0353): действующее приглашение или отметка «играл»
  it('#1284: будущий матч, где ребенок отмечен как игравший, остается в «Ближайших»', async () => {
    seed();
    fake.db.matches = [{ id: 'f2', team: 'U9', played_on: '2999-12-20', opponent: 'Старый вид', goals_for: null, goals_against: null }];
    fake.db.match_players = [{ match_id: 'f2', player_id: 'p1', played: true, goals: 0 }];
    fake.rpc.match_tournaments = () => [];
    render(<Matches />);
    expect(await screen.findByText('Старый вид')).toBeInTheDocument();
    expect(screen.getByText('Предстоит')).toBeInTheDocument();
  });

  it('#1284: строка состава с played = false без приглашения не выводит матч в «Ближайшие»', async () => {
    seed();
    fake.db.matches = [
      { id: 'r1', team: 'U9', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
      { id: 'f3', team: 'U9', played_on: '2999-12-21', opponent: 'Только состав', goals_for: null, goals_against: null },
    ];
    fake.db.match_players = [{ match_id: 'f3', player_id: 'p1', played: false, goals: 0 }];
    fake.rpc.match_tournaments = () => [];
    fake.rpc.match_rsvp_my_matches = () => [];
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    expect(screen.queryByText('Только состав')).toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: 'Фильтр матчей' })).getByRole('button', { name: 'Предстоящие', pressed: false }));
    expect(await screen.findByText('Нет ближайших матчей')).toBeInTheDocument();
    expect(screen.queryByText('Только состав')).toBeNull();
  });

  const soon = new Date(Date.now() + 5 * 86400000).toISOString();
  const invitation = {
    match_id: 'f4', lifecycle_status: 'published', kind: 'friendly', team: 'U9', opponent: 'По приглашению', starts_at: soon, venue: 'Стадион', address: null, notes: null,
    rescheduled: false, player_id: 'p1', player_name: 'Иванов Петр', response: null, responded_by_name: null, responded_at: null, answer_until: soon, can_answer: true,
  };

  it('#1284: при действующем приглашении матч виден в «Предстоящих» один раз, при снятом приглашении и played = false скрыт', async () => {
    seed();
    fake.db.matches = [{ id: 'f4', team: 'U9', played_on: soon.slice(0, 10), opponent: 'По приглашению', goals_for: null, goals_against: null }];
    fake.db.match_players = [{ match_id: 'f4', player_id: 'p1', played: false, goals: 0 }];
    fake.rpc.match_tournaments = () => [];
    fake.rpc.match_rsvp_my_matches = () => [invitation];
    const first = render(<Matches />);
    expect(await screen.findByRole('button', { name: 'Иванов Петр: Будет' })).toBeInTheDocument();
    expect(screen.getAllByText('По приглашению', { exact: false })).toHaveLength(1);
    first.unmount();

    // приглашение сняли: функция его больше не отдает, строка состава осталась с played = false
    fake.rpc.match_rsvp_my_matches = () => [];
    render(<Matches />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'Фильтр матчей' })).getByRole('button', { name: 'Предстоящие', pressed: false }));
    expect(await screen.findByText('Нет ближайших матчей')).toBeInTheDocument();
    expect(screen.queryByText('По приглашению', { exact: false })).toBeNull();
  });
});

// #1347: день клуба (Asia/Tbilisi) и ребенок без группы с подтвержденным участием
describe('«Матчи» родителя: день клуба и ребенок без группы (#1347)', () => {
  afterEach(() => { vi.useRealTimers(); });
  const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };
  const ungroupedKid = () => {
    fake.reset();
    fake.user = { id: 'u1' } as any;
    fake.db.player_guardians = [{ user_id: 'u1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Тимофей Иванов', groups: null } }];
    fake.db.match_players = [];
    fake.db.matches = [];
    fake.rpc.match_rsvp_my_matches = () => [];
    fake.rpc.match_tournaments = () => [];
    fake.rpc.my_tournaments = () => [];
  };
  const pressUpcoming = () => fireEvent.click(within(screen.getByRole('group', { name: 'Фильтр матчей' })).getByRole('button', { name: 'Предстоящие', pressed: false }));

  it('условия 1-2: матч 21.12 без времени в 21:00 UTC (в Тбилиси уже 22.12) не в «Ближайших», а в «Результатах»', async () => {
    at('2026-12-21T21:00:00Z');
    seed();
    fake.db.matches = [{ id: 'd1', team: 'U9', played_on: '2026-12-21', opponent: 'Граница суток', goals_for: null, goals_against: null }];
    fake.db.match_players = [{ match_id: 'd1', player_id: 'p1', played: true, goals: 0 }];
    render(<Matches />);
    expect(await screen.findByText('Без счета')).toBeInTheDocument();
    expect(screen.queryByText('Предстоит')).toBeNull();
    pressUpcoming();
    expect(await screen.findByText('Нет ближайших матчей')).toBeInTheDocument();
    expect(screen.queryByText('Граница суток')).toBeNull();
  });

  it('условие 3: в Тбилиси еще 21.12 (19:59 UTC): матч 21.12 остается в «Ближайших»', async () => {
    at('2026-12-21T19:59:00Z');
    seed();
    fake.db.matches = [{ id: 'd1', team: 'U9', played_on: '2026-12-21', opponent: 'Граница суток', goals_for: null, goals_against: null }];
    fake.db.match_players = [{ match_id: 'd1', player_id: 'p1', played: true, goals: 0 }];
    render(<Matches />);
    expect(await screen.findByText('Граница суток')).toBeInTheDocument();
    expect(screen.getByText('Предстоит')).toBeInTheDocument();
  });

  it('условие 1: турнир без матчей с датой 21.12 в 21:00 UTC уже не предстоящий', async () => {
    at('2026-12-21T21:00:00Z');
    seed();
    fake.rpc.my_tournaments = () => [{ id: 't1', team: 'U9', kind: 'cup', name: 'Кубок границы', starts_on: '2026-12-21', games: 0, status: 'active' }];
    render(<Matches />);
    expect(await screen.findByText('Кубок границы')).toBeInTheDocument();
    pressUpcoming();
    await waitFor(() => expect(screen.queryByText('Кубок границы')).toBeNull());
  });

  it('условие 4: ребенок без группы с played = true видит будущий матч в «Ближайших» и прошедший в «Результатах»', async () => {
    ungroupedKid();
    fake.db.matches = [
      { id: 'g1', team: 'U10', played_on: '2999-12-20', opponent: 'Будущий соперник', goals_for: null, goals_against: null },
      { id: 'g2', team: 'U10', played_on: '2026-10-01', opponent: 'Прошлый соперник', goals_for: 2, goals_against: 1 },
      { id: 'g3', team: 'U10', played_on: '2026-10-05', opponent: 'Чужой матч команды', goals_for: 0, goals_against: 0 },
    ];
    fake.db.match_players = [
      { match_id: 'g1', player_id: 'p1', played: true, goals: 0 },
      { match_id: 'g2', player_id: 'p1', played: true, goals: 1 },
    ];
    render(<Matches />);
    expect(await screen.findByText('Будущий соперник')).toBeInTheDocument();
    expect(screen.getByText('Предстоит')).toBeInTheDocument();
    expect(screen.getAllByText('Прошлый соперник', { exact: false }).length).toBeGreaterThan(0);
    // условие 5: без группы нет командных матчей без участия, турниров и итогов команды; заметка остается
    expect(screen.queryByText('Чужой матч команды', { exact: false })).toBeNull();
    expect(screen.queryByLabelText('Итоги команды')).toBeNull();
    expect(screen.queryByText('Группа еще не назначена')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Матчи команды появятся после назначения группы');
    expect(fake.rpcCalls('match_tournaments')).toHaveLength(0);
    expect(fake.rpcCalls('my_tournaments')).toHaveLength(0);
    pressUpcoming();
    expect(await screen.findByText('Будущий соперник')).toBeInTheDocument();
  });

  it('условия 6-7: ребенок без группы только с played = false без приглашения: прежний экран «Группа еще не назначена»', async () => {
    ungroupedKid();
    fake.db.matches = [{ id: 'g1', team: 'U10', played_on: '2999-12-20', opponent: 'Не участвует', goals_for: null, goals_against: null }];
    fake.db.match_players = [{ match_id: 'g1', player_id: 'p1', played: false, goals: 0 }];
    render(<Matches />);
    expect(await screen.findByText('Группа еще не назначена')).toBeInTheDocument();
    expect(screen.queryByText('Не участвует')).toBeNull();
  });

  it('условие 8: ошибка загрузки матчей ребенка без группы показывается как ошибка с повтором', async () => {
    ungroupedKid();
    fake.db.match_players = [{ match_id: 'g1', player_id: 'p1', played: true, goals: 0 }];
    fake.errors.matches = 'boom';
    render(<Matches />);
    expect(await screen.findByText('Не удалось загрузить матчи')).toBeInTheDocument();
    expect(screen.queryByText('Группа еще не назначена')).toBeNull();
  });
});

it('loads RSVP without waiting for the participation history', async () => {
  seed();
  const pending = fake.hold('match_players');
  render(<Matches />);
  try {
    await waitFor(() => expect(fake.rpcCalls('match_rsvp_my_matches')).toHaveLength(1));
  } finally {
    pending.release();
  }
  await waitFor(() => expect(fake.rpcCalls('my_tournaments')).toHaveLength(1));
});
