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

/** Рейтинг за турнир (Т2, Т3): среднее оценок 1-5 по оцененным матчам; буква = среднее, округленное до ближайшего целого, половина вверх (3,5 дает A).
 *  Меньше двух оцененных матчей: рейтинга нет (kind 'single' при одном матче, 'none' при нуле), экран показывает оценку матча. */
export type TournamentRating = { kind: 'rating'; letter: string; avg: number } | { kind: 'single' } | { kind: 'none' };

export function tournamentRating(avg: number | string | null | undefined, ratedMatches: number | null | undefined): TournamentRating {
  const n = Number(ratedMatches ?? 0);
  if (!Number.isFinite(n) || n < 1) return { kind: 'none' };
  if (n < 2) return { kind: 'single' };
  const a = Number(avg);
  const letter = ratingLetter(Math.floor(a + 0.5));
  if (!Number.isFinite(a) || letter === null) return { kind: 'none' };
  return { kind: 'rating', letter, avg: a };
}

/** Среднее для экрана: «3,7» (запятая, один знак). */
export const formatAvg = (a: number) => a.toFixed(1).replace('.', ',');
