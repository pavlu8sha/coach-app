// Где показывать дополнительную тренировку: «Предстоящие» или «Прошедшие» (#1303).
// Граница считается по часам клуба (0428), а не телефона: даты и время занятия
// (`starts_on`, `starts_time`, `ends_time`) хранятся как время клуба.
//
// Правила:
// - дата раньше сегодняшней (по часам клуба) — прошла; дата позже — предстоит;
// - сегодня с указанным окончанием — предстоит до окончания, с момента окончания прошла;
//   между началом и окончанием — «Идет» (остается в «Предстоящих»);
// - сегодня без окончания — предстоит до конца дня (окончания мы не знаем, «Идет» не ставим).
// Окна записи и отмены и долги/оплаты эти правила не меняют.

import { clubLocal } from './clubTime';

export type ExtraPhase = 'upcoming' | 'running' | 'past';

export interface ExtraTimes { starts_on: string; starts_time: string | null; ends_time: string | null }

/** Сегодняшняя дата «ГГГГ-ММ-ДД» и время «ЧЧ:ММ:СС» по часам клуба; имя прежнее. */
export function tbilisiNow(now: Date = new Date()): { day: string; time: string } {
  const t = clubLocal(now);
  return { day: t.slice(0, 10), time: t.slice(11, 19) };
}

// «18:00» и «18:00:00» из базы приводим к «18:00:00», чтобы сравнивать строками.
const hms = (t: string) => (t.length === 5 ? `${t}:00` : t.slice(0, 8));

export function extraPhase(s: ExtraTimes, now: Date = new Date()): ExtraPhase {
  const { day, time } = tbilisiNow(now);
  if (s.starts_on < day) return 'past';
  if (s.starts_on > day) return 'upcoming';
  if (!s.ends_time) return 'upcoming';
  const end = hms(s.ends_time);
  if (time >= end) return 'past';
  if (s.starts_time && time >= hms(s.starts_time)) return 'running';
  return 'upcoming';
}

export const isExtraPast = (s: ExtraTimes, now: Date = new Date()) => extraPhase(s, now) === 'past';
