-- Roll back only the verified 0318 read surface, after reverting its web client.
begin;
do $rollback$
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today')=0 then return; end if;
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
  )) then
    raise exception '0318 rollback refuses an unrecognized coach_today definition or ACL' using errcode='55000';
  end if;
  if exists(select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club_match') then
    raise exception 'Rollback 0356 before 0318' using errcode='55000';
  end if;
  drop function public.coach_today(text);
end $rollback$;
commit;
