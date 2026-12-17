-- #556: manual weekend booking preview for authorized staff only.
-- A single read-only snapshot. No dry/send switch, queue, or communications side effects.
begin;
create or replace function public.booking_weekend_preview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c uuid := public.club_event_current_club();
  local_now timestamp := statement_timestamp() at time zone 'Asia/Tbilisi';
  saturday date := date_trunc('week', local_now)::date + 5;
  club_notify_on boolean;
  result jsonb;
begin
  if c is null or public.current_user_id() is null or not (public.is_admin() or owner_private.is_owner(c)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  club_notify_on := public.booking_notify_enabled(c);
  with weekend as materialized (
    select s.id, s.starts_at, case when s.goalkeepers then 'goalkeeper'
      when extract(isodow from s.starts_at)=6 then 'ind_sat' else 'ind_sun' end dir
    from public.individual_sessions s
    where s.club_id=c and s.starts_at>=saturday and s.starts_at<saturday+2
  ), open_slots as materialized (
    select w.*, st.free from weekend w cross join lateral public.waitlist_state(
      case when w.dir='goalkeeper' then 'goalkeeper' else 'individual' end,w.id) st
    where w.starts_at>local_now and st.club_id=c and not st.cancelled and st.free>0
      -- A slot already offered to its queue is not advertised to a wider audience.
      and not exists(select 1 from public.booking_waitlist q where q.session_id=w.id and q.club_id=c)
  ), dirs as (select distinct dir from open_slots), families as (
    select u.id, bool_or(np.enabled is true) has_enabled
    from dirs d
    join public.players p on p.club_id=c and p.status='active'
    join public.player_guardians g on g.player_id=p.id
    join public.users u on u.id=g.user_id and u.notifications_enabled and u.telegram_id is not null
      and (u.club_id=c or (u.club_id is null and not exists(select 1 from public.clubs cl where cl.id<>c)))
    left join public.notification_prefs np on np.user_id=u.id and np.direction=d.dir
    where club_notify_on and public.parent_access_ok(g.user_id,g.player_id)
      and np.enabled is distinct from false
      and not exists(select 1 from weekend w join public.individual_bookings b on b.session_id=w.id
        where b.player_id=p.id and w.dir=d.dir)
    group by u.id
  )
  select jsonb_build_object('weekend_start',saturday,'weekend_end',saturday+1,'notify_enabled',club_notify_on,
    'slots',coalesce((select jsonb_agg(jsonb_build_object('direction',dir,'starts_at',starts_at,'free',free)
      order by starts_at,dir,id) from open_slots),'[]'::jsonb),
    'enabled_count',(select count(*) from families where has_enabled),
    'unset_only_count',(select count(*) from families where not has_enabled))
    into result;
  return result;
end $$;
revoke all on function public.booking_weekend_preview() from public, anon, authenticated, service_role;
grant execute on function public.booking_weekend_preview() to authenticated;
commit;
