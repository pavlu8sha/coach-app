// Only the guardian's own authoritative invitation rows; no organizer projections.
export interface FamilyCompetition {
  competition_id: string; player_id: string; player_name: string; name: string;
  state: 'open' | 'cancelled' | 'finished'; starts_on: string; ends_on: string | null; starts_time: string | null;
  place: string | null; terms: string | null; fee: number | null;
  deadline: string | null; cancel_reason: string | null; terms_token: string; rev: number;
  answer_state: 'waiting' | 'reconfirm' | 'yes' | 'no';
  last_answer: 'yes' | 'no' | null; answered_at: string | null;
  changed_fields: string[]; can_answer: boolean;
}
type Rpc = (name: string, args?: Record<string, unknown>) => PromiseLike<{data: unknown; error: unknown}>;
export const pendingFamilyAnswer = (r: FamilyCompetition) =>
  r.can_answer && (r.answer_state === 'waiting' || r.answer_state === 'reconfirm');
export async function loadFamilyInvites(call: Rpc): Promise<FamilyCompetition[]> {
  const result = await call('my_competition_invitations');
  if (result.error) throw result.error;
  if (!Array.isArray(result.data)) throw new Error('Missing invitation list');
  return result.data as FamilyCompetition[];
}
/** Дни приглашения внутри отрезка (YYYY-MM-DD включительно): соревнование на несколько дней видно в календаре каждый день. */
export function inviteDays(r: Pick<FamilyCompetition, 'starts_on' | 'ends_on'>, from: string, to: string): string[] {
  const end = r.ends_on && r.ends_on > r.starts_on ? r.ends_on : r.starts_on;
  const days: string[] = [];
  for (let d = r.starts_on > from ? r.starts_on : from; d <= end && d <= to;) {
    days.push(d);
    const [y, m, n] = d.split('-').map(Number);
    d = new Date(Date.UTC(y, m - 1, n + 1)).toISOString().slice(0, 10);
  }
  return days;
}
export async function submitFamilyAnswer(call: Rpc, snapshot: FamilyCompetition, answer: 'yes' | 'no') {
  if (!snapshot.can_answer) throw new Error('Answer unavailable');
  const result = await call('competition_answer', {p_id:snapshot.competition_id, p_player:snapshot.player_id,
    p_answer:answer, p_terms_token:snapshot.terms_token, p_rev:snapshot.rev});
  // Never replay a write on revision conflict or when its outcome is unknown.
  if (result.error) throw result.error;
  return loadFamilyInvites(call);
}
