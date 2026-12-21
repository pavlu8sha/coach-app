-- #924: lower bound of the staff attendance picker, not a change to the history or attendance data.
begin;
create or replace function public.player_training_history_start(p uuid) returns date
language plpgsql stable security definer set search_path = '' as $$
declare
  c uuid;
  pl public.players;
  floor_day constant date := date '2019-01-01';
  ceiling_day date := public.tbilisi_day(now());
  first_mark date;
  first_direct date;
  first_unmarked date;
begin
  -- The staff Players card is global-admin only. No location-admin, coach, parent or child grant.
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  select * into pl from public.players where id = p and club_id = c;
  if pl.id is null then raise exception 'forbidden' using errcode = '42501'; end if;

  -- Group and guest rows in 0200 establish the floor for synthesized unmarked group sessions.
  with group_days as (
    select public.tbilisi_day(s.starts_at) as day
    from public.attendance a join public.sessions s on s.id = a.session_id
    join public.groups g on g.id = s.group_id and g.club_id = c
    where a.player_id = p
    union all
    select public.tbilisi_day(s.starts_at)
    from public.session_guests a join public.sessions s on s.id = a.session_id
    join public.groups g on g.id = s.group_id and g.club_id = c
    where a.player_id = p
  )
  select min(day), min(day) filter (where day >= floor_day)
  into first_mark, first_direct
  from group_days where day <= ceiling_day;

  select min(day) into first_direct from (
    select first_direct as day
    union all
    select min(i.starts_at::date) from public.individual_bookings b
      join public.individual_sessions i on i.id = b.session_id
      where b.player_id = p and i.club_id = c and i.starts_at::date between floor_day and ceiling_day
    union all
    select min(s.starts_on) from public.extra_bookings b
      join public.extra_sessions s on s.id = b.session_id
      where b.player_id = p and s.club_id = c and s.cancelled_at is null and s.starts_on between floor_day and ceiling_day
  ) d;

  -- An unmarked day cannot beat an in-range first mark. Only check this arm if the
  -- first recorded group/guest mark predates the supported floor. Mirror 0200's eligibility.
  if first_mark < floor_day and first_direct is distinct from floor_day then
    select min(d.day) into first_unmarked
    from public.sessions s
    join public.groups g on g.id = s.group_id and g.club_id = c
    cross join lateral (select public.tbilisi_day(s.starts_at) as day) d
    where d.day between floor_day and coalesce(first_direct - 1, ceiling_day)
      and (pl.ends_on is null or d.day <= pl.ends_on)
      and s.group_id = public.points_group_at(p, d.day)
      and exists (select 1 from public.attendance x where x.session_id = s.id and x.status = 'present')
      and not exists (select 1 from public.attendance x where x.session_id = s.id and x.player_id = p)
      and not exists (select 1 from public.session_guests x where x.session_id = s.id and x.player_id = p)
      and coalesce((select l.status from public.player_status_log l
        where l.player_id = p and l.on_date <= d.day order by l.on_date desc, l.created_at desc limit 1), 'active') = 'active';
  end if;
  return least(first_direct, first_unmarked);
end;
$$;
revoke all on function public.player_training_history_start(uuid) from public, anon, authenticated, service_role;
grant execute on function public.player_training_history_start(uuid) to authenticated;
commit;
