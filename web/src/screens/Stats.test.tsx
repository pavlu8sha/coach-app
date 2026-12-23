import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { addDays, today } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import Stats from './Stats';
import { resetDetachedNav } from '../nav';
import { EN } from '../i18n/en';

vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 10, 15, 12, 0, 0));

describe('«Статистика»', () => {
  it('после ухода берет персональный знаменатель, а не число занятий группы', async () => {
    fake.rpc.attendance_stats = () => [
      { group_id: 'g1', group_name: 'U9', player_id: 'p1', full_name: 'Аня', attended: 1, total: 2, sessions: 4 },
      { group_id: 'g1', group_name: 'U9', player_id: 'p2', full_name: 'Боря', attended: 3, total: 4, sessions: 4 },
    ];
    render(<Stats />);
    expect(await screen.findByText('1 из 2 · 50%')).toBeInTheDocument();
    expect(screen.getByText(/Занятий: 4 · игроков: 2 · посещаемость 66.7%/)).toBeInTheDocument();
  });

  it('посещаемость: группы, игроки по возрастанию, красным ниже порога; период — текущий месяц', async () => {
    fake.rpc.attendance_stats = () => [
      { group_id: 'g1', group_name: 'U9', player_id: 'p1', full_name: 'Аня', attended: 2, total: 4 },
      { group_id: 'g1', group_name: 'U9', player_id: 'p2', full_name: 'Боря', attended: 1, total: 4 },
      { group_id: 'g2', group_name: 'U11', player_id: 'p3', full_name: 'Вика', attended: 4, total: 4 },
    ];
    render(<Stats />);
    expect(await screen.findByText(/Занятий: 4 · игроков: 2 · посещаемость 37.5%/)).toBeInTheDocument();
    expect(screen.getByText('1 из 4 · 25%')).toBeInTheDocument();
    expect(screen.getByText('4 из 4 · 100%')).toBeInTheDocument();
    const names = screen.getAllByText(/^(Аня|Боря)$/).map(e => e.textContent);
    expect(names).toEqual(['Боря', 'Аня']); // меньше посещений — выше
    const args = fake.rpcCalls('attendance_stats')[0];
    expect(args.p_from <= args.p_to).toBe(true);
    expect(args.p_from.endsWith('-01')).toBe(true);
  });

  it('посещаемость по датам состава (0287): переведенный игрок считается только за свои занятия, занятия группы из sessions', async () => {
    fake.rpc.attendance_stats = () => [
      { group_id: 'g1', group_name: 'Ortachala U12', player_id: 'p1', full_name: 'Аня', attended: 6, total: 8, sessions: 8 },
      { group_id: 'g1', group_name: 'Ortachala U12', player_id: 'p2', full_name: 'Вова', attended: 1, total: 2, sessions: 8 },
    ];
    render(<Stats />);
    // раньше: 7 из 16 (43.8%); теперь 7 из 10
    expect(await screen.findByText(/Занятий: 8 · игроков: 2 · посещаемость 70%/)).toBeInTheDocument();
    expect(screen.getByText('1 из 2 · 50%')).toBeInTheDocument();
    const tiles = screen.getByLabelText('Сводка посещаемости');
    expect(tiles).toHaveTextContent('8');
    expect(tiles).toHaveTextContent('7 из 10');
    expect(tiles).toHaveTextContent('70%');
  });

  it('пустой период и слишком большой период — понятные сообщения', async () => {
    fake.rpc.attendance_stats = () => [];
    const { unmount } = render(<Stats />);
    expect(await screen.findByText('Нет проведенных занятий')).toBeInTheDocument();
    unmount();
    fake.rpc.attendance_stats = () => ({ error: { message: 'period too large' } });
    render(<Stats />);
    expect(await screen.findByText(/не больше 13 месяцев/)).toBeInTheDocument();
  });

  it('матчи: команда с результатами и игроки по голам', async () => {
    fake.rpc.attendance_stats = () => [];
    fake.rpc.match_stats = () => [
      { kind: 'team', team: 'U9', name: null, games: 3, wins: 2, draws: 1, losses: 0, goals_for: 7, goals_against: 2, played: null, goals: null },
      { kind: 'player', team: 'U9', name: 'Аня', games: null, wins: null, draws: null, losses: null, goals_for: null, goals_against: null, played: 3, goals: 1 },
      { kind: 'player', team: 'U9', name: 'Боря', games: null, wins: null, draws: null, losses: null, goals_for: null, goals_against: null, played: 2, goals: 4 },
    ];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    const sm = await screen.findByLabelText('Сводка матчей');
    expect(sm).toHaveTextContent('3игр');
    expect(sm).toHaveTextContent('7:2голы');
    expect(sm).toHaveTextContent('+5разница голов');
    expect(sm).toHaveTextContent('2Впобед');
    // команда одна: ее цифры уже в сводке, плитки не дублируются
    expect(screen.queryByText('Забито')).toBeNull();
    expect(screen.queryByText('Победы')).toBeNull();
    expect(screen.getAllByText(/^(Аня|Боря)$/).map(e => e.textContent)).toEqual(['Боря', 'Аня']);
    expect(screen.getByLabelText('Лучшие бомбардиры')).toHaveTextContent(/1\. Боря.*4 гол.*2\. Аня.*1 гол/);
    expect(fake.rpcCalls('match_stats')).toHaveLength(1);
  });

  it('матчи: серия побед и лучший матч считаются по матчам команды', async () => {
    fake.rpc.attendance_stats = () => [];
    fake.rpc.match_stats = () => [{ kind: 'team', team: 'U9', name: null, games: 3, wins: 2, draws: 0, losses: 1, goals_for: 12, goals_against: 5, played: null, goals: null }];
    fake.db.matches = [
      { team: 'U9', played_on: addDays(today(), -4), opponent: 'А', goals_for: 0, goals_against: 3 },
      { team: 'U9', played_on: addDays(today(), -3), opponent: 'Гладани', goals_for: 8, goals_against: 1 },
      { team: 'U9', played_on: addDays(today(), -2), opponent: 'Б', goals_for: 4, goals_against: 1 },
      { team: 'U11', played_on: addDays(today(), -1), opponent: 'В', goals_for: 0, goals_against: 5 },
    ];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Сезон' }));
    expect(await screen.findByText('Серия побед')).toBeInTheDocument();
    expect(screen.getByText('Серия побед').parentElement).toHaveTextContent('2');
    const d = addDays(today(), -3);
    expect(screen.getByText(`Лучший матч: 8:1 с Гладани, ${d.slice(8, 10)}.${d.slice(5, 7)}`)).toBeInTheDocument();
  });

  it('бомбардиры: не больше пяти, игроки без голов не попадают', async () => {
    fake.rpc.attendance_stats = () => [];
    const pl = (name: string, goals: number) => ({ kind: 'player', team: 'U9', name, games: null, wins: null, draws: null, losses: null, goals_for: null, goals_against: null, played: 3, goals });
    fake.rpc.match_stats = () => [
      { kind: 'team', team: 'U9', name: null, games: 3, wins: 3, draws: 0, losses: 0, goals_for: 9, goals_against: 0, played: null, goals: null },
      ...['А1', 'Б2', 'В3', 'Г4', 'Д5', 'Е6'].map((n, i) => pl(n, 6 - i)), pl('Ноль', 0),
    ];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    const box = await screen.findByLabelText('Лучшие бомбардиры');
    expect(box).toHaveTextContent('5. Д5');
    expect(box).not.toHaveTextContent('Е6');
    expect(box).not.toHaveTextContent('Ноль');
  });

  it('посещаемость: сводка по клубу, группы раскрываются с полосой, период «Прошлая неделя»', async () => {
    fake.rpc.attendance_stats = () => [
      { group_id: 'g1', group_name: 'U9', player_id: 'p1', full_name: 'Аня', attended: 2, total: 4 },
      { group_id: 'g1', group_name: 'U9', player_id: 'p2', full_name: 'Боря', attended: 1, total: 4 },
      { group_id: 'g2', group_name: 'U11', player_id: 'p3', full_name: 'Вика', attended: 4, total: 4 },
    ];
    render(<Stats />);
    const sum = await screen.findByLabelText('Сводка посещаемости');
    expect(sum).toHaveTextContent('8групповых тренировок');
    expect(sum).toHaveTextContent('7 из 12отметок «был»');
    expect(sum).toHaveTextContent('58.3%посещаемость');
    const g = screen.getByText('U9').closest('details') as HTMLDetailsElement;
    expect(g).toHaveTextContent('37.5%');
    expect(g.querySelector('.ks-bar i')).toHaveStyle({ width: '37.5%' });
    expect(g.open).toBe(false);
    fireEvent.click(within(g).getByText('U9'));
    expect(g.open).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Прошлая неделя' }));
    await waitFor(() => expect(fake.rpcCalls('attendance_stats').length).toBeGreaterThan(1));
    const a = fake.rpcCalls('attendance_stats').at(-1);
    const mon = new Date(a.p_from + 'T12:00:00');
    expect(mon.getDay()).toBe(1);
    expect(a.p_to).toBe(addDays(a.p_from, 6));
    expect(a.p_to < addDays(today(), 0)).toBe(true);
    expect(addDays(a.p_to, 1) > addDays(today(), -7)).toBe(true);
  });

  it('С1/С2: «Последние матчи» только по командам из match_stats, чужие команды не показываются', async () => {
    fake.rpc.attendance_stats = () => [];
    fake.rpc.match_stats = () => [
      { kind: 'team', team: 'U10', name: null, games: 1, wins: 0, draws: 1, losses: 0, goals_for: 2, goals_against: 2, played: null, goals: null },
      { kind: 'team', team: 'U11', name: null, games: 1, wins: 0, draws: 0, losses: 1, goals_for: 3, goals_against: 4, played: null, goals: null },
    ];
    fake.db.matches = [
      { team: 'U10', played_on: addDays(today(), -4), opponent: 'All Star', goals_for: 2, goals_against: 2 },
      { team: 'U11', played_on: addDays(today(), -3), opponent: 'Morkinali', goals_for: 3, goals_against: 4 },
      { team: 'U9', played_on: addDays(today(), -2), opponent: 'Dinamo', goals_for: 2, goals_against: 6 },
      { team: 'U13-A', played_on: addDays(today(), -1), opponent: 'Liakhvi', goals_for: 0, goals_against: 3 },
      { team: 'U7-A', played_on: addDays(today(), -1), opponent: 'Sansona-2018', goals_for: 5, goals_against: 2 },
    ];
    render(<Stats own />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    await screen.findByLabelText('Сводка матчей');
    const last = screen.getByText('Последние матчи').closest('details') as HTMLElement;
    const items = within(last).getAllByRole('listitem').map(e => e.textContent);
    expect(items).toHaveLength(2);
    expect(items.join('|')).toMatch(/U11 — Morkinali/);
    expect(items.join('|')).toMatch(/U10 — All Star/);
    expect(items.join('|')).not.toMatch(/U9|U13-A|U7-A/);
  });

  it('матчи: сводка по командам, значки В/Н/П, «Последние матчи», фильтр по команде; бомбардиры на месте', async () => {
    fake.rpc.attendance_stats = () => [];
    const pl = { kind: 'player', team: 'U9', name: 'Боря', games: null, wins: null, draws: null, losses: null, goals_for: null, goals_against: null, played: 2, goals: 4 };
    fake.rpc.match_stats = () => [
      { kind: 'team', team: 'U9', name: null, games: 3, wins: 2, draws: 1, losses: 0, goals_for: 7, goals_against: 2, played: null, goals: null },
      pl,
      { kind: 'team', team: 'U11', name: null, games: 2, wins: 0, draws: 0, losses: 2, goals_for: 1, goals_against: 6, played: null, goals: null },
    ];
    fake.db.matches = [
      { team: 'U9', played_on: addDays(today(), -3), opponent: 'Динамо', goals_for: 4, goals_against: 1 },
      { team: 'U9', played_on: addDays(today(), -2), opponent: 'Мерани', goals_for: 3, goals_against: 3 },
      { team: 'U11', played_on: addDays(today(), -1), opponent: 'Басиани', goals_for: 1, goals_against: 5 },
      { team: 'U11', played_on: addDays(today(), -1), opponent: 'Без счета', goals_for: null, goals_against: null },
    ];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    const sum = await screen.findByLabelText('Сводка матчей');
    expect(sum).toHaveTextContent('5игр');
    expect(sum).toHaveTextContent('8:8голы');
    expect(sum).toHaveTextContent('0разница голов');
    expect(sum).toHaveTextContent('2Впобед');
    expect(sum).toHaveTextContent('1Нничьих');
    expect(sum).toHaveTextContent('2Ппоражений');
    const last = screen.getByText('Последние матчи').closest('details') as HTMLElement;
    const items = within(last).getAllByRole('listitem').map(e => e.textContent);
    expect(items).toHaveLength(3); // матч без счета не показывается
    expect(items[0]).toMatch(/U11 — Басиани1:5П$/);
    expect(items[2]).toMatch(/U9 — Динамо4:1В$/);
    expect(items[1]).toMatch(/3:3Н$/);
    expect(screen.getAllByText('Забито')).toHaveLength(2); // несколько команд: у каждой свои плитки
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U9' } });
    expect(screen.queryByText('Забито')).toBeNull(); // выбрана одна команда: плитки не дублируют сводку
    expect(screen.getByLabelText('Сводка матчей')).toHaveTextContent('3игр');
    expect(screen.getByLabelText('Сводка матчей')).toHaveTextContent('7:2голы');
    expect(within(screen.getByText('Последние матчи').closest('details') as HTMLElement).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: 'U11' })).toBeNull();
    expect(screen.getByLabelText('Лучшие бомбардиры')).toHaveTextContent('Боря');
  });

  it('посещаемость: светофор по порогам 50 и 80 (границы), у групп и у игроков', async () => {
    const mk = (g: string, att: number) => ({ group_id: g, group_name: g, player_id: g + 'p', full_name: 'Игрок ' + g, attended: att, total: 100 });
    fake.rpc.attendance_stats = () => [mk('G49', 49), mk('G50', 50), mk('G79', 79), mk('G80', 80)];
    const { container } = render(<Stats />);
    await screen.findByLabelText('Сводка посещаемости');
    const bars = [...container.querySelectorAll('details')].map(d => [d.querySelector('b')?.textContent, (d.querySelector('.ks-bar i') as HTMLElement).style.background]);
    expect(bars).toEqual([['G49', 'var(--ks-danger)'], ['G50', 'var(--ks-warning-fill)'], ['G79', 'var(--ks-warning-fill)'], ['G80', 'var(--ks-success)']]);
    const pill = (g: string) => (screen.getByText('Игрок ' + g).parentElement as HTMLElement).querySelector('.ks-pill')?.className;
    expect(pill('G49')).toContain('danger');
    expect(pill('G50')).toContain('warning');
    expect(pill('G79')).toContain('warning');
    expect(pill('G80')).toContain('success');
  });

  it('посещаемость: свои пороги из настроек клуба; неверные пороги отключают подсветку', async () => {
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [{ club_id: 'c1', key: 'stats.lowPct', scope: '', value: '60' }, { club_id: 'c1', key: 'stats.highPct', scope: '', value: '90' }];
    fake.rpc.attendance_stats = () => [{ group_id: 'g', group_name: 'G', player_id: 'p', full_name: 'Аня', attended: 85, total: 100 }];
    const { container, unmount } = render(<Stats />);
    await screen.findByLabelText('Сводка посещаемости');
    await waitFor(() => expect((container.querySelector('.ks-bar i') as HTMLElement).style.background).toBe('var(--ks-warning-fill)')); // 85 при 60/90: желтый (при 50/80 было бы зеленым)
    unmount();
    fake.db.club_settings = [{ club_id: 'c1', key: 'stats.lowPct', scope: '', value: '70' }, { club_id: 'c1', key: 'stats.highPct', scope: '', value: '60' }];
    const r2 = render(<Stats />);
    expect(await screen.findByText(/Порог хорошей посещаемости недопустим/)).toBeInTheDocument();
    await waitFor(() => expect((r2.container.querySelector('.ks-bar i') as HTMLElement).style.background).toBe('var(--ks-primary)'));
  });

  it('период «Эта неделя»: с понедельника по сегодня', async () => {
    fake.rpc.attendance_stats = () => [{ group_id: 'g1', group_name: 'U9', player_id: 'p1', full_name: 'Аня', attended: 1, total: 1 }];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('button', { name: 'Эта неделя' }));
    await waitFor(() => expect(fake.rpcCalls('attendance_stats').length).toBeGreaterThan(1));
    const a = fake.rpcCalls('attendance_stats').at(-1);
    expect(new Date(a.p_from + 'T12:00:00').getDay()).toBe(1);
    expect(a.p_to).toBe(today());
    expect(a.p_from <= a.p_to).toBe(true);
    expect(a.p_to < addDays(a.p_from, 7)).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Матчи' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Эта неделя' }));
    await waitFor(() => expect(fake.rpcCalls('match_stats').length).toBeGreaterThan(0));
    const m = fake.rpcCalls('match_stats').at(-1);
    expect(m.p_from).toBe(a.p_from);
    expect(m.p_to).toBe(today());
  });

  it('посещаемость: период «Сезон» с 1 сентября по сегодня', async () => {
    fake.rpc.attendance_stats = () => [{ group_id: 'g1', group_name: 'U9', player_id: 'p1', full_name: 'Аня', attended: 1, total: 1 }];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('button', { name: 'Сезон' }));
    await waitFor(() => expect(fake.rpcCalls('attendance_stats').length).toBeGreaterThan(1));
    const a = fake.rpcCalls('attendance_stats').at(-1);
    expect(a.p_from).toBe(seasonStart(today()));
    expect(a.p_to).toBe(today());
  });

  it('матчи: одна команда без матчей со счетом и без плиток не рисует пустую карточку', async () => {
    fake.rpc.attendance_stats = () => [];
    fake.rpc.match_stats = () => [{ kind: 'team', team: 'U9', name: null, games: 0, wins: 0, draws: 0, losses: 0, goals_for: 0, goals_against: 0, played: null, goals: null }];
    fake.db.matches = [];
    const { container } = render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    expect(await screen.findByLabelText('Сводка матчей')).toHaveTextContent('0игр');
    expect(screen.getByRole('heading', { name: 'U9' })).toBeInTheDocument();
    expect(container.querySelector('.ks-card:empty')).toBeNull();
    expect(container.querySelectorAll('.ks-tiles')).toHaveLength(1); // только сводка
    const h = screen.getByRole('heading', { name: 'U9' });
    expect(h.nextElementSibling).toBeNull(); // за заголовком команды нет пустой карточки
  });

  it('матчи: при выбранном виде матчей список последних матчей не показывается', async () => {
    fake.rpc.attendance_stats = () => [];
    fake.rpc.match_stats = () => [{ kind: 'team', team: 'U9', name: null, games: 1, wins: 1, draws: 0, losses: 0, goals_for: 2, goals_against: 0, played: null, goals: null }];
    fake.db.matches = [{ team: 'U9', played_on: addDays(today(), -1), opponent: 'X', goals_for: 2, goals_against: 0 }];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    expect(await screen.findByText('Последние матчи')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Вид матчей'), { target: { value: 'cup' } });
    expect(await screen.findByLabelText('Сводка матчей')).toHaveTextContent('1игр');
    await waitFor(() => expect(screen.queryByText('Последние матчи')).toBeNull());
  });

  it('тренер: если по его группам данных нет — понятное сообщение; администратору прежний текст', async () => {
    fake.rpc.attendance_stats = () => [];
    fake.rpc.match_stats = () => [];
    const { unmount } = render(<Stats own />);
    expect(await screen.findByText('Нет проведенных занятий в ваших группах')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Матчи' }));
    expect(await screen.findByText('Нет матчей ваших команд')).toBeInTheDocument();
    unmount();
    resetDetachedNav(); // второй экран — как новый вход: состояние вкладок прежнего не наследует
    render(<Stats />);
    expect(await screen.findByText('Нет проведенных занятий')).toBeInTheDocument();
  });

  it('#893 процент побед: пример Павла 3 из 5 = 60%, у нескольких команд победы и матчи складываются, 0 матчей — «—»', async () => {
    fake.rpc.attendance_stats = () => [];
    // две победы, ничья, поражение и техпобеда: match_stats (0369) отдает 5 матчей и 3 победы
    fake.rpc.match_stats = () => [
      { kind: 'team', team: 'U9', name: null, games: 5, wins: 3, draws: 1, losses: 1, goals_for: 9, goals_against: 4, played: null, goals: null },
      { kind: 'team', team: 'U11', name: null, games: 1, wins: 0, draws: 0, losses: 1, goals_for: 0, goals_against: 2, played: null, goals: null },
    ];
    fake.db.matches = [];
    const { unmount } = render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    const sum = await screen.findByLabelText('Сводка матчей');
    expect(sum).toHaveTextContent('50%процент побед'); // 3 из 6, а не среднее 60% и 0% (30%)
    const u9 = screen.getByRole('heading', { name: 'U9' }).nextElementSibling as HTMLElement;
    expect(u9).toHaveTextContent('Процент побед60%');
    const u11 = screen.getByRole('heading', { name: 'U11' }).nextElementSibling as HTMLElement;
    expect(u11).toHaveTextContent('Процент побед0%'); // 0 побед из 1 матча
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U9' } });
    expect(screen.getByLabelText('Сводка матчей')).toHaveTextContent('60%процент побед');
    unmount();
    resetDetachedNav();
    fake.rpc.match_stats = () => [{ kind: 'team', team: 'U9', name: null, games: 0, wins: 0, draws: 0, losses: 0, goals_for: 0, goals_against: 0, played: null, goals: null }];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    expect(await screen.findByLabelText('Сводка матчей')).toHaveTextContent('—процент побед');
  });

  it('#893 отмененный матч со счетом не попадает в «Последние матчи», как и в сводку', async () => {
    fake.rpc.attendance_stats = () => [];
    fake.rpc.match_stats = () => [{ kind: 'team', team: 'U9', name: null, games: 1, wins: 1, draws: 0, losses: 0, goals_for: 2, goals_against: 0, played: null, goals: null }];
    fake.db.matches = [
      { team: 'U9', played_on: addDays(today(), -2), opponent: 'Динамо', goals_for: 2, goals_against: 0, lifecycle_status: 'legacy' },
      { team: 'U9', played_on: addDays(today(), -1), opponent: 'Отменен', goals_for: 5, goals_against: 0, lifecycle_status: 'cancelled' },
    ];
    render(<Stats />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Матчи' }));
    await screen.findByLabelText('Сводка матчей');
    const items = within(screen.getByText('Последние матчи').closest('details') as HTMLElement).getAllByRole('listitem').map(e => e.textContent);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatch(/Динамо/);
  });

  it('#893 в английском интерфейсе подпись процента побед на английском', () => {
    expect(EN['процент побед']).toBe('win rate');
    expect(EN['Процент побед']).toBe('Win rate');
  });
});
