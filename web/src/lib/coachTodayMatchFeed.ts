import { supabase } from './supabase';

export type CoachTodayMatchScope = 'mine' | 'club';

// Transitional compatibility only. A network or permission error must not be
// turned into either a successful empty week or an older cached summary.
export async function readCoachTodayMatches(scope: CoachTodayMatchScope, isCurrent: () => boolean) {
  const result = await supabase.rpc('coach_today_week_matches', { p_scope: scope });
  if (result.error?.code !== 'PGRST202' || !isCurrent()) return { ...result, legacy: false };
  const nearest = scope === 'club'
    ? await supabase.rpc('coach_today_club_match')
    : await supabase.rpc('coach_today', { p_block: 'match' });
  return { ...nearest, legacy: true };
}
