-- 0432 rollback removes only the exact scoped additive API; legacy 0318/0356/0422 untouched.
begin;
do $guard$
begin
  if not exists(select 1 from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club') then return; end if;
  if not (exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_club(uuid,text)')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.proconfig=array['search_path=""']
      and p.pronargdefaults=0 and p.proargmodes is null and p.proowner=current_user::pg_catalog.regrole::pg_catalog.oid
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))
      and p.proargnames=array['p_club','p_block']
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='5bc87b27d66f5b37f614490cebf4588e5f0c483d200a5493e81a9b69f0670584'
      and (select count(*) from pg_catalog.pg_proc q where q.pronamespace='public'::pg_catalog.regnamespace and q.proname='coach_today_club')=1)) then
    raise exception '0432 rollback refuses definition or grant drift' using errcode='55000';
  end if;
end $guard$;
drop function if exists public.coach_today_club(uuid,text);
commit;
