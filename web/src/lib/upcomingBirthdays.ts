import { useEffect, useState, useSyncExternalStore } from 'react';
import { readClubCurrency } from './clubCurrency';
import { clubLocal, clubZone, deviceZone, onClubZone, ZONES } from './clubTime';
import { supabase } from './supabase';

export interface BirthdayScope {
  uid: string | null;
  clubId: string | null;
  current: () => boolean;
  signal: AbortSignal;
}
export interface BirthdayRow { id: string; day: string; name?: string; groupId?: string | null }
export interface BirthdayWeek { start: string; end: string; rows: BirthdayRow[] }
type Period = { start: string; end: string; days: Map<string, string> };
const PAGE = 200;
const dateMs = (day: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const ms = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : NaN;
};

function verifiedZone(zone: unknown): string {
  if (typeof zone !== 'string' || !Object.prototype.hasOwnProperty.call(ZONES, zone) || !deviceZone(zone)) {
    throw new Error('Birthday timezone unavailable');
  }
  return zone;
}

/** Seven calendar dates, not 7 × 24 hours in the club zone. Leap day is literal. */
export function birthdayPeriod(at: Date, zone: string): Period {
  const start = clubLocal(at, deviceZone(verifiedZone(zone))!).slice(0, 10);
  const startMs = dateMs(start);
  if (!Number.isFinite(startMs)) throw new Error('Birthday date unavailable');
  const days = new Map<string, string>();
  let end = start;
  for (let i = 0; i < 7; i++) {
    end = new Date(startMs + i * 86400000).toISOString().slice(0, 10);
    days.set(end.slice(5), end);
  }
  return { start, end, days };
}

async function verifyStaff(scope: BirthdayScope, active: () => boolean): Promise<boolean> {
  if (!active()) return false;
  if (!scope.uid || !scope.clubId) throw new Error('Birthday scope unavailable');
  const auth = await supabase.auth.getUser();
  if (!active()) return false;
  if (auth.error || auth.data.user?.id !== scope.uid) throw new Error('Birthday scope unavailable');
  const staff = await supabase.from('users').select('id, is_admin, club_id').eq('id', scope.uid).maybeSingle();
  if (!active()) return false;
  if (staff.error || staff.data?.id !== scope.uid || staff.data.is_admin !== true || staff.data.club_id !== scope.clubId) {
    throw new Error('Birthday scope unavailable');
  }
  return true;
}

async function freshZone(active: () => boolean): Promise<string | null> {
  if (!active()) return null;
  const response = await readClubCurrency();
  if (!active()) return null;
  return verifiedZone(response.state?.timeZone);
}

/** Count reads only id/date. Detail reads only the name and group ID in addition.
 * RLS (0363) and the explicit club predicate both apply. No cached identity,
 * timezone, partial page or default timezone can be interpreted as zero. */
export async function readUpcomingBirthdays(scope: BirthdayScope, details: boolean, live: () => boolean,
  now: () => Date = () => new Date()): Promise<BirthdayWeek | null> {
  const active = () => live() && !scope.signal.aborted && scope.current();
  if (!await verifyStaff(scope, active)) return null;
  const zone = await freshZone(active);
  if (!zone || !active()) return null;
  const period = birthdayPeriod(now(), zone);
  const rows: BirthdayRow[] = [], seen = new Set<string>();
  const columns = details ? 'id, full_name, birth_date, group_id' : 'id, birth_date';
  let total: number | undefined;
  while (active()) {
    const response = await supabase.from('players').select(columns, { count: 'exact' })
      .eq('club_id', scope.clubId).eq('status', 'active').not('birth_date', 'is', null)
      .order('id').range(seen.size, seen.size + PAGE - 1).abortSignal(scope.signal);
    if (!active()) return null;
    if (response.error || !Array.isArray(response.data) || typeof response.count !== 'number' ||
      !Number.isSafeInteger(response.count) || response.count < 0 ||
      (total !== undefined && total !== response.count) || seen.size + response.data.length > response.count ||
      (!response.data.length && seen.size < response.count)) throw new Error('Incomplete birthday roster');
    total = response.count;
    for (const row of response.data as unknown as { id: unknown; birth_date: unknown; full_name?: unknown; group_id?: unknown }[]) {
      if (!row || typeof row.id !== 'string' || !row.id || seen.has(row.id) ||
        typeof row.birth_date !== 'string' || !Number.isFinite(dateMs(row.birth_date)) ||
        (details && (typeof row.full_name !== 'string' || !row.full_name.trim() ||
          (row.group_id !== null && typeof row.group_id !== 'string')))) throw new Error('Invalid birthday roster');
      seen.add(row.id);
      // A date of birth in the future is not an anniversary of an existing player.
      if (row.birth_date > period.start) continue;
      const day = period.days.get(row.birth_date.slice(5));
      if (day) rows.push({ id: row.id, day, ...(details ? { name: row.full_name as string, groupId: row.group_id as string | null } : {}) });
    }
    if (seen.size === total) break;
  }
  if (!active() || total === undefined || seen.size !== total) return null;
  // Recheck both authority and the club's zone after the entire read. A changed
  // date/zone while paging is not a verified result for the fresh week.
  const endZone = await freshZone(active);
  if (!await verifyStaff(scope, active)) return null;
  if (!endZone || endZone !== zone || birthdayPeriod(now(), endZone).start !== period.start) {
    throw new Error('Birthday period changed');
  }
  rows.sort((a, b) => a.day.localeCompare(b.day) || (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id));
  return { start: period.start, end: period.end, rows };
}

export type BirthdayResult = { week: BirthdayWeek } | { error: true };
/** Never cache a birthday result between routes, actors or dates. The app's
 * current zone is only an invalidation trigger, not an authority for the read. */
export function useUpcomingBirthdays(scope: BirthdayScope | undefined, details: boolean, reload: number): BirthdayResult | null {
  const uid = scope?.uid, clubId = scope?.clubId, current = scope?.current, signal = scope?.signal;
  const zoneRevision = useSyncExternalStore(onClubZone, clubZone, clubZone);
  const [result, setResult] = useState<{
    uid: typeof uid; clubId: typeof clubId; current: typeof current; signal: typeof signal;
    zoneRevision: string; details: boolean; reload: number; value: BirthdayResult;
  } | null>(null);
  useEffect(() => {
    if (!current || !signal) return;
    let live = true;
    const active = () => live && current() && !signal.aborted;
    const publish = (value: BirthdayResult) => {
      if (active()) setResult({ uid, clubId, current, signal, zoneRevision, details, reload, value });
    };
    void readUpcomingBirthdays({ uid: uid ?? null, clubId: clubId ?? null, current, signal }, details, active)
      .then(week => { if (week) publish({ week }); }, () => publish({ error: true }));
    return () => { live = false; };
  }, [uid, clubId, current, signal, zoneRevision, details, reload]);
  if (!scope || !current?.() || signal?.aborted || !result || result.uid !== uid || result.clubId !== clubId ||
    result.current !== current || result.signal !== signal || result.zoneRevision !== zoneRevision ||
    result.details !== details || result.reload !== reload) return null;
  return result.value;
}
