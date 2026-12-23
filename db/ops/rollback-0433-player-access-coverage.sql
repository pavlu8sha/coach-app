-- Remove only the exact 0433 coverage endpoint. Existing calendar, links and data are unchanged.
begin;
do $$
declare f oid := pg_catalog.to_regprocedure('public.player_access_coverage()');
begin
  if f is null then
    if exists (select from pg_catalog.pg_proc where pronamespace = 'public'::pg_catalog.regnamespace and proname = 'player_access_coverage') then
      raise exception '0433 rollback: unexpected player_access_coverage signature';
    end if;
    return;
  end if;
  if not exists (
    select from pg_catalog.pg_proc p where p.oid = f and p.prokind = 'f' and p.prosecdef
      and p.provolatile = 's' and p.proconfig = array['search_path=""'] and p.prorettype = 'jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''), 'UTF8')), 'hex') = '2a11514bf147aac07de0d0a54b733fdbcbc600936e2ad12ea87fb7ecee005911'
  ) then
    raise exception '0433 rollback: coverage definition differs from the migration';
  end if;
  drop function public.player_access_coverage();
end;
$$;
commit;
