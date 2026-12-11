export interface ScoredMatch { played_on: string; opponent?: string | null; goals_for: number | null; goals_against: number | null }

// Серия побед до последнего матча периода и самая крупная победа. Матчи без счёта не учитываются.
export function matchHighlights(list: ScoredMatch[]): { streak: number; best: (ScoredMatch & { goals_for: number; goals_against: number }) | null } {
  const done = list
    .filter((m): m is ScoredMatch & { goals_for: number; goals_against: number } => m.goals_for !== null && m.goals_against !== null)
    .sort((a, b) => (a.played_on < b.played_on ? 1 : a.played_on > b.played_on ? -1 : 0)); // новые сверху
  let streak = 0;
  for (const m of done) {
    if (m.goals_for > m.goals_against) streak++;
    else break;
  }
  let best: (typeof done)[number] | null = null;
  for (const m of done) {
    if (m.goals_for <= m.goals_against) continue;
    const d = m.goals_for - m.goals_against;
    if (!best || d > best.goals_for - best.goals_against || (d === best.goals_for - best.goals_against && m.goals_for > best.goals_for)) best = m;
  }
  return { streak, best };
}

// Начало текущего сезона: 1 сентября (до сентября — прошлого года).
export function seasonStart(iso: string): string {
  const y = Number(iso.slice(0, 4));
  return `${Number(iso.slice(5, 7)) >= 9 ? y : y - 1}-09-01`;
}

const addDaysIso = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};
const mondayOffset = (iso: string) => (new Date(iso + 'T12:00:00').getDay() + 6) % 7; // понедельник = 0

// Эта неделя: с понедельника по сегодня.
export function thisWeek(iso: string): { f: string; t: string } {
  return { f: addDaysIso(iso, -mondayOffset(iso)), t: iso };
}

// Прошлая неделя: понедельник–воскресенье перед текущей неделей.
export function prevWeek(iso: string): { f: string; t: string } {
  const f = addDaysIso(iso, -mondayOffset(iso) - 7);
  return { f, t: addDaysIso(f, 6) };
}

export type AttendanceTone = 'danger' | 'warning' | 'success' | 'neutral';

// Светофор посещаемости: ниже низкого порога красный, от высокого зелёный, между ними жёлтый.
// Порог неверен (не число) или высокий ниже низкого: подсветки нет (neutral).
export function attendanceTone(pct: number | null, low: number, high: number): AttendanceTone {
  if (pct === null || Number.isNaN(low) || Number.isNaN(high) || high < low) return 'neutral';
  if (pct < low) return 'danger';
  if (pct >= high) return 'success';
  return 'warning';
}

// Цвет полосы для светофора: тот же в статистике посещаемости и в полосе оплаты группы («Оплаты», #1044).
export const BAR_COLOR: Record<AttendanceTone, string> = { danger: 'var(--ks-danger)', warning: 'var(--ks-warning-fill)', success: 'var(--ks-success)', neutral: 'var(--ks-primary)' };

// Цвет полосы оплаты группы по доле оплативших: пороги те же, что у посещаемости (stats.lowPct / stats.highPct);
// неверные пороги или «Не рассчитано»: без светофора (neutral).
export function payBarTone(pct: number | null, low: number, high: number, uncalc: boolean, thresholdsBad: boolean): AttendanceTone {
  if (uncalc || thresholdsBad) return 'neutral';
  return attendanceTone(pct, low, high);
}
