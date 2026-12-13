/** Оценка тренера за матч: в базе число 1-5 (match_players.performance_rating), в интерфейсе буква D…A+ (1:1). */
export const RATING_LETTERS = ['D', 'C', 'B', 'A', 'A+'] as const;

/** 1→D, 2→C, 3→B, 4→A, 5→A+; пусто или вне 1-5 → null (экран пишет «нет оценки», без ошибки). */
export function ratingLetter(n: number | null | undefined): string | null {
  if (n == null || !Number.isInteger(n) || n < 1 || n > 5) return null;
  return RATING_LETTERS[n - 1];
}

/** Обратное соответствие; неизвестная буква → null. */
export function ratingFromLetter(letter: string | null | undefined): number | null {
  const i = RATING_LETTERS.indexOf((letter ?? '') as (typeof RATING_LETTERS)[number]);
  return i < 0 ? null : i + 1;
}
