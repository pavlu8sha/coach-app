import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import CoachMatches, { pointsNote } from './CoachMatches';

// #504, D4: после сохранения матча сообщение говорит только о том, что произошло с баллами
const groups = [{ id: 'g1', name: 'U9' }];
function seed(playedOn = '2026-12-02') {
  fake.db.matches = [{ id: 'm1', club_id: 'c1', team: 'U9', played_on: playedOn, opponent: 'Олимп', goals_for: 3, goals_against: 1 }];
  fake.db.players = [
    { id: 'p1', full_name: 'Иванов Пётр', group_id: 'g1', status: 'active' },
    { id: 'p9', full_name: 'Гость Игорь', group_id: 'g1', status: 'active' },
  ];
  fake.db.match_players = [
    { match_id: 'm1', player_id: 'p1', played: true, goals: 2, best: false, performance_rating: 4 },
    { match_id: 'm1', player_id: 'p9', played: true, goals: 0, best: true, performance_rating: 5 },
  ];
  fake.db.groups = [{ id: 'g1', name: 'U9', club_id: 'c1' }];
  fake.db.points_rule_versions = [
    { club_id: 'c1', effective_from: '2026-12-01', params: { match: { model: 'rating' } } },
    { club_id: 'c1', effective_from: '2026-11-01', params: { match: { played: 1 } } },
  ];
  fake.rpc.save_match = (a: { m?: string }) => a.m ?? 'm-new';
  fake.rpc.save_match_tech = () => 'm1';
}
const openAndSave = async () => {
  render(<CoachMatches groups={groups} />);
  fireEvent.click(await screen.findByText('Олимп'));
  await screen.findByText('Иванов Пётр');
  // версии правил читаются отдельным запросом: ждём, пока форма их узнает (итог баллов игрока появляется только при модели оценки)
  await waitFor(() => expect(document.body.textContent).toMatch(/Баллов за матч: \d|Матч сохранён|Оценка/));
  await new Promise(r => setTimeout(r, 30));
};
const save = () => fireEvent.click(screen.getByText('Сохранить матч'));

describe('сообщение после сохранения матча: баллы', () => {
  it('матч после 01.12 со счётом, игравшими и оценками: баллы начислены автоматически', async () => {
    seed();
    await openAndSave();
    save();
    expect(await screen.findByText(/Матч сохранён\. Баллы за матч начислены автоматически\./)).toBeInTheDocument();
  });

  it('матч до 01.12 (прежняя модель): не утверждает, что баллы начислены', async () => {
    seed('2026-11-20');
    await openAndSave();
    save();
    const m = await screen.findByText(/Матч сохранён\./);
    expect(m).toHaveTextContent('баллы не начисляются');
    expect(m).toHaveTextContent('1 декабря 2026');
    expect(m).not.toHaveTextContent('начислены автоматически');
  });

  it('технический результат: баллы не начисляются', async () => {
    seed();
    await openAndSave();
    fireEvent.click(screen.getByLabelText('Технический результат (матч не играли)'));
    save();
    const m = await screen.findByText(/Матч сохранён\./);
    expect(m).toHaveTextContent('За технический результат баллы не начисляются.');
    expect(m).not.toHaveTextContent('начислены автоматически');
  });

  it('матч без счёта: баллы появятся после ввода счёта', async () => {
    seed();
    await openAndSave();
    fireEvent.change(screen.getByLabelText('Забила наша команда'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Забил соперник'), { target: { value: '' } });
    save();
    const m = await screen.findByText(/Матч сохранён\./);
    expect(m).toHaveTextContent('Баллы появятся после ввода счёта.');
    expect(m).not.toHaveTextContent('начислены автоматически');
  });
});

describe('pointsNote', () => {
  it('правила не загрузились: ничего не утверждает', () => {
    expect(pointsNote(null, true, false, 5)).toBe('');
  });
  it('прежняя модель, технический результат, нет счёта, никто не играл, обычный случай', () => {
    expect(pointsNote(false, true, false, 5)).toMatch(/не начисляются/);
    expect(pointsNote(true, true, true, 5)).toMatch(/технический/);
    expect(pointsNote(true, false, false, 5)).toMatch(/после ввода счёта/);
    expect(pointsNote(true, true, false, 0)).toMatch(/Баллы получают только игравшие/);
    expect(pointsNote(true, true, false, 3)).toBe('Баллы за матч начислены автоматически.');
  });
  it('нигде, кроме обычного случая, не утверждает «начислены»', () => {
    for (const [m, s, t, p] of [[false, true, false, 5], [true, true, true, 5], [true, false, false, 5], [true, true, false, 0], [null, true, false, 5]] as const) {
      expect(pointsNote(m, s, t, p)).not.toMatch(/начислены/);
    }
  });
});
