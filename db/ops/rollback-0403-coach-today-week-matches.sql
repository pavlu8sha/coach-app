-- Remove only the weekly projection. 0318, 0356 and all operational data remain.
begin;
do $rollback$
begin
  if not exists (select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname in ('coach_today_week_start','coach_today_week_matches')) then return; end if;
  if not (
    exists (
      select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_week_start(timestamp with time zone)')
        and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
        and not p.prosecdef and p.provolatile='i' and p.proisstrict and not p.proretset
        and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.date'::pg_catalog.regtype
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='0f285870904ad159b2b46d92072a1a7de5cd5749159e4889775dfc6390f13a31'
        and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_week_start')=1
        and not pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
        and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
        and not exists (
          select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner)))
    )
    and exists (
      select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_week_matches(text)')
        and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
        and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
        and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='3c7d4feb522e6cbf3706617eb9d3b4d2e56f74adc78e8355fe3c8bfc0e1a8795'
        and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_week_matches')=1
        and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
        and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
        and not exists (
          select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
    )
  ) then
    raise exception '0403 rollback refuses unrecognized weekly match definition or grants' using errcode='55000';
  end if;
  drop function public.coach_today_week_matches(text);
  drop function public.coach_today_week_start(timestamptz);
end $rollback$;
commit;
