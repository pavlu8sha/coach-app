type Mark = { player_id: string; status: string };
type Choice = 'present' | 'absent';

export function reconcileAttendance<T extends Mark>(
  draft: T[], confirmed: Record<string, string>, rows: Mark[] | null, count: number | null,
) {
  if (!rows || rows.length !== count) return null;
  const remote = new Map<string, string>();
  for (const row of rows) {
    if (!row?.player_id || !row.status || remote.has(row.player_id)) return null;
    remote.set(row.player_id, row.status);
  }
  const conflicts: Record<string, Choice> = {};
  const changes: T[] = [];
  for (const mark of draft) {
    const id = mark.player_id;
    const status = remote.get(id);
    if (status === mark.status) continue;
    if (status === confirmed[id]) changes.push(mark);
    else if (status === 'present' || status === 'absent') conflicts[id] = status;
    else return null; // Deleted or no longer editable. Never recreate from a stale draft.
  }
  return { changes, conflicts };
}
