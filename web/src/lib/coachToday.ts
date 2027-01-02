import { supabase } from './supabase';
import type { TodayMutationActor } from './todayMutationScope';

export type TodayMatch = { id?: string; team: string; opponent: string | null; day: string; time: string; venue: string | null };
export type TodayReport<T> = { club_id?: string; day: string; assigned: boolean; items: T[]; week_start?: string; week_end?: string; time_zone?: string };
export type TodayBlock = 'pending' | 'day' | 'match' | 'club-match' | 'context';
type Failure = { code?: string; message?: string };
type Answer<T> = { data: TodayReport<T> | null; error: Failure | null; legacy: boolean };
export type TodayReadScope = TodayMutationActor & { clubId: string | null };
export type TodayAuthorization = { scope: TodayReadScope; token: string; current: () => boolean };
type Bindable<B> = { setHeader(name: string, value: string): B; abortSignal(signal: AbortSignal): B };
const confirmed = { pending: 'pending', day: 'day', match: 'matches', 'club-match': 'club-matches', context: 'context' } as const;
export const clubChanged = (error: Failure | null | undefined) => error?.code === 'KS432';
const refused = (): Failure => ({ code: '42501', message: 'forbidden' });
const changed = (): Failure => ({ code: 'KS432', message: 'club changed' });
function asFailure(e: unknown): Failure {
  if (e && typeof e === 'object') {
    const f = e as Failure;
    return { code: typeof f.code === 'string' ? f.code : undefined, message: 'request failed' };
  }
  return { message: 'request failed' };
}
export function todayRequest<B extends Bindable<B>>(auth: TodayAuthorization | undefined, create: () => B): B {
  if (!auth) return create(); // detached component tests only; App always supplies scope
  if (!auth.current()) throw refused();
  const q = create();
  if (!auth.current()) throw refused();
  return q.setHeader('Authorization', `Bearer ${auth.token}`).abortSignal(auth.scope.signal);
}
export async function verifyTodayClub(auth?: TodayAuthorization) {
  if (!auth) return;
  const r = await todayRequest(auth, () => supabase.from('users').select('id, club_id').eq('id', auth.scope.id)).maybeSingle();
  if (!auth.current() || r.error || !r.data || r.data.id !== auth.scope.id) throw refused();
  if (r.data.club_id !== auth.scope.clubId) throw changed();
}
// Share only overlapping reads for the same immutable actor and token.
// A mutation, retry after settlement or different actor always verifies afresh.
const verifying = new WeakMap<TodayReadScope, {
  token: string; pending: ReturnType<typeof supabase.auth.getUser>;
}>();

function verifyRead(scope: TodayReadScope, token: string) {
  const active = verifying.get(scope);
  if (active?.token === token) return active.pending;
  const pending = supabase.auth.getUser(token).finally(() => {
    if (verifying.get(scope)?.pending === pending) verifying.delete(scope);
  });
  verifying.set(scope, { token, pending });
  return pending;
}

export async function authorizeToday(scope: TodayReadScope | undefined, viewCurrent: () => boolean, readOnly = false) {
  if (!scope) return undefined;
  const current = () => Boolean(scope.id && scope.clubId && !scope.signal.aborted && scope.current() && viewCurrent());
  if (!current()) throw refused();
  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  if (!current() || session.error || session.data.session?.user?.id !== scope.id || !token) throw refused();
  const verified = await (readOnly ? verifyRead(scope, token) : supabase.auth.getUser(token));
  if (!current() || verified.error || verified.data.user?.id !== scope.id) throw refused();
  const auth = { scope, token, current };
  await verifyTodayClub(auth);
  return auth;
}
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
function validReport(value: unknown, clubId: string, block: TodayBlock): boolean {
  if (!value || typeof value !== 'object') return false;
  const v = value as TodayReport<TodayMatch>;
  if (v.club_id !== clubId || !date(v.day) || !date(v.week_start) || !date(v.week_end) ||
      new Date(v.week_start + 'T00:00:00Z').getUTCDay() !== 1 ||
      Date.parse(v.week_end + 'T00:00:00Z') - Date.parse(v.week_start + 'T00:00:00Z') !== 6 * 86400000 ||
      v.day < v.week_start || v.day > v.week_end || typeof v.time_zone !== 'string' || !v.time_zone ||
      typeof v.assigned !== 'boolean' || !Array.isArray(v.items)) return false;
  if (block === 'context') return v.items.length === 0;
  if (block === 'day' || block === 'pending') return true; // canonical 0422 preserves special-slot schema
  return v.items.every(m => m && typeof m.team === 'string' && (m.opponent === null || typeof m.opponent === 'string') &&
      (m.venue === null || typeof m.venue === 'string') && date(m.day) && m.day >= v.day && m.day <= v.week_end! &&
      typeof m.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(m.time) &&
      (block === 'match' ? typeof m.id === 'string' && !!m.id : m.id === undefined || (typeof m.id === 'string' && !!m.id)));
}

/** Actual App routes require the 0432 attested API; no fallback to club-implicit endpoints. */
export async function loadToday<T>(block: TodayBlock, clubId: string | null | undefined, current: () => boolean,
  scope?: TodayReadScope, pinned?: TodayAuthorization): Promise<Answer<T>> {
  if (scope || clubId !== undefined) {
    try {
      if (!scope || !clubId || scope.clubId !== clubId) throw refused();
      const auth = pinned ?? await authorizeToday(scope, current, true);
      if (!auth || !current() || !auth.current()) throw refused();
      const res = await todayRequest(auth, () => supabase.rpc('coach_today_club', { p_club: clubId, p_block: confirmed[block] }));
      if (!current() || !auth.current()) throw refused();
      if (res.error) return { data: null, error: asFailure(res.error), legacy: false };
      await verifyTodayClub(auth);
      if (!current() || !validReport(res.data, clubId, block)) throw refused();
      return { data: res.data as TodayReport<T>, error: null, legacy: false };
    } catch (e) { return { data: null, error: asFailure(e), legacy: false }; }
  }
  // No authenticated shell scope is supplied only by deliberately detached screen harnesses.
  if (block === 'context') return { data: { day: '', assigned: true, items: [] }, error: null, legacy: true };
  const args = { p_block: block };
  let res;
  if (block === 'club-match') res = await supabase.rpc('coach_today_club_match');
  else if (block === 'match') res = await supabase.rpc('coach_today', args);
  else {
    res = await supabase.rpc('coach_today_schedule', args);
    if (current() && res.error?.code === 'PGRST202') res = await supabase.rpc('coach_today', args);
  }
  return { data: res.data, error: res.error ? asFailure(res.error) : null, legacy: true };
}

export type WeekItem = {
  type: 'training' | 'match'; day: string; time: string | null; name: string; location: string | null; mine: boolean;
  end?: string | null; original?: string | null; kind?: string; coaches?: string | null; cancelled?: boolean;
  to_day?: string | null; to_time?: string | null; from_day?: string | null; unscheduled?: boolean; opponent?: string | null;
};
export type WeekReport = { club_id: string; time_zone: string; day: string; from: string; to: string; linked: boolean; items: WeekItem[] };
const text = (v: unknown) => v === null || v === undefined || typeof v === 'string';
function validWeek(value: unknown, clubId: string): value is WeekReport {
  if (!value || typeof value !== 'object') return false;
  const v = value as WeekReport;
  return v.club_id === clubId && date(v.day) && date(v.from) && date(v.to) && v.from <= v.to &&
    Date.parse(v.to) - Date.parse(v.from) <= 6 * 86400000 && typeof v.linked === 'boolean' && Array.isArray(v.items) &&
    v.items.every(i => i && (i.type === 'training' || i.type === 'match') && date(i.day) && i.day >= v.from && i.day <= v.to &&
      typeof i.name === 'string' && typeof i.mine === 'boolean' &&
      [i.time, i.end, i.original, i.location, i.coaches, i.opponent, i.to_time].every(text) &&
      [i.to_day, i.from_day].every(d => d === null || d === undefined || date(d)));
}

/** Неделя тренера (0448): те же проверки входа и клуба, что у «Сегодня». */
export async function loadWeek(next: boolean, scope: TodayReadScope, current: () => boolean): Promise<{ data: WeekReport | null; error: Failure | null }> {
  try {
    const auth = await authorizeToday(scope, current);
    if (!auth || !scope.clubId) throw refused();
    const res = await todayRequest(auth, () => supabase.rpc('coach_week', { p_club: scope.clubId, p_next: next }));
    if (!auth.current()) throw refused();
    if (res.error) return { data: null, error: asFailure(res.error) };
    await verifyTodayClub(auth);
    if (!auth.current()) throw refused();
    if (!validWeek(res.data, scope.clubId)) return { data: null, error: { message: 'request failed' } };
    return { data: res.data, error: null };
  } catch (e) { return { data: null, error: asFailure(e) }; }
}
