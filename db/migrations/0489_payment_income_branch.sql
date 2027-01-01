-- 0489 (#1308): в форме оплаты виден филиал дохода. Он определяется сам, по тем же правилам, что разрез «Поступлений» (owner_private.income_dims, 0473),
-- и не зависит от филиала приема. Только чтение: платежи, снимки филиалов и отчеты не меняются.
-- p_target: месяц абонемента (YYYY-MM-DD) или id обязательства, как в «Приеме оплат». branch = null: филиал не определен, приложение его не угадывает.
begin;
set local lock_timeout = '5s';
create or replace function public.payment_income_branch(pid uuid, p_kind text, p_target text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r text; t uuid; m date; g uuid; c uuid := public.my_club();
begin
  if c is null or not exists (select 1 from public.players p where p.id = pid and p.club_id = c)
     or (public.is_admin() is not true and public.is_location_admin(public.player_location(pid)) is not true) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind = 'sub' then
    if p_target !~ '^\d{4}-(0[1-9]|1[0-2])-01$' then raise exception 'bad target' using errcode = '22023'; end if;
    m := p_target::date;
    select s.group_id into g from public.subscriptions s where s.player_id = pid and s.month = m;
    -- Оплата вперед, пока абонемента за месяц нет: группа игрока, как в отчете
    if not found and m > date_trunc('month', now() at time zone public.club_tz_of(c))::date then select p.group_id into g from public.players p where p.id = pid; end if;
    select x.location into r from public.groups x where x.id = g;
    return jsonb_build_object('branch', nullif(btrim(r), ''));
  end if;
  if p_target !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then raise exception 'bad target' using errcode = '22023'; end if;
  t := p_target::uuid;
  case p_kind
    when 'eq' then select case when o.branch_snap_at is not null then o.branch else o.location end into r from public.equipment_orders o where o.id = t and o.player_id = pid;
    when 'ind' then select case when b.branch_snap_at is not null then b.branch end into r from public.individual_bookings b where b.session_id = t and b.player_id = pid;
    when 'extra' then select case when b.branch_snap_at is not null then b.branch else s.place end into r from public.extra_bookings b join public.extra_sessions s on s.id = b.session_id where b.session_id = t and b.player_id = pid;
    when 'camp' then select case when p.branch_snap_at is not null then p.branch else k.location end into r from public.camp_participants p join public.camps k on k.id = p.camp_id where p.id = t and p.player_id = pid;
    when 'match' then select case when f.branch_snap_at is not null then f.branch end into r from public.match_fees f where f.match_id = t and f.player_id = pid;
    when 'event' then select case when f.branch_snap_at is not null then f.branch end into r from public.tournament_fees f where f.tournament_id = t and f.player_id = pid;
    when 'visit' then select case when v.branch_snap_at is not null then v.branch else x.location end into r
      from public.session_guests v join public.sessions s on s.id = v.session_id left join public.groups x on x.id = s.group_id where v.session_id = t and v.player_id = pid;
    when 'own_visit' then select case when v.branch_snap_at is not null then v.branch else x.location end into r
      from public.own_visits v join public.sessions s on s.id = v.session_id left join public.groups x on x.id = s.group_id where v.session_id = t and v.player_id = pid;
    when 'club_event' then select case when p.branch_snap_at is not null then p.branch end into r from public.club_event_participants p where p.event_id = t and p.player_id = pid;
    else raise exception 'bad kind' using errcode = '22023';
  end case;
  return jsonb_build_object('branch', nullif(btrim(r), ''));
end $$;
revoke all on function public.payment_income_branch(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.payment_income_branch(uuid, text, text) to authenticated;
commit;
