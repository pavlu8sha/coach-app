-- Roll back the club summary only; 0318 personal dashboard and users' data remain unchanged.
begin;
do $rollback$
begin
  if not exists (select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club_match') then return; end if;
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
    raise exception '0356 rollback refuses unrecognized club match definition or grants' using errcode='55000';
  end if;
  drop function public.coach_today_club_match();
end $rollback$;
commit;
