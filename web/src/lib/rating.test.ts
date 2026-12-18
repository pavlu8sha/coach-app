import { describe, expect, it } from 'vitest';
import { RATING_LETTERS, ratingFromLetter, ratingLetter } from './rating';

describe('оценка D…A+ (Г1, Г2)', () => {
  it('1-5 соответствуют D, C, B, A, A+', () => {
    expect([1, 2, 3, 4, 5].map(ratingLetter)).toEqual(['D', 'C', 'B', 'A', 'A+']);
    expect([...RATING_LETTERS]).toEqual(['D', 'C', 'B', 'A', 'A+']);
  });
  it('пусто и вне 1-5 дают null, а не ошибку', () => {
    for (const v of [null, undefined, 0, 6, -1, 2.5, NaN]) expect(ratingLetter(v as number | null | undefined)).toBeNull();
  });
  it('обратное соответствие', () => {
    expect(['D', 'C', 'B', 'A', 'A+'].map(ratingFromLetter)).toEqual([1, 2, 3, 4, 5]);
    expect(ratingFromLetter('E')).toBeNull();
    expect(ratingFromLetter(null)).toBeNull();
  });
});

import { formatAvg, tournamentRating } from './rating';
describe('рейтинг за турнир (Т2, Т3)', () => {
  it('буква по округлению среднего, половина вверх', () => {
    const l = (a: number) => (tournamentRating(a, 3) as { letter: string }).letter;
    expect([1, 1.49, 1.5, 2.49, 2.5, 3.49, 3.5, 4.49, 4.5, 5].map(l)).toEqual(['D', 'D', 'C', 'C', 'B', 'B', 'A', 'A', 'A+', 'A+']);
  });
  it('меньше двух оцененных матчей рейтинга нет', () => {
    expect(tournamentRating(4, 1)).toEqual({ kind: 'single' });
    expect(tournamentRating(null, 0)).toEqual({ kind: 'none' });
    expect(tournamentRating(undefined, undefined)).toEqual({ kind: 'none' });
  });
  it('среднее приходит из базы строкой, мусор дает «нет»', () => {
    expect(tournamentRating('4.50', 2)).toEqual({ kind: 'rating', letter: 'A+', avg: 4.5 });
    expect(tournamentRating('abc', 2)).toEqual({ kind: 'none' });
    expect(tournamentRating(7, 2)).toEqual({ kind: 'none' });
  });
  it('формат среднего с запятой', () => {
    expect(formatAvg(3.7)).toBe('3,7');
    expect(formatAvg(4.5)).toBe('4,5');
  });
});
