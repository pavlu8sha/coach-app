-- Additive coach dashboard read. No changes to 0318, table grants, RLS, match detail or writes.
begin;
do $guard$
begin
  if exists (select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club_match') then
    raise exception '0356 refuses a preexisting coach_today_club_match' using errcode='55000';
  end if;
  if not (exists (
    select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today(text)')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today')=1
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.proconfig=array['search_path=""'] and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.trainer_list(boolean)'))
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.pronargdefaults=0
      and p.proargnames=array['p_block'] and p.proargmodes is null
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='6c541d2afa0eedd26e4e8c88dcdd500815942ce3a1f06441e0e961e99e6179ef'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  ) and pg_catalog.to_regprocedure('public.club_event_current_club()') is not null and exists (select from pg_catalog.pg_class where oid=pg_catalog.to_regclass('public.matches') and relrowsecurity)) then
    raise exception '0356 requires canonical 0318 and match RLS' using errcode='55000';
  end if;
end $guard$;
create function public.coach_today_club_match() returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  -- The original staff/club authorization and own-match action are rechecked in this snapshot.
  personal jsonb := public.coach_today('match');
  club uuid := public.club_event_current_club();
  candidate jsonb;
begin
  select pg_catalog.jsonb_build_object('team',m.team,'opponent',m.opponent,'venue',m.venue,
      'day',pg_catalog.to_char(m.starts_at at time zone 'Asia/Tbilisi','YYYY-MM-DD'),
      'time',pg_catalog.to_char(m.starts_at at time zone 'Asia/Tbilisi','HH24:MI'))
    || case when m.id::text = personal #>> '{items,0,id}' then pg_catalog.jsonb_build_object('id',m.id)
            else '{}'::jsonb end
    into candidate
    from public.matches m
    where m.club_id=club and m.lifecycle_status='published' and m.cancelled_at is null
      and m.starts_at>=pg_catalog.now() and not m.technical and m.goals_for is null and m.goals_against is null
    order by m.starts_at,m.id limit 1;
  return pg_catalog.jsonb_build_object('day',personal->'day','assigned',personal->'assigned',
    'items',case when candidate is null then '[]'::jsonb else pg_catalog.jsonb_build_array(candidate) end);
end
$$;
revoke all on function public.coach_today_club_match() from public,anon,authenticated,service_role;
grant execute on function public.coach_today_club_match() to authenticated;
do $guard$
begin
  if not exists (
    select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_club_match()')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club_match')=1
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and not p.prosecdef and p.provolatile='s' and not p.proretset and not p.proisstrict
      and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='a0ae7083f4976ff28ad6e146c7ff38164117c936adfc001a0f545e982f4055b1'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  ) then
    raise exception '0356 unexpected club match definition or execute privileges' using errcode='55000';
  end if;
end $guard$;
commit;
