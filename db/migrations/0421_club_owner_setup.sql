-- 0421 (#1236): владелец клуба сам ведёт группы, администраторов и кассу филиалов. Условия: docs/CLUB_OWNER_SETUP_ACCEPTANCE.md.
-- Требует 0240 (owner_private), 0363 (my_club), 0387 (club_admin_grant). Откат: db/ops/rollback-0421-club-owner-setup.sql.
-- Тело club_admin_grant взято из 0387, правка помечена «0421».

set check_function_bodies = off; -- неполная база: части таблиц может не быть

-- Г4: команда матча, журнал тренировок, настройки команды и номера игроков хранят группу текстом.
create or replace function public.group_name_used(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.groups gr
     cross join lateral (select array[gr.name, regexp_replace(gr.name, '-[A-Z]$', '')] as names) n
     where gr.id = g and (
       exists (select 1 from public.matches m where m.club_id = gr.club_id and m.team = any (n.names))
       or exists (select 1 from public.tournaments t where t.club_id = gr.club_id and t.team = any (n.names))
       or exists (select 1 from public.training_log l where l.club_id = gr.club_id
                   and gr.name = any (regexp_split_to_array(btrim(l.group_label), '\s*[,;+/]\s*')))
       or exists (select 1 from public.club_settings s where s.club_id = gr.club_id and s.scope = any (n.names))
       or exists (select 1 from public.players p join public.player_profiles pp on pp.player_id = p.id
                   where p.group_id = gr.id and pp.jersey_team is not null)))
$$;

-- Г5
create or replace function public.group_is_empty(g uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.group_name_used(g)
     and not exists (select 1 from public.players x where x.group_id = g)
     and not exists (select 1 from public.player_group_history x where x.group_id = g)
     and not exists (select 1 from public.sessions x where x.group_id = g)
     and not exists (select 1 from public.subscriptions x where x.group_id = g)
     and not exists (select 1 from public.points_ledger x where x.group_id = g)
     and not exists (select 1 from public.trials x where x.trial_group = g)
     and not exists (select 1 from public.extra_session_groups x where x.group_id = g)
     and not exists (select 1 from public.club_event_groups x where x.group_id = g)
     and not exists (select 1 from public.player_month_notes x where x.group_id = g)
$$;

create or replace function public.group_admin_list()
returns table (id uuid, name text, location text, has_subscription boolean, players int, name_locked boolean, can_delete boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare c uuid := public.my_club();
begin
  if public.is_admin() is not true or c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select g.id, g.name, g.location, g.has_subscription,
           (select count(*)::int from public.players p where p.group_id = g.id and p.status = 'active'),
           public.group_name_used(g.id), public.group_is_empty(g.id)
      from public.groups g where g.club_id = c order by g.name;
end $$;

-- Г2–Г4, Г8. p_group null = новая группа; p_subscription null = не менять (у новой группы абонемент есть).
create or replace function public.group_save(p_group uuid, p_name text, p_location text, p_subscription boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.my_club();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_loc text := nullif(regexp_replace(btrim(coalesce(p_location, '')), '\s+', ' ', 'g'), '');
  o public.groups;
  n public.groups;
begin
  if public.is_admin() is not true or c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_name = '' or length(v_name) > 60 then raise exception 'bad group name' using errcode = '22023'; end if;
  if length(v_loc) > 60 then raise exception 'bad location' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('club_groups:' || c::text, 0));
  if p_group is not null then
    select g.* into o from public.groups g where g.id = p_group and g.club_id = c for update;
    if o.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  if exists (select 1 from public.groups g where g.club_id = c and lower(g.name) = lower(v_name) and g.id is distinct from p_group) then
    raise exception 'group name taken' using errcode = '23505';
  end if;
  if o.id is null then
    insert into public.groups (club_id, name, location, has_subscription)
    values (c, v_name, v_loc, coalesce(p_subscription, true)) returning * into n;
  else
    if v_name <> o.name and public.group_name_used(o.id) then raise exception 'group name in use' using errcode = '55000'; end if;
    update public.groups g set name = v_name, location = v_loc, has_subscription = coalesce(p_subscription, g.has_subscription)
     where g.id = o.id returning g.* into n;
    if n is not distinct from o then return n.id; end if;
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), case when o.id is null then 'create' else 'change' end, 'groups', n.id,
          case when o.id is null then null else to_jsonb(o) end, to_jsonb(n));
  return n.id;
end $$;

create or replace function public.group_delete(p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.my_club(); o public.groups;
begin
  if public.is_admin() is not true or c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('club_groups:' || c::text, 0));
  -- for update не пускает новые ссылки на группу до конца удаления
  select g.* into o from public.groups g where g.id = p_group and g.club_id = c for update;
  if o.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not public.group_is_empty(o.id) then raise exception 'group in use' using errcode = '55000'; end if;
  delete from public.prices x where x.group_id = o.id;
  delete from public.trainer_groups x where x.group_id = o.id;
  delete from public.groups g where g.id = o.id;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'delete', 'groups', o.id, to_jsonb(o), null);
end $$;

-- Д5: площадки, на которые можно выдать кассу.
create or replace function public.club_access_locations(c uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x.loc order by x.loc), '{}') from (
    select btrim(g.location) as loc from public.groups g where g.club_id = c and btrim(g.location) <> ''
    union
    select btrim(b ->> 'name') from public.club_profile p, jsonb_array_elements(p.branches) b where p.club_id = c and btrim(b ->> 'name') <> ''
  ) x
$$;

-- Д1, Д2. Без поиска: только люди с правами. Поиск: до 30 человек своего клуба.
create or replace function public.club_access_list(p_q text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.my_club(); q text := lower(regexp_replace(btrim(coalesce(p_q, '')), '^@', '')); r jsonb;
begin
  if owner_private.is_owner(c) is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  if q <> '' and length(q) < 2 then raise exception 'query too short' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.is_owner desc, t.is_admin desc, t.name, t.user_id), '[]'::jsonb) into r from (
    select u.id as user_id, u.display_name as name, u.telegram_username as username, u.is_admin,
           exists (select 1 from owner_private.grants g where g.user_id = u.id and g.club_id = c and g.role = 'owner' and g.revoked_at is null) as is_owner,
           u.id = public.current_user_id() as is_me,
           coalesce((select jsonb_agg(la.location order by la.location) from public.location_admins la where la.user_id = u.id), '[]'::jsonb) as locations
      from public.users u
     where u.club_id = c
       and case when q = '' then
             u.is_admin or exists (select 1 from public.location_admins la where la.user_id = u.id)
             or exists (select 1 from owner_private.grants g where g.user_id = u.id and g.club_id = c and g.role = 'owner' and g.revoked_at is null)
           else (strpos(lower(coalesce(u.display_name, '')), q) > 0 or strpos(lower(coalesce(u.telegram_username, '')), q) > 0)
             and not exists (select 1 from public.child_links cl where cl.user_id = u.id) end
     order by u.display_name, u.id limit case when q = '' then 200 else 30 end) t;
  return jsonb_build_object('people', r, 'locations', to_jsonb(public.club_access_locations(c)));
end $$;

-- Д3–Д6. Полное состояние прав человека: администратор и филиалы кассы.
create or replace function public.club_access_set(p_user uuid, p_admin boolean, p_locations text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.my_club(); u public.users; had text[]; want text[];
begin
  if owner_private.is_owner(c) is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_admin is null or p_locations is null then raise exception 'bad access' using errcode = '22023'; end if;
  select x.* into u from public.users x where x.id = p_user and x.club_id = c for update;
  if u.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if u.id = public.current_user_id() then raise exception 'own access' using errcode = '55000'; end if;
  if exists (select 1 from owner_private.grants g where g.user_id = u.id and g.role = 'owner' and g.revoked_at is null) then
    raise exception 'owner access' using errcode = '55000';
  end if;
  select coalesce(array_agg(distinct btrim(l) order by btrim(l)), '{}') into want from unnest(p_locations) l where btrim(l) <> '';
  select coalesce(array_agg(la.location order by la.location), '{}') into had from public.location_admins la where la.user_id = u.id;
  if (p_admin or cardinality(want) > 0) and exists (select 1 from public.child_links cl where cl.user_id = u.id) then
    raise exception 'child account' using errcode = '55000';
  end if;
  if exists (select 1 from unnest(want) l where l <> all (public.club_access_locations(c)) and l <> all (had)) then
    raise exception 'unknown location' using errcode = '22023';
  end if;
  if u.is_admin = p_admin and had @> want and want @> had then return; end if;
  update public.users x set is_admin = p_admin where x.id = u.id and x.is_admin is distinct from p_admin;
  delete from public.location_admins la where la.user_id = u.id and la.location <> all (want);
  insert into public.location_admins (user_id, location) select u.id, l from unnest(want) l on conflict do nothing;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'change', 'users', u.id,
          jsonb_build_object('is_admin', u.is_admin, 'locations', to_jsonb(had)),
          jsonb_build_object('is_admin', p_admin, 'locations', to_jsonb(want), 'club_id', c));
end $$;

-- Д8
create or replace function public.club_admin_grant(p_invite text, p_telegram_id bigint)
returns table (user_id uuid, display_name text, club_title text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare c uuid; t text; u public.users;
begin
  select p.club_id, p.title into c, t from public.club_profile p where p.invite_code = lower(btrim(coalesce(p_invite, '')));
  if c is null then raise exception 'club not found' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('club_admin_grant:' || c::text, 0)); -- 0421
  select x.* into u from public.users x where x.telegram_id = p_telegram_id and x.club_id = c for update;
  if u.id is null then raise exception 'user not found in this club: open the invite link first' using errcode = 'P0002'; end if;
  if not u.is_admin then
    update public.users x set is_admin = true where x.id = u.id;
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (null, 'change', 'users', u.id, jsonb_build_object('is_admin', false), jsonb_build_object('is_admin', true, 'club_id', c));
  end if;
  -- 0421: первый администратор клуба без владельца становится владельцем
  if not exists (select 1 from owner_private.grants g where g.club_id = c and g.role = 'owner' and g.revoked_at is null) then
    insert into owner_private.grants (user_id, role, club_id, note) values (u.id, 'owner', c, 'club_admin_grant: первый администратор клуба');
    -- Д9: он же принимает наличные от администраторов (#719), если получатель ещё не назначен; у Kickstart получателя задаёт Павел
    insert into owner_private.cash_receivers (club_id, user_id, note) values (c, u.id, 'club_admin_grant: первый администратор клуба') on conflict do nothing;
  end if;
  return query select u.id, u.display_name, t;
end $$;

revoke all on function public.group_name_used(uuid), public.group_is_empty(uuid), public.club_access_locations(uuid),
  public.group_admin_list(), public.group_save(uuid, text, text, boolean), public.group_delete(uuid),
  public.club_access_list(text), public.club_access_set(uuid, boolean, text[]) from public, anon, authenticated, service_role;
grant execute on function public.group_admin_list(), public.group_save(uuid, text, text, boolean), public.group_delete(uuid),
  public.club_access_list(text), public.club_access_set(uuid, boolean, text[]) to authenticated;
revoke all on function public.club_admin_grant(text, bigint) from public, anon, authenticated;
grant execute on function public.club_admin_grant(text, bigint) to service_role;

reset check_function_bodies;
