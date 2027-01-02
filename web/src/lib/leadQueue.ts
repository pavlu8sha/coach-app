/** Only current states. Never reconstruct a completed trial from enrolment. */
export function leadStage(row: { stage?: string; status: string }) {
  if (row.status === 'declined') return 'declined';
  if (row.status === 'joined') return 'joined';
  // A recorded trial awaiting a decision has both exact fields (0319/0481).
  // Do not count a contradictory legacy row in the administrator's decision queue.
  if (row.stage === 'present' && row.status !== 'trial') return row.status;
  return row.stage && row.stage !== 'initial' ? row.stage : row.status;
}

export function waitingOverDay(row: { status: string; created_at: string }, now: number) {
  return row.status === 'new' && Date.parse(row.created_at) < now - 86400000;
}

type Page<T> = { data: T[] | null; error: unknown; count: number | null };

/** Require an exact count even on a short page (PostgREST may cap the page size). */
export async function readLeadQueue<T extends { id: string }>(
  read: (start: number, end: number) => PromiseLike<Page<T>>, active: () => boolean,
): Promise<T[] | null> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  while (active()) {
    const { data, error, count } = await read(rows.length, rows.length + 199);
    if (!active()) return null;
    if (error) throw error;
    if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count) ||
        (total !== undefined && count !== total) || rows.length + data.length > count ||
        (!data.length && rows.length < count)) throw new Error('Incomplete lead queue');
    total = count;
    for (const row of data) {
      if (!row?.id || seen.has(row.id)) throw new Error('Inconsistent lead queue');
      seen.add(row.id);
      rows.push(row);
    }
    if (rows.length === count) return rows;
  }
  return null;
}
