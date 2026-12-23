import { supabase } from './supabase';
import type { TodayMutationActor } from './todayMutationScope';

export type CoachTodayMatchScope = 'mine' | 'club';
export type WeeklyReadScope = TodayMutationActor & { clubId: string | null };
type WeeklyAuthorization = { scope: WeeklyReadScope; token: string; current: () => boolean };
type Bindable<B> = { setHeader(name: string, value: string): B; abortSignal(signal: AbortSignal): B };

export function weeklyRequest<B extends Bindable<B>>(auth: WeeklyAuthorization | undefined, create: () => B): B {
  if (!auth) return create(); // standalone legacy test routes; real App supplies its actor
  if (!auth.current()) throw Error('weekly actor retired');
  const builder = create();
  if (!auth.current()) throw Error('weekly actor retired');
  return builder.setHeader('Authorization', `Bearer ${auth.token}`).abortSignal(auth.scope.signal);
}

export async function verifyWeeklyClub(auth?: WeeklyAuthorization) {
  if (!auth) return;
  const result = await weeklyRequest(auth, () => supabase.from('users').select('id, club_id').eq('id', auth.scope.id)).maybeSingle();
  if (!auth.current() || result.error || !result.data || result.data.id !== auth.scope.id ||
      (result.data.club_id ?? null) !== auth.scope.clubId) throw Error('weekly club changed');
}

export async function authorizeWeekly(scope: WeeklyReadScope | undefined, viewCurrent: () => boolean) {
  if (!scope) return undefined;
  const current = () => Boolean(scope.id && scope.clubId && !scope.signal.aborted && scope.current() && viewCurrent());
  if (!current()) throw Error('weekly actor retired');
  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  if (!current() || session.error || session.data.session?.user?.id !== scope.id || !token) throw Error('weekly actor retired');
  const verified = await supabase.auth.getUser(token);
  if (!current() || verified.error || verified.data.user?.id !== scope.id) throw Error('weekly actor retired');
  const auth = { scope, token, current };
  await verifyWeeklyClub(auth);
  return auth;
}

// The club is attested in the same statement that returns the rows. Separate
// user reads cannot detect a same-UID A-to-B-to-A change during this RPC.
export async function readCoachTodayMatches(scope: CoachTodayMatchScope, isCurrent: () => boolean, auth?: WeeklyAuthorization) {
  const result = await weeklyRequest(auth, () => supabase.rpc('coach_today_week_matches', { p_scope: scope }));
  if (!isCurrent()) return result;
  await verifyWeeklyClub(auth);
  if (!isCurrent() || result.error) return result;
  if (auth && (!auth.scope.clubId || result.data?.club_id !== auth.scope.clubId))
    throw Error('weekly club attestation mismatch');
  return result;
}
