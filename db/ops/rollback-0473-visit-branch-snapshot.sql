-- Откат 0473 (#1308, часть 2ж): разрезы владельца снова как в 0469, триггеры снимка у разовых посещений сняты.
-- Столбцы снимка остаются (данные не теряются, ничем не читаются). Права не меняются.
begin;
drop trigger if exists session_guests_branch_snap on public.session_guests;
drop trigger if exists own_visits_branch_snap on public.own_visits;
drop function if exists public.visit_branch_snap();
create or replace function owner_private.income_dims(p_clubs uuid[], p_from date, p_to date)
returns table (source text, source_id uuid, club_id uuid, amount numeric, paid_on date, method_key text, location text, group_id uuid, group_name text)
language sql stable security definer set search_path = '' as $$
  select r.source, r.source_id, r.club_id, r.amount, r.paid_on,
         case when r.method in ('Наличные', 'Перевод') then r.method else 'не указан' end,
         nullif(btrim(case r.source
           when 'subscription' then g.location
           when 'camp' then case when cpt.branch_snap_at is not null then cpt.branch else (select c.location from public.camps c where c.id = r.event_id) end
           when 'match' then case when mfee.branch_snap_at is not null then mfee.branch end
           when 'tournament' then case when tfee.branch_snap_at is not null then tfee.branch end
           when 'service' then case r.kind
             when 'equipment' then case when eo.branch_snap_at is not null then eo.branch else (select eo2.location from public.equipment_orders eo2 where eo2.id = r.event_id) end
             when 'extra' then case when xb.branch_snap_at is not null then xb.branch else (select es.place from public.extra_sessions es where es.id = r.event_id) end
             when 'individual' then case when ib.branch_snap_at is not null then ib.branch end
             when 'visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'own_visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'event' then case when cep.branch_snap_at is not null then cep.branch end
           end
         end), ''),
         g.id, g.name
    from owner_private.income_rows(p_clubs, p_from, p_to) r
    join public.players pl on pl.id = r.player_id
    left join public.payments pay on r.source = 'subscription' and pay.id = r.source_id
    left join public.camp_payments cpay on r.source = 'camp' and cpay.id = r.source_id
    left join public.camp_participants cpt on cpt.id = cpay.participant_id
    left join public.match_payments mpay on r.source = 'match' and mpay.id = r.source_id
    left join public.match_fees mfee on mfee.match_id = mpay.match_id and mfee.player_id = mpay.player_id
    left join public.tournament_payments tpay on r.source = 'tournament' and tpay.id = r.source_id
    left join public.tournament_fees tfee on tfee.tournament_id = tpay.tournament_id and tfee.player_id = tpay.player_id
    left join public.extra_bookings xb on r.source = 'service' and r.kind = 'extra' and xb.session_id = r.event_id and xb.player_id = r.player_id
    left join public.individual_bookings ib on r.source = 'service' and r.kind = 'individual' and ib.session_id = r.event_id and ib.player_id = r.player_id
    left join public.equipment_orders eo on r.source = 'service' and r.kind = 'equipment' and eo.id = r.event_id
    left join public.club_event_participants cep on r.source = 'service' and r.kind = 'event' and cep.event_id = r.event_id and cep.player_id = r.player_id
    left join lateral (
      select coalesce(
        (select s.group_id from public.subscriptions s where s.id = pay.subscription_id),
        (select s.group_id from public.subscriptions s where s.player_id = pay.player_id and s.month = pay.pay_month)
      ) as group_id,
      exists (select 1 from public.subscriptions s where s.id = pay.subscription_id or (s.player_id = pay.player_id and s.month = pay.pay_month)) as has_sub
    ) sub on r.source = 'subscription'
    left join public.groups g on g.id = case
      when r.source = 'camp' and cpt.branch_snap_at is not null then cpt.branch_group_id
      when r.source = 'match' and mfee.branch_snap_at is not null then mfee.branch_group_id
      when r.source = 'tournament' and tfee.branch_snap_at is not null then tfee.branch_group_id
      when r.source = 'service' and r.kind = 'event' and cep.branch_snap_at is not null then cep.branch_group_id
      when r.source = 'service' and r.kind = 'equipment' and eo.branch_snap_at is not null then eo.branch_group_id
      when r.source = 'service' and r.kind = 'extra' and xb.branch_snap_at is not null then xb.branch_group_id
      when r.source = 'service' and r.kind = 'individual' and ib.branch_snap_at is not null then ib.branch_group_id
      when r.source <> 'subscription' then pl.group_id
      when sub.has_sub then sub.group_id
      when pay.pay_month > date_trunc('month', pay.paid_on)::date then pl.group_id
    end
$$;

revoke all on function owner_private.income_dims(uuid[], date, date) from public, anon, authenticated, service_role;
commit;
