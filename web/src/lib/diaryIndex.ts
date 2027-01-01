export type Move = { participant: string; kind: string; day: string; unit: string | null };
export type Presence = { participant: string; day: string; present: boolean };
export type DiaryMark = { subject: string; author: string; day: string; nomination: string; value: number };

// Diary snapshots and pending edits replace arrays. Keep only the last queried
// day per immutable array, so navigation doesn't retain a copy for every day.
function byDay<T, I>(build: (rows: readonly T[], day: string) => I) {
  const cache = new WeakMap<readonly T[], { day: string; index: I }>();
  return (rows: readonly T[], day: string) => {
    const hit = cache.get(rows);
    if (hit?.day === day) return hit.index;
    const index = build(rows, day);
    cache.set(rows, { day, index });
    return index;
  };
}

const places = byDay((rows: readonly Move[], day) => {
  const index = new Map<string, Map<string, string>>();
  for (const row of rows) {
    if (row.day > day) continue;
    let units = index.get(row.kind);
    if (!units) index.set(row.kind, units = new Map());
    // Last applicable move in server order wins, including an explicit removal.
    units.set(row.participant, row.unit ?? '');
  }
  return index;
});

export function placeOn(book: { moves: readonly Move[] }, id: string, kind: string, day: string) {
  return places(book.moves, day).get(kind)?.get(id) ?? '';
}

export const attendanceOn = byDay((rows: readonly Presence[], day): ReadonlyMap<string, boolean> => {
  const index = new Map<string, boolean>();
  for (const row of rows) {
    if (row.day === day && !index.has(row.participant)) index.set(row.participant, row.present);
  }
  return index;
});

const marks = byDay((rows: readonly DiaryMark[], day) => {
  const index = new Map<string, Map<string, DiaryMark[]>>();
  for (const row of rows) {
    if (row.day !== day) continue;
    let subjects = index.get(row.nomination);
    if (!subjects) index.set(row.nomination, subjects = new Map());
    let scores = subjects.get(row.subject);
    if (!scores) subjects.set(row.subject, scores = []);
    scores.push(row);
  }
  return index;
});

export function marksOn(rows: readonly DiaryMark[], day: string, nomination: string, subject: string): readonly DiaryMark[] {
  return marks(rows, day).get(nomination)?.get(subject) ?? [];
}

export function authorMark(rows: readonly DiaryMark[], day: string, nomination: string, subject: string, author: string) {
  return marksOn(rows, day, nomination, subject).find(m => m.author === author);
}
