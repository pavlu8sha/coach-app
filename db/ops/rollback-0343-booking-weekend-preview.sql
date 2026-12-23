-- #556: only removes the canonical read-only preview; no operational data is changed.
begin;
do $rollback$
begin
  if not exists (select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace
      and proname='booking_weekend_preview') then
    return;
  end if;
  if not exists (
    select from pg_catalog.pg_proc p
    where p.oid=pg_catalog.to_regprocedure('public.booking_weekend_preview(uuid)')
      and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
      and p.pronargdefaults=0 and p.proargnames=array['p_club'] and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and not p.proisstrict and not p.proretset and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='9853c643d9631686890310f08714e7fd60e659a3c7aae674f002b8689c1d66a3'
      and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='booking_weekend_preview')=1
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  ) then
    raise exception '0343 rollback refuses unrecognized booking_weekend_preview' using errcode='55000';
  end if;
  drop function public.booking_weekend_preview(uuid);
end $rollback$;
commit;
