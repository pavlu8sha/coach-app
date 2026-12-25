-- 0462 (#556, вместо 0343 из #1227): предпросмотр свободных мест на выходных. Условия: docs/acceptance/booking-weekend-preview-0462.md, М1–М7.
-- Только чтение: ни отправки, ни постановки в очередь здесь нет. Требует 0144, 0148, 0149, 0173, 0240, 0289, 0429.
-- Можно применить повторно. Откат: db/ops/rollback-0462-booking-weekend-preview.sql.

do $m$
begin
  if to_regprocedure('public.waitlist_state(text,uuid)') is null or to_regprocedure('public.booking_notify_enabled(uuid)') is null
     or to_regprocedure('public.ind_session_cap(uuid)') is null or to_regprocedure('public.parent_access_ok(uuid,uuid)') is null
     or to_regprocedure('owner_private.is_owner(uuid)') is null or to_regprocedure('public.club_tz_of(uuid)') is null
     or to_regclass('public.notification_prefs') is null then
    raise exception '0462: сначала примените 0144, 0148, 0149, 0173, 0240, 0289 и 0429';
  end if;
end $m$;

create or replace function public.booking_weekend_preview(p_club uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := public.current_user_id();
  c uuid;
  actor_admin boolean;
  local_now timestamp;
  saturday date;
  club_notify_on boolean;
  result jsonb;
begin
  select u.club_id,u.is_admin into c,actor_admin from public.users u where u.id=actor;
  if p_club is null or c is distinct from p_club or c is null or actor is null or not (coalesce(actor_admin,false) or coalesce(owner_private.is_owner(c),false)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- waitlist_state и booking_notify_enabled ищут таблицы по search_path=public: временная таблица с тем же именем подменила бы данные.
  if exists (select from pg_catalog.pg_class x where x.relnamespace=pg_catalog.pg_my_temp_schema()
        and x.relname in ('club_settings','individual_sessions','individual_bookings','extra_sessions','extra_bookings'))
     or exists (select from pg_catalog.pg_type x where x.typnamespace=pg_catalog.pg_my_temp_schema()
        and x.typname in ('club_settings','individual_sessions','individual_bookings','extra_sessions','extra_bookings')) then
    raise exception 'booking preview temporary shadow' using errcode='55000';
  end if;
  -- М4: выходные и «уже прошло» по поясу клуба, starts_at хранится местным временем
  local_now := statement_timestamp() at time zone public.club_tz_of(c);
  saturday := date_trunc('week', local_now)::date + 5;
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
      -- М6: записан на любое занятие этих выходных. Так же считает пятничное напоминание (0464).
      and not exists(select 1 from weekend w join public.individual_bookings b on b.session_id=w.id
        where b.player_id=p.id)
    group by u.id
  )
  select jsonb_build_object('club_id',c,'weekend_start',saturday,'weekend_end',saturday+1,'notify_enabled',club_notify_on,
    'slots',coalesce((select jsonb_agg(jsonb_build_object('direction',dir,'starts_at',starts_at,'free',free)
      order by starts_at,dir,id) from open_slots),'[]'::jsonb),
    'enabled_count',(select count(*) from families where has_enabled),
    'unset_only_count',(select count(*) from families where not has_enabled))
    into result;
  return result;
end $$;
revoke all on function public.booking_weekend_preview(uuid) from public, anon, authenticated, service_role;
grant execute on function public.booking_weekend_preview(uuid) to authenticated;
