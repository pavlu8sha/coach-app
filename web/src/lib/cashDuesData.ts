import { supabase } from './supabase';
import type { StatusLogPoint } from './playerStatus';
import { loadPayMode, type PayMode } from './payMode';
import type { DuesData, Pl } from './cashDuesCalculation';

type Response = { data: unknown; error: { message: string } | null };

async function optional(query: PromiseLike<Response>) {
  try {
    const result = await query;
    return result.error || !Array.isArray(result.data) ? null : result.data;
  } catch {
    return null;
  }
}

function required(result: Response) {
  if (result.error) throw new Error(result.error.message);
  if (!Array.isArray(result.data)) throw new Error('Missing cash data');
  return result.data;
}

export async function readDuesData(p: Pl): Promise<DuesData> {
  const [prices, pays, subs, orders, ind, extra, camps] = await Promise.all([
    supabase.from('prices').select('group_id, amount, valid_from, valid_to').eq('kind', 'subscription'),
    supabase.from('payments').select('amount, paid_on, pay_month').eq('player_id', p.id).limit(1000),
    supabase.from('subscriptions').select('month, group_id, discount, written_off').eq('player_id', p.id),
    supabase.from('equipment_orders').select('id, ordered_on, total, paid, equipment_order_lines(kit)').eq('player_id', p.id).neq('status', 'cancelled'), // отмененный заказ к оплате не предлагается (0185)
    supabase.from('individual_bookings').select('session_id, amount, paid, individual_sessions(starts_at, goalkeepers)').eq('player_id', p.id).eq('paid', false),
    supabase.from('extra_bookings').select('session_id, paid, extra_sessions(starts_on, amount)').eq('player_id', p.id).eq('paid', false),
    supabase.from('camp_participants').select('id, amount, status, camps(name), camp_payments(amount)').eq('player_id', p.id).eq('status', 'registered'),
  ]);
  const core = {
    prices: required(prices), pays: required(pays), subs: required(subs),
    orders: required(orders), ind: required(ind), extra: required(extra), camps: required(camps),
  };
  const log = await optional(supabase.from('player_status_log').select('status, on_date, created_at').eq('player_id', p.id).limit(200));
  let uncalc = log === null;
  const logRows = (log ?? []) as StatusLogPoint[];
  let endsOn: string | null = null;
  if (p.status === 'inactive') {
    try {
      const en = await supabase.from('players').select('ends_on').eq('id', p.id).maybeSingle();
      if (en.error) uncalc = true;
      endsOn = en.error ? null : ((en.data as { ends_on?: string | null } | null)?.ends_on ?? null);
    } catch { uncalc = true; }
  }
  // сбой чтения режима оплаты не равен «обычный абонемент»: игроку «за визит» показался бы ложный долг, поэтому абонемент не рассчитывается (#701)
  let payMode: PayMode | null = null;
  try { payMode = await loadPayMode(p.id); } catch { uncalc = true; }

  const [mFees, mPays, tFees, tPays, vis, own, cev, cevPays] = await Promise.all([
    optional(supabase.from('match_fees').select('match_id, amount, paid, matches(played_on, team, opponent, kind)').eq('player_id', p.id)),
    optional(supabase.from('match_payments').select('match_id, amount').eq('player_id', p.id)),
    optional(supabase.from('tournament_fees').select('tournament_id, amount, paid, tournaments(name, kind, team, status)').eq('player_id', p.id)),
    optional(supabase.from('tournament_payments').select('tournament_id, amount').eq('player_id', p.id)),
    optional(supabase.from('session_guests').select('session_id, amount, sessions(starts_at, groups(name))').eq('player_id', p.id).eq('paid', false)),
    optional(supabase.from('own_visits').select('session_id, amount, sessions(starts_at, groups(name))').eq('player_id', p.id).eq('paid', false)),
    optional(supabase.from('club_event_participants').select('event_id, status, individual_price, club_events(name, starts_on, place, base_price, status)').eq('player_id', p.id).eq('status', 'active')),
    optional(supabase.from('service_payments').select('ref_id, amount').eq('player_id', p.id).eq('kind', 'event').eq('op', 'payment')),
  ]);
  return { ...core, logRows, endsOn, uncalc, payMode, mFees, mPays, tFees, tPays, vis, own, cev, cevPays };
}
