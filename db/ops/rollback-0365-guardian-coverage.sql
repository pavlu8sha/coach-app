-- Remove only the exact 0365 coverage endpoint. Existing calendar, links and data are unchanged.
begin;
do $$
declare f oid := pg_catalog.to_regprocedure('public.guardian_coverage()');
begin
  if f is null then
    if exists (select from pg_catalog.pg_proc where pronamespace = 'public'::pg_catalog.regnamespace and proname = 'guardian_coverage') then
      raise exception '0365 rollback: unexpected guardian_coverage signature';
    end if;
    return;
  end if;
  if not exists (
    select from pg_catalog.pg_proc p where p.oid = f and p.prokind = 'f' and p.prosecdef
      and p.provolatile = 's' and p.proconfig = array['search_path=""'] and p.prorettype = 'jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''), 'UTF8')), 'hex') = '63a9193c5995c977ed47b96b4e3505c9c564ac033817b5fa6e0d05ff50f20bbc'
  ) then
    raise exception '0365 rollback: coverage definition differs from the migration';
  end if;
  drop function public.guardian_coverage();
end;
$$;
commit;
