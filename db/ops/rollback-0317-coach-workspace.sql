-- Roll back only the function installed by canonical 0317. No CASCADE.
begin;
do $rollback$
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_workspace') = 0 then return; end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_workspace') <> 1
     or not exists (
       select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_workspace(boolean)')
       and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.proconfig=array['search_path=""']
      and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.trainer_list(boolean)'))
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.pronargdefaults=1
      and p.proargnames=array['p_audit']
      and pg_catalog.pg_get_expr(p.proargdefaults,0)='false'
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex') =
          '3f33cc14811721f6339a15094a3e5c2276edb444dd663cee4639bd61ab0bd5df'
       and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and
          (a.grantor<>p.proowner or (a.grantee<>p.proowner and
            (a.grantee<>'authenticated'::pg_catalog.regrole::pg_catalog.oid or a.is_grantable))))) then
    raise exception '0317 rollback refuses an unrecognized coach_workspace definition or ACL' using errcode='55000';
  end if;
  drop function public.coach_workspace(boolean);
end $rollback$;
commit;
