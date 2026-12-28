import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ChildMatches from './ChildMatches';
import { setLangForTests } from '../i18n';

const player = { id: 'p1', group: 'U10' } as any;

describe('экран ребенка «Матчи»: светофор, участие, оценка (PARENT_MATCHES_VISUAL_ACCEPTANCE, Р1)', () => {
  it.each([
    ['ru', 'Фильтр матчей', 'Предстоящие', 'Результаты'],
    ['en', 'Match filter', 'Upcoming', 'Results'],
  ] as const)('доступные имена фильтра: %s', async (lang, name, upcoming, results) => {
    setLangForTests(lang);
    try {
      render(<ChildMatches player={player} />);
      const filter = within(await screen.findByRole('group', { name }));
      expect(filter.getByRole('button', { name: upcoming, pressed: true })).toBeInTheDocument();
      expect(filter.getByRole('button', { name: results, pressed: false })).toBeInTheDocument();
    } finally {
      setLangForTests('ru');
    }
  });

  it('результаты со светофором, «Не играл», оценкой и звездой', async () => {
    fake.db.matches = [
      { id: 'm1', team: 'U10', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
      { id: 'm2', team: 'U10', played_on: '2026-10-05', opponent: 'Динамо', goals_for: 0, goals_against: 2 },
      { id: 'm3', team: 'U10', played_on: '2026-10-09', opponent: 'Локо', goals_for: 2, goals_against: 2 },
    ];
    fake.db.match_players = [
      { match_id: 'm1', player_id: 'p1', played: true, goals: 1, best: true, performance_rating: 4 },
      { match_id: 'm2', player_id: 'p1', played: false, goals: 0, best: false, performance_rating: null },
      { match_id: 'm3', player_id: 'pX', played: true, goals: 7, best: true, performance_rating: 5 },
    ];
    render(<ChildMatches player={player} />);
    const filter = await screen.findByRole('group', { name: 'Фильтр матчей' });
    const tabs = within(filter);
    const upcoming = tabs.getByRole('button', { name: 'Предстоящие', pressed: true });
    const results = tabs.getByRole('button', { name: 'Результаты', pressed: false });
    expect(tabs.queryByRole('tab')).not.toBeInTheDocument();
    results.focus();
    fireEvent.click(results);
    expect(results).toHaveFocus();
    expect(results).toHaveAttribute('aria-pressed', 'true');
    expect(upcoming).toHaveAttribute('aria-pressed', 'false');
    const row = async (t: string) => (await screen.findByText(t, { selector: '.ks-row-title' })).closest('.ks-mres') as HTMLElement;
    const o = await row('Олимп');
    expect(o).toHaveClass('w');
    expect(o).toHaveTextContent('Играл · голы: 1');
    expect(o).toHaveTextContent('★ Лучший');
    expect(within(o).getByRole('img', { name: 'Оценка A' })).toBeInTheDocument();
    expect(o).toHaveTextContent('+5 б.');
    expect(await row('Динамо')).toHaveClass('l');
    expect(await row('Динамо')).toHaveTextContent('Не играл');
    expect(await row('Локо')).toHaveClass('d');
    expect(await row('Локо')).not.toHaveTextContent(/Играл|Не играл/); // #940: своей записи нет, запись другого ребенка не считается
    expect(within(await row('Локо')).queryByRole('img', { name: /Оценка/ })).toBeNull();
  });
});

describe('экран ребенка «Матчи»: «Предстоящие» только по приглашению (parent-calendar-match-invited-only, 12-13)', () => {
  it('матч команды без приглашения не показывается, приглашение из child_calendar показывается', async () => {
    fake.db.matches = [
      { id: 'f1', team: 'U10', played_on: '2999-12-19', opponent: 'Чужой матч команды', goals_for: null, goals_against: null },
      { id: 'r1', team: 'U10', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
    ];
    fake.db.match_players = [];
    fake.rpc.child_calendar = () => [
      { event_id: 'match:i1', event_date: '2999-12-21', event_time: '10:50:00', event_type: 'match', title: 'Приглашен сюда', location: null, event_status: 'invited', attendance_status: null },
      { event_id: 'session:s1', event_date: '2999-12-21', event_time: '18:00:00', event_type: 'training', title: 'Тренировка', location: null, event_status: 'upcoming', attendance_status: null },
    ];
    render(<ChildMatches player={player} />);
    expect(await screen.findByText('Приглашен сюда')).toBeInTheDocument();
    expect(screen.queryByText('Чужой матч команды')).toBeNull();
    expect(screen.queryByText('Тренировка')).toBeNull();
    expect(fake.rpcCalls('child_calendar').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Результаты'));
    expect(await screen.findByText('Олимп')).toBeInTheDocument();
  });

  it('ошибка загрузки приглашений показывается ошибкой, а не пустым списком', async () => {
    fake.db.matches = [];
    fake.db.match_players = [];
    fake.rpc.child_calendar = () => ({ data: null, error: { message: 'boom' } });
    render(<ChildMatches player={player} />);
    expect(await screen.findByText('Не удалось загрузить матчи')).toBeInTheDocument();
    expect(screen.queryByText('Нет ближайших матчей')).toBeNull();
  });
});
