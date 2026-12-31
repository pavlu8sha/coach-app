// Темы шаблона индивидуальных (#1105, docs/acceptance/ind-template-topics.md). Тему занятия выбирает сервер в ind_autocreate (0090, 0177):
// topics[1 + ((день - 2024-01-01) / 7 + 2) % число тем]. Администратор видит список с ближайшей темы, поэтому при показе и записи список поворачивается
// на ту же позицию. Меняется формула на сервере: меняется и здесь, это ловит individualTopics.test.ts.
export interface TopicSlot { isodow: number; start: string; gk: boolean }
export interface ClubNow { day: string; time: string }

export const MAX_TOPICS = 20;
export const TOPIC_LENGTH = 80;

const DAY = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** «19:00» и «19:00:00» сравниваются одинаково. */
const full = (time: string) => (time.length === 5 ? `${time}:00` : time.slice(0, 8));
const plus = (day: string, n: number) => new Date(at(day) + n * DAY).toISOString().slice(0, 10);

/** Как ind_ext_id на сервере: по нему узнаем, что занятие на эту дату уже создано или отменено. */
export const slotKey = (day: string, s: TopicSlot) => `IND-${day}-${s.start.slice(0, 5).replace(':', '')}${s.gk ? '-GK' : ''}`;

/** Ближайший день, на который занятие еще может быть создано: не прошел (до секунды, как в ind_autocreate), не создан и не отменен. */
export function nextOpenDay(s: TopicSlot, taken: ReadonlySet<string>, now: ClubNow): string {
  let day = plus(now.day, (s.isodow - (new Date(at(now.day)).getUTCDay() || 7) + 7) % 7);
  if (day === now.day && full(s.start) < full(now.time)) day = plus(day, 7);
  while (taken.has(slotKey(day, s))) day = plus(day, 7);
  return day;
}

const position = (day: string, n: number) => (Math.floor((at(day) - at('2024-01-01')) / (7 * DAY)) + 2) % n;
/** Список из базы в порядке показа: первая тема пойдет на этот день. */
export const topicsFrom = (stored: readonly string[], day: string): string[] => stored.map((_, i) => stored[(position(day, stored.length) + i) % stored.length]);
/** Обратно: список с экрана в порядке базы. */
export function topicsToStore(shown: readonly string[], day: string): string[] {
  const out = [...shown];
  shown.forEach((t, i) => { out[(position(day, shown.length) + i) % shown.length] = t; });
  return out;
}
