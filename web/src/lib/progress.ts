import { formatAvg, ratingLetter, tournamentRating, type TournamentRating } from './rating';

// Экран «Прогресс» игрока (этап 3, П2): только данные самого игрока, сравнение только с его собственным прошлым.

export interface RatedMatch { played_on: string; opponent: string | null; rating: number }

/** Оцененные матчи игрока: играл и оценка 1-5; новые сверху (при одной дате порядок входа сохраняется). */
export function ratedMatches(rows: { played: boolean; performance_rating: number | null; matches: { played_on: string; opponent: string | null } | null }[]): RatedMatch[] {
  const out: RatedMatch[] = [];
  for (const r of rows) {
    if (!r.played || !r.matches || ratingLetter(r.performance_rating) === null) continue;
    out.push({ played_on: r.matches.played_on, opponent: r.matches.opponent, rating: r.performance_rating as number });
  }
  return out.sort((a, b) => (a.played_on < b.played_on ? 1 : a.played_on > b.played_on ? -1 : 0));
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

export interface Trend { lastLetter: string; lastAvg: string; prevLetter: string | null; prevAvg: string | null; n: number; prevN: number }

/** Последние до `size` матчей против предыдущих до `size`: оба блока только этого игрока. Без оценок нет и сравнения. */
export function ownTrend(list: RatedMatch[], size = 5): Trend | null {
  if (!list.length) return null;
  const last = list.slice(0, size).map(m => m.rating);
  const prev = list.slice(size, size * 2).map(m => m.rating);
  const toLetter = (xs: number[]) => ratingLetter(Math.floor(mean(xs) + 0.5)) as string;
  return {
    lastLetter: toLetter(last), lastAvg: formatAvg(mean(last)), n: last.length,
    prevLetter: prev.length ? toLetter(prev) : null, prevAvg: prev.length ? formatAvg(mean(prev)) : null, prevN: prev.length,
  };
}

/** Строка турнира для экрана: рейтинг (два и больше оцененных матча), одна оценка или нет. */
export interface TournamentRow { id: string; name: string | null; rated_matches: number; avg_rating: number | string | null }
export function tournamentLine(t: TournamentRow): { id: string; name: string | null; rating: TournamentRating; singleLetter: string | null } {
  const rating = tournamentRating(t.avg_rating, t.rated_matches);
  const single = rating.kind === 'single' ? ratingLetter(Math.floor(Number(t.avg_rating) + 0.5)) : null;
  return { id: t.id, name: t.name, rating, singleLetter: single };
}

/** Посещаемость по месяцам: число занятий со статусом present за последние `count` месяцев (текущий первым), пустые месяцы с нулем. */
export function attendanceByMonth(rows: { day: string; status: string }[], today: string, count = 3): { month: string; present: number }[] {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const months: string[] = [];
  for (let i = 0; i < count; i++) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return months.map(month => ({ month, present: rows.filter(r => r.status === 'present' && r.day.slice(0, 7) === month).length }));
}
