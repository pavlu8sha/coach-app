begin;
revoke execute on function public.competition_api(text,jsonb,uuid) from authenticated;
drop trigger if exists competition_sync on public.tournaments;
update public.notifications set state='skipped',last_error='rollback' where kind='competition_invite' and state='pending';
-- #1006: только расписание существующих подтвержденных записей выбранного ребенка.
create or replace function public.parent_calendar_additions(p_player uuid, p_from date, p_to date)
returns table(event_id text, event_date date, event_time time, event_type text, title text, location text, event_status text, attendance_status text)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  today date := (now() at time zone 'Asia/Tbilisi')::date;
  child_club uuid;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_player is null or p_from is null or p_to is null or p_from > p_to or p_to - p_from > 180 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;

  select p.club_id into child_club
    from public.players p join public.player_guardians g on g.player_id = p.id
    where p.id = p_player and g.user_id = me and public.parent_access_ok(me, p_player);
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  return query
    select 'club_event:' || e.id::text, e.starts_on, e.starts_time, 'club_event'::text, e.name, e.place,
      case when e.status = 'cancelled' then 'cancelled' when e.status = 'finished' or e.starts_on < today then 'past' else 'upcoming' end, null::text
    from public.club_event_participants r join public.club_events e on e.id = r.event_id
    where r.player_id = p_player and r.status = 'active' and e.club_id = child_club
      and e.status in ('active','finished','cancelled') and e.starts_on between p_from and p_to
    union all
    select 'camp:' || c.id::text || ':' || d.day::date::text, d.day::date, null::time, 'camp'::text, c.name, c.location,
      case when d.day::date < today then 'past' else 'upcoming' end, null::text
    from public.camps c
    cross join lateral pg_catalog.generate_series(greatest(c.starts_on,p_from)::timestamp, least(c.ends_on,p_to)::timestamp, interval '1 day') d(day)
    where c.club_id = child_club and (c.active or c.ends_on < today) and c.starts_on <= p_to and c.ends_on >= p_from
      and exists (select 1 from public.camp_participants r where r.player_id = p_player and r.camp_id = c.id and r.status = 'registered')
    order by 2, 3 nulls last, 1;
end $$;

revoke all on function public.parent_calendar_additions(uuid,date,date) from public, anon, authenticated, service_role;
grant execute on function public.parent_calendar_additions(uuid,date,date) to authenticated;

commit;
