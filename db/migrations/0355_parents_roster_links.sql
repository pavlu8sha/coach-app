-- 0355 (#1331): one scope-checked roster snapshot, without paginated client joins.
-- No mutation of accounts, links, memberships or consent; no messaging.
begin;
do $guard$
begin
  if pg_catalog.to_regprocedure('public.parents_roster_links()') is not null
     or pg_catalog.to_regprocedure('public.parents_roster_snapshot()') is not null then
    raise exception '0355 refuses a preexisting roster function' using errcode='55000';
  end if;
end $guard$;

create function public.parents_roster_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  uid uuid := public.current_user_id();
  cid uuid;
  result jsonb;
begin
  if uid is null or not coalesce(public.is_admin(),false) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  select u.club_id into cid from public.users u where u.id=uid and u.is_admin;
  if cid is null or (select count(*) from public.clubs) <> 1
     or not exists (select 1 from public.clubs c where c.id=cid) then
    raise exception 'club scope not confirmed' using errcode='42501';
  end if;

  with cp as (
    select p.id,p.full_name,p.group_id,p.status from public.players p where p.club_id=cid
  ), gu as (
    select distinct g.user_id,g.player_id from public.player_guardians g
      join cp p on p.id=g.player_id join public.users u on u.id=g.user_id
      where u.club_id=cid or u.club_id is null
  ), rq as (
    select distinct r.user_id,r.player_id from public.link_requests r
      join cp p on p.id=r.player_id join public.users u on u.id=r.user_id
      where r.status='pending' and (u.club_id=cid or u.club_id is null)
  ), valid_gu as (
    select g.user_id,g.player_id from gu g where public.parent_access_ok(g.user_id,g.player_id)
  ), known as (
    select u.id,u.display_name,u.telegram_id::text as telegram_id,u.chosen_role,u.is_admin
      from public.users u where not u.is_admin and u.club_id=cid
        and (u.chosen_role='parent' or exists(select 1 from valid_gu g where g.user_id=u.id)
          or exists(select 1 from rq r where r.user_id=u.id))
  ), unknown as (
    select u.id,u.display_name,u.telegram_id::text as telegram_id,u.chosen_role,u.is_admin,
      (select count(*) from valid_gu g where g.user_id=u.id) as linked_count,
      (select count(*) from rq r where r.user_id=u.id) as pending_count
      from public.users u where not u.is_admin and u.club_id is null
        and (u.chosen_role='parent' or exists(select 1 from gu g where g.user_id=u.id)
          or exists(select 1 from rq r where r.user_id=u.id))
  ), scoped_gu as (
    select g.user_id,g.player_id from valid_gu g join known k on k.id=g.user_id
  ), scoped_rq as (
    select r.user_id,r.player_id from rq r join known k on k.id=r.user_id
  ), cg as (
    select id,name from public.groups where club_id=cid
  ), active_players as (
    select p.id,p.full_name,case when exists(select 1 from cg g where g.id=p.group_id) then p.group_id else null end as group_id
      from cp p where p.status='active'
  ), covered as (
    select distinct g.player_id from valid_gu g join active_players p on p.id=g.player_id
  )
  select jsonb_build_object(
    'actor_id',uid,'club_id',cid,
    'users',coalesce((select jsonb_agg(to_jsonb(k) order by k.id) from known k),'[]'::jsonb),
    'unknown_users',coalesce((select jsonb_agg(to_jsonb(u) order by u.id) from unknown u),'[]'::jsonb),
    'guards',coalesce((select jsonb_agg(to_jsonb(g) order by g.user_id,g.player_id) from scoped_gu g),'[]'::jsonb),
    'players',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from active_players p),'[]'::jsonb),
    'reqs',coalesce((select jsonb_agg(to_jsonb(r) order by r.user_id,r.player_id) from scoped_rq r),'[]'::jsonb),
    'groups',coalesce((select jsonb_agg(to_jsonb(g) order by g.id) from cg g),'[]'::jsonb),
    'covered_players',coalesce((select jsonb_agg(c.player_id order by c.player_id) from covered c),'[]'::jsonb)
  ) into result;
  return result;
end $$;

revoke all on function public.parents_roster_snapshot() from public,anon,authenticated,service_role;
grant execute on function public.parents_roster_snapshot() to authenticated;
commit;
