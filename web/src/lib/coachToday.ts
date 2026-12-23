import { supabase } from './supabase';

/** Матч недели; у матча чужой группы id нет, поэтому перейти в него нельзя. */
export type TodayMatch = { id?: string; team: string; opponent: string | null; day: string; time: string; venue: string | null };
export type TodayReport<T> = { day: string; assigned: boolean; items: T[] };
export type TodayBlock = 'pending' | 'day' | 'match' | 'club-match';
type Answer<T> = { data: TodayReport<T> | null; error: { code?: string; message?: string } | null; legacy: boolean };

const CONFIRMED = { pending: 'pending', day: 'day', match: 'matches', 'club-match': 'club-matches' } as const;

/** База ответила, что клуб пользователя уже не тот, с которым открыт экран (0432). */
export const clubChanged = (error: { code?: string } | null | undefined) => error?.code === 'KS432';

/**
 * Блок «Сегодня» вместе с подтверждением клуба экрана. clubId undefined: экран открыт отдельно, без профиля.
 * Пока 0432 не применена (PGRST202), работают прежние функции: один ближайший матч, legacy = true.
 */
export async function loadToday<T>(block: TodayBlock, clubId: string | null | undefined, current: () => boolean): Promise<Answer<T>> {
  if (clubId !== undefined) {
    const res = await supabase.rpc('coach_today_club', { p_club: clubId, p_block: CONFIRMED[block] });
    if (res.error?.code !== 'PGRST202' || !current()) return { data: res.data, error: res.error, legacy: false };
  }
  const args = { p_block: block };
  let res;
  if (block === 'club-match') res = await supabase.rpc('coach_today_club_match');
  else if (block === 'match') res = await supabase.rpc('coach_today', args);
  else {
    res = await supabase.rpc('coach_today_schedule', args);
    // Old DB before 0422: only an absent endpoint allows the old report.
    if (current() && res.error?.code === 'PGRST202') res = await supabase.rpc('coach_today', args);
  }
  return { data: res.data, error: res.error, legacy: true };
}

/** true, если база подтвердила смену клуба. Сеть и прежняя база сменой не считаются. */
export async function isClubChanged(clubId: string | null | undefined): Promise<boolean> {
  if (!clubId) return false;
  try {
    return clubChanged((await supabase.rpc('coach_today_club', { p_club: clubId, p_block: 'context' })).error);
  } catch {
    return false;
  }
}
