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
