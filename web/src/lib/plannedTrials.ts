import { authorizeToday, todayRequest, type TodayReadScope, type TodayAuthorization } from './coachToday';
import { readLeadQueue } from './leadQueue';
import { supabase } from './supabase';

export type TrialPlanScope = TodayReadScope;
export interface PlannedTrialGroup { id: string; name: string; location: string | null; confirmed: number; offered: number }
type GroupWire = { id: string; club_id: unknown; name: unknown; location: unknown };
type TrialWire = { id: string; club_id: unknown; trial_group: unknown; stage: unknown; status: unknown; starts_at: unknown };
const uuid = (value: unknown): value is string => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const denied = () => ({ code: '42501', message: 'forbidden' });
type ExactTime = { millis: number; micros: number };
const validTime = (v: unknown): ExactTime | null => {
  if (typeof v !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(v);
  if (!match) return null;
  const day = new Date(v.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== v.slice(0, 10)) return null;
  // PostgreSQL timestamptz has microsecond precision. Keep the remainder
  // separate: Date.parse truncates it and multiplying millis can lose precision.
  const fraction = (match[2] ?? '').padEnd(6, '0');
  const millis = Date.parse(match[1] + '.' + fraction.slice(0, 3) + match[3]);
  return Number.isFinite(millis) ? { millis, micros: Number(fraction.slice(3)) } : null;
};
const afterTime = (value: ExactTime, cutoff: ExactTime): boolean =>
  value.millis > cutoff.millis || (value.millis === cutoff.millis && value.micros > cutoff.micros);

function assertScope(auth: TodayAuthorization) {
  if (!auth.current()) throw denied();
}
async function verifyAdmin(auth: TodayAuthorization) {
  const r = await todayRequest(auth, () => supabase.from('users').select('id, club_id, is_admin')
    .eq('id', auth.scope.id)).maybeSingle();
  assertScope(auth);
  if (r.error) throw r.error;
  if (r.data?.id !== auth.scope.id || r.data.club_id !== auth.scope.clubId || r.data.is_admin !== true) throw denied();
}

/** Current offered/confirmed appointments only. Not capacity or an atomic snapshot
 * of the roster. All requests are explicit reads with the original token. */
export async function readPlannedTrials(scope: TrialPlanScope, viewCurrent: () => boolean): Promise<PlannedTrialGroup[]> {
  if (!scope.id || !scope.clubId) throw denied();
  const auth = await authorizeToday(scope, viewCurrent);
  if (!auth) throw denied();
  await verifyAdmin(auth);
  const clock = await todayRequest(auth, () => supabase.rpc('server_now'));
  assertScope(auth);
  if (clock.error) throw clock.error;
  const at = validTime(clock.data);
  if (!at) throw new Error('Invalid server time');

  // Read only current group identities and display labels with the same
  // authoritative scope. No roster or active counts from this new read.
  const groups = await readLeadQueue<GroupWire>((start, end) => todayRequest(auth, () =>
    supabase.from('groups').select('id, club_id, name, location', { count: 'exact' })
      .eq('club_id', scope.clubId).order('id').range(start, end)), auth.current);
  if (!groups) throw denied();
  const result = new Map<string, PlannedTrialGroup>();
  let previous = '';
  for (const row of groups) {
    if (!uuid(row.id) || row.id <= previous || row.club_id !== scope.clubId ||
        typeof row.name !== 'string' || !row.name.trim() ||
        (row.location !== null && typeof row.location !== 'string')) throw new Error('Invalid group list');
    previous = row.id;
    result.set(row.id, { id: row.id, name: row.name, location: row.location, confirmed: 0, offered: 0 });
  }

  // Do not filter by time or status in SQL: an inconsistent open appointment
  // must not silently disappear and turn a partial answer into a zero.
  const trials = await readLeadQueue<TrialWire>((start, end) => todayRequest(auth, () =>
    supabase.from('trials').select('id, club_id, trial_group, stage, status, starts_at', { count: 'exact' })
      .eq('club_id', scope.clubId).in('stage', ['offered', 'confirmed']).order('id').range(start, end)), auth.current);
  if (!trials) throw denied();
  previous = '';
  for (const row of trials) {
    const group = uuid(row.trial_group) ? result.get(row.trial_group) : undefined;
    const time = validTime(row.starts_at);
    if (!uuid(row.id) || row.id <= previous || row.club_id !== scope.clubId || !group || !time ||
        !((row.stage === 'offered' && row.status === 'contacted') ||
          (row.stage === 'confirmed' && row.status === 'trial'))) throw new Error('Invalid trial appointment');
    previous = row.id;
    if (afterTime(time, at)) {
      if (row.stage === 'confirmed') group.confirmed++;
      else group.offered++;
    }
  }
  // Recheck the ambient identity and pinned profile after all pages, including
  // a completely empty response. A changed club or role cannot yield a zero.
  await verifyAdmin(auth);
  assertScope(auth);
  const session = await supabase.auth.getSession();
  assertScope(auth);
  if (session.error || session.data.session?.user?.id !== scope.id) throw denied();
  return [...result.values()].filter(g => g.confirmed || g.offered);
}
