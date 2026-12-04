-- 0247: #951–#953, пачка 1. 26 функций (RLS-предикаты и функции, доступные гостю) переведены на search_path = '' с квалификацией всех объектов схемой.
-- Условия: docs/acceptance/security-951-batch1-2026-12-04.md (С1–С8).
-- Логика, сигнатуры, STABLE и SECURITY DEFINER не меняются; права (ACL) не трогаются (CREATE OR REPLACE их сохраняет).
-- Чего нет: динамического SQL, обработчиков исключений, записи данных, изменения политик RLS.

create or replace function public.camp_has_my_child(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.camp_participants cp
                  where cp.camp_id = cid
                    and (cp.owner_user_id = public.current_user_id()
                         or exists (select 1 from public.player_guardians g where g.player_id = cp.player_id and g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, g.player_id))))
$$;

create or replace function public.camp_location(c uuid) returns text
language sql stable security definer set search_path = '' as $$
  select cm.location from public.camps cm where cm.id = c
$$;

create or replace function public.camp_owns_participant(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.camp_participants where id = pid and owner_user_id = public.current_user_id())
$$;

create or replace function public.camp_public(sl text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.camps;
begin
  select * into c from public.camps where slug = lower(btrim(sl)) and active and ends_on >= (now() at time zone 'Asia/Tbilisi')::date;
  if not found then return null; end if;
  return jsonb_build_object(
    'camp', jsonb_build_object('name', c.name, 'location', c.location, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
      'booking_fee', c.booking_fee, 'booking_deadline', c.booking_deadline, 'full_payment_deadline', c.full_payment_deadline),
    'tariffs', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'price', t.price) order by t.price, t.name)
                           from public.camp_tariffs t where t.camp_id = c.id and t.active), '[]'::jsonb),
    'terms', coalesce((select periods from public.camp_cancel_terms where camp_id = c.id order by version desc limit 1), '[]'::jsonb),
    'seats_available', c.capacity is null or (select count(*) from public.camp_participants where camp_id = c.id and status = 'registered') < c.capacity);
end $$;

create or replace function public.camp_visible_to_parent(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.camps c
      join public.players p on p.club_id = c.club_id and p.status = 'active'
      join public.player_guardians g on g.player_id = p.id
     where c.id = cid and c.active and g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, g.player_id))
$$;

create or replace function public.can_see_team(c uuid, t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.groups g
    where g.club_id = c
      and (g.name = t or (g.name ~ '-[ABC]$' and left(g.name, length(g.name) - 2) = t))
      and (public.is_coach_of_group(g.id) or public.is_guardian_in_group(g.id))
  )
$$;

create or replace function public.club_event_current_club() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c uuid; n int;
begin
  if public.current_user_id() is null then return null; end if;
  select u.club_id into c from public.users u where u.id = public.current_user_id();
  if c is not null then return c; end if;
  select count(*) into n from public.clubs;
  if n = 1 then select id into c from public.clubs; return c; end if;
  return null;
end $$;

create or replace function public.extra_place(s uuid) returns text
language sql stable security definer set search_path = '' as $$
  select es.place from public.extra_sessions es where es.id = s
$$;

create or replace function public.group_location(g uuid) returns text
language sql stable security definer set search_path = '' as $$
  select gr.location from public.groups gr where gr.id = g
$$;

create or replace function public.group_rating(p_group uuid, p_season uuid default null)
returns table (group_id uuid, total_points bigint, players_count bigint)
language sql stable security definer set search_path = '' as $$
  select g.id,
         coalesce(sum(e.points), 0)::bigint,
         count(distinct pl.id)::bigint
  from public.groups g
  join public.players pl on pl.group_id = g.id and pl.status = 'active'
  left join public.point_events e on e.player_id = pl.id and e.occurred_on >= coalesce(public.points_start(), '-infinity'::date)
  where g.id = p_group
    and (auth.uid() is not null)
  group by g.id
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.users
    where id = public.current_user_id() and is_admin
  )
$$;

create or replace function public.is_any_coach() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.coach_groups c where c.user_id = public.current_user_id())
$$;

create or replace function public.is_any_guardian() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.player_guardians
    where user_id = public.current_user_id() and public.parent_access_ok(user_id, player_id)
  )
$$;

create or replace function public.is_coach_of_club(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.coach_groups cg join public.groups g on g.id = cg.group_id
                  where cg.user_id = public.current_user_id() and g.club_id = c)
$$;

create or replace function public.is_coach_of_group(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.coach_groups where group_id = g and user_id = public.current_user_id())
$$;

create or replace function public.is_coach_of_player(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.players pl join public.coach_groups cg on cg.group_id = pl.group_id
    where pl.id = p and cg.user_id = public.current_user_id()
  )
$$;

create or replace function public.is_coach_of_subscription(s uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.subscriptions x where x.id = s and public.is_coach_of_group(x.group_id))
$$;

create or replace function public.is_guardian_in_group(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.players pl
    join public.player_guardians pg on pg.player_id = pl.id
    where pl.group_id = g and public.parent_access_ok(pg.user_id, pg.player_id)
      and (pg.user_id = public.current_user_id() or exists (select 1 from public.child_links c where c.player_id = pl.id and c.user_id = public.current_user_id()))
  )
$$;

create or replace function public.is_guardian_of(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.player_guardians g
    where g.player_id = p and g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, g.player_id)
  )
$$;

create or replace function public.is_location_admin(loc text) returns boolean
language sql stable security definer set search_path = '' as $$
  select loc is not null and exists (select 1 from public.location_admins la where la.user_id = public.current_user_id() and la.location = loc)
$$;

create or replace function public.is_match_staff(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.current_user_id() is not null and (public.is_admin() or public.is_coach_of_club(c))
$$;

create or replace function public.is_self_player(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.child_links c
    where c.player_id = p and c.user_id = public.current_user_id()
      and exists (select 1 from public.player_guardians g where g.player_id = p and public.parent_access_ok(g.user_id, g.player_id))
  )
$$;

create or replace function public.player_location(pid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select gr.location from public.players pl join public.groups gr on gr.id = pl.group_id where pl.id = pid
$$;

create or replace function public.points_start() returns date
language sql stable security definer set search_path = '' as $$
  select case when value ~ '^\d{4}-\d{2}-\d{2}$' then value::date end from public.club_settings where key = 'points_start' and scope = '' limit 1
$$;

create or replace function public.rsvp_is_invited_guardian(m uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.match_invitations i
    where i.match_id = m and i.status = 'invited' and public.is_guardian_of(i.player_id)
  )
$$;

create or replace function public.rsvp_match_visible(m uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.matches where id = m and lifecycle_status in ('published', 'cancelled'))
$$;
