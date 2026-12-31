import { fromClubLocal } from './clubTime';
import { fmtDate } from './coach';
import { fmtWhen } from './matchRsvp';
import { tr } from '../i18n';

// Дата записи участника сборов (#989, docs/CAMP_REGISTERED_DATE_ACCEPTANCE.md).
// Точное время берется из журнала camp_participant_events (событие создания записи, from_status пустой),
// иначе дата registered_on; правки, платежи и смены статуса момент записи не меняют.

export interface RegEvent { participant_id: string; at: string }
export type RegOrder = 'group' | 'new' | 'old';

/** Первое событие создания записи по каждому участнику. */
export function firstRegistered(events: RegEvent[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of events) {
    if (!e?.participant_id || !e.at || Number.isNaN(Date.parse(e.at))) continue;
    const prev = m.get(e.participant_id);
    if (!prev || Date.parse(e.at) < Date.parse(prev)) m.set(e.participant_id, e.at);
  }
  return m;
}

const isDay = (d: string | null | undefined): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

/** Момент записи в миллисекундах: время из журнала или начало дня registered_on по часам клуба; null, если даты нет. */
export function registeredMs(at: string | undefined, day: string | null | undefined): number | null {
  if (at && !Number.isNaN(Date.parse(at))) return Date.parse(at);
  if (isDay(day)) return Date.parse(fromClubLocal(`${day}T00:00:00`));
  return null;
}

/** Подпись «запись 05.12.2026 14:30» или «запись 05.12.2026»; null, если даты нет. */
export function registeredLabel(at: string | undefined, day: string | null | undefined): string | null {
  if (at && !Number.isNaN(Date.parse(at))) return tr('запись {x}', { x: fmtWhen(at) });
  if (isDay(day)) return tr('запись {x}', { x: fmtDate(day) });
  return null;
}

/** Порядок «Сначала новые» / «Сначала старые»: записи без даты в конце, между собой по имени. */
export function sortByRegistered<T>(items: T[], order: 'new' | 'old', ms: (x: T) => number | null, name: (x: T) => string): T[] {
  return [...items].sort((a, b) => {
    const x = ms(a);
    const y = ms(b);
    if (x === null || y === null) return x === y ? name(a).localeCompare(name(b), 'ru') : x === null ? 1 : -1;
    if (x !== y) return order === 'new' ? y - x : x - y;
    return name(a).localeCompare(name(b), 'ru');
  });
}
