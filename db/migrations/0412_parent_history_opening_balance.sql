-- 0412 (#1364): история платежей родителя показывает входящий остаток экипировки отдельной записью.
-- Тело parent_payment_history из 0323; отличие одно: строки service_payments с op = 'opening_balance' (их создала только миграция 0189,
-- «Внесено до начала учёта») возвращаются с kind = 'opening_balance' без даты и способа, потому что дата в журнале условная.
-- Касса, отчеты и доход владельца не меняются: они по-прежнему исключают opening_balance. Данные не меняются.
begin;
do $guard$
begin
  if to_regprocedure('public.parent_payment_history(uuid,integer,integer,text)') is null then
    raise exception '0412: сначала примените 0323' using errcode = '55000';
  end if;
end $guard$;
create or replace function public.parent_payment_history(p_player uuid, p_offset integer, p_limit integer, p_snapshot text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.current_user_id(); result jsonb;
begin
  if uid is null or not exists (select 1 from public.player_guardians g where g.user_id = uid and g.player_id = p_player)
    or not coalesce(public.parent_access_ok(uid, p_player), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 or (p_offset > 0 and p_snapshot is null) then
    raise exception 'bad page' using errcode = '22023';
  end if;
  with candidates as (
    -- 0145 records the source/target and decision; both journal rows inherit the same transaction
    -- time and actor (0077). Require both exact endpoints, and the reversal's reference to its source.
    -- Neither payment date, amount nor adjacency is used to infer a transfer.
    select neg.id as debit, pos.id as credit,
           coalesce(orig.recorded_at, orig.created_at) < neg.recorded_at as older_original,
           count(*) over (partition by c.id) as candidates_for_transfer,
           count(*) over (partition by neg.id) as candidates_for_debit,
           count(*) over (partition by pos.id) as candidates_for_credit
      from public.booking_cancellations c
      join public.service_payments neg on neg.player_id = c.player_id
        and neg.ref_id = c.session_id and neg.kind = case when c.kind = 'extra' then 'extra' else 'individual' end
        and neg.recorded_at = c.decided_at and neg.recorded_by = c.decided_by and neg.amount < 0
      join public.service_payments orig on orig.id = neg.cancels and orig.player_id = neg.player_id
        and orig.kind = neg.kind and orig.ref_id = neg.ref_id
      join public.service_payments pos on pos.player_id = c.player_id
        and pos.ref_id = c.target_session_id and pos.kind = case when c.target_kind = 'extra' then 'extra' else 'individual' end
        and pos.recorded_at = c.decided_at and pos.recorded_by = c.decided_by and pos.amount > 0
     where c.player_id = p_player and c.status = 'transferred'
  ), moved as (
    select m.debit, m.credit from candidates m
     where m.older_original and m.candidates_for_transfer = 1 and m.candidates_for_debit = 1 and m.candidates_for_credit = 1
  ), journal as (
    -- A NULL for_month is treated by generated pay_month as the month of payment, as in subscription accounting.
    select 'subscription'::text as kind, null::text as purpose, p.pay_month as sub_month,
           case when p.legacy_ref like 'PAY_ID%' and extract(day from p.paid_on) = 1 then null else p.paid_on end as actual_date,
           p.amount as amt, p.method as mth, p.id as entry_id
      from public.payments p where p.player_id = p_player
    union all
    select 'camp', c.name, null, case when cp.legacy_ref like 'CAMP_PAY %' then null else cp.paid_on end, cp.amount, cp.method, cp.id
      from public.camp_payments cp left join public.camps c on c.id = cp.camp_id
     where cp.player_id = p_player
    union all
    select 'match', concat_ws(' — ', m.team, nullif(m.opponent, '')), null, mp.paid_on, mp.amount, mp.method, mp.id
      from public.match_payments mp left join public.matches m on m.id = mp.match_id
     where mp.player_id = p_player
       -- The cancellation RPC omits method; classify only an exact linked import reversal.
       and not (mp.amount < 0 and exists (
         select 1 from public.match_payments original
          where original.id = mp.cancels and original.player_id = mp.player_id
            and original.match_id = mp.match_id and original.method = 'import'
            and original.cancels is null and original.amount = -mp.amount))
    union all
    select 'tournament', coalesce(nullif(btrim(t.name), ''), t.team), null, tp.paid_on, tp.amount, tp.method, tp.id
      from public.tournament_payments tp left join public.tournaments t on t.id = tp.tournament_id
     where tp.player_id = p_player
       -- The cancellation RPC omits method; classify only an exact linked import reversal.
       and not (tp.amount < 0 and exists (
         select 1 from public.tournament_payments original
          where original.id = tp.cancels and original.player_id = tp.player_id
            and original.tournament_id = tp.tournament_id and original.method = 'import'
            and original.cancels is null and original.amount = -tp.amount))
    union all
    -- Equipment, visits and lessons already post into this same journal. Club events (0210)
    -- post here too, and the left join deliberately does not inspect participation/event status.
    select case when sp.op = 'opening_balance' then 'opening_balance'
                when a.ambiguous then 'unverified_service'
                when sp.kind = 'individual' and i.goalkeepers then 'goalkeeper' else sp.kind end,
           case sp.kind when 'event' then e.name
                        when 'equipment' then items.kits
                        when 'visit' then vg.name when 'own_visit' then vg.name end,
           null, case when not a.ambiguous and sp.op <> 'opening_balance' then sp.paid_on end, sp.amount,
           case when not a.ambiguous and sp.op <> 'opening_balance' then sp.method end, sp.id
      from public.service_payments sp
      left join public.club_events e on sp.kind = 'event' and e.id = sp.ref_id
      left join public.individual_sessions i on sp.kind = 'individual' and i.id = sp.ref_id
      left join public.sessions s on sp.kind in ('visit', 'own_visit') and s.id = sp.ref_id
      left join public.groups vg on vg.id = s.group_id
      left join lateral (
        select string_agg(distinct l.kit, ' + ' order by l.kit) as kits
          from public.equipment_orders o join public.equipment_order_lines l on l.order_id = o.id
         where sp.kind = 'equipment' and o.id = sp.ref_id and o.player_id = p_player
      ) items on true
      cross join lateral (
        select exists (select 1 from candidates m where sp.id in (m.debit, m.credit)) as ambiguous
      ) a
     where sp.player_id = p_player and (sp.op in ('payment', 'refund', 'reversal') or (sp.op = 'opening_balance' and sp.kind = 'equipment'))
       and not exists (select 1 from moved m where sp.id in (m.debit, m.credit))
  ), safe as materialized (
    select j.kind, nullif(btrim(j.purpose), '') as purpose, j.sub_month as subscription_month, j.actual_date as paid_on, j.amt as amount,
           case when j.mth in ('Наличные','Перевод') then j.mth end as method, j.entry_id
      from journal j where j.amt <> 0 and j.mth is distinct from 'import'
  ), ver as (
    select md5(coalesce(string_agg(md5(to_jsonb(s)::text), '' order by s.kind, s.entry_id), '')) as token from safe s
  )
  select case when p_snapshot is not null and p_snapshot <> v.token then
    jsonb_build_object('changed', true, 'snapshot', v.token, 'rows', '[]'::jsonb)
  else jsonb_build_object('changed', false, 'snapshot', v.token, 'rows', coalesce((
    select jsonb_agg(to_jsonb(page) - 'entry_id' order by page.paid_on desc nulls last, page.kind, page.entry_id desc)
    from (select * from safe s order by s.paid_on desc nulls last, s.kind, s.entry_id desc limit p_limit offset p_offset) page
  ), '[]'::jsonb)) end into result from ver v;
  return result;
end $$;

revoke all on function public.parent_payment_history(uuid, integer, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.parent_payment_history(uuid, integer, integer, text) to authenticated;
commit;
