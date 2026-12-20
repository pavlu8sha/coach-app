import { describe, expect, it } from 'vitest';
import { attendanceByMonth, ownTrend, ratedMatches, tournamentLine } from './progress';

const row = (d: string, r: number | null, played = true) => ({ played, performance_rating: r, matches: { played_on: d, opponent: 'Х' } });

describe('Прогресс: оценки матчей (П2)', () => {
  it('в список входят только сыгравшие с оценкой 1-5, новые сверху', () => {
    const l = ratedMatches([row('2026-12-01', 3), row('2026-12-05', 5), row('2026-12-03', null), row('2026-12-04', 4, false), row('2026-12-06', 9), row('2026-12-02', 2)]);
    expect(l.map(m => `${m.played_on}:${m.rating}`)).toEqual(['2026-12-05:5', '2026-12-02:2', '2026-12-01:3']);
  });
  it('матч без данных матча пропускается, а не падает', () => {
    expect(ratedMatches([{ played: true, performance_rating: 4, matches: null }])).toEqual([]);
  });
  it('сравнение только с собственным прошлым: последние пять против предыдущих пяти', () => {
    const l = ratedMatches([...[5, 4, 4, 5, 4].map((r, i) => row(`2026-12-${10 - i}`, r)), ...[2, 3, 2, 2, 3].map((r, i) => row(`2026-11-${20 - i}`, r))]);
    const t = ownTrend(l)!;
    expect(t).toMatchObject({ lastLetter: 'A', lastAvg: '4,4', prevLetter: 'C', prevAvg: '2,4', n: 5, prevN: 5 });
  });
  it('мало матчей: прошлого нет, сравнения нет; совсем нет оценок: null', () => {
    expect(ownTrend(ratedMatches([row('2026-12-01', 3)]))).toMatchObject({ lastLetter: 'B', prevLetter: null, prevN: 0 });
    expect(ownTrend([])).toBeNull();
  });
});

describe('Прогресс: турниры и посещаемость (П2)', () => {
  it('рейтинг турнира от двух оцененных матчей, один матч дает оценку матча', () => {
    expect(tournamentLine({ id: 't', name: 'Кубок', rated_matches: 2, avg_rating: '4.50' }).rating).toEqual({ kind: 'rating', letter: 'A+', avg: 4.5 });
    const one = tournamentLine({ id: 't', name: null, rated_matches: 1, avg_rating: 3 });
    expect(one.rating.kind).toBe('single');
    expect(one.singleLetter).toBe('B');
  });
  it('посещаемость: три месяца, текущий первым, только «был», смена года', () => {
    const r = attendanceByMonth([
      { day: '2026-01-05', status: 'present' }, { day: '2026-01-07', status: 'absent' }, { day: '2025-12-20', status: 'present' }, { day: '2025-11-02', status: 'present' }, { day: '2025-10-01', status: 'present' },
    ], '2026-01-15');
    expect(r).toEqual([{ month: '2026-01', present: 1 }, { month: '2025-12', present: 1 }, { month: '2025-11', present: 1 }]);
  });
});
