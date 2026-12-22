-- #911 isolated scope: refuse a missing or drifted function; no legacy changes.
begin;
do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_squad(uuid,uuid)')
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='e0ba9e70a76d6250d6f341d85b1a8f1bdb346c27191d217bbe0a3c06e9aea784'
  ) then raise exception '0400 coach_squad missing or drifted' using errcode='55000'; end if;
end $guard$;
drop function public.coach_squad(uuid,uuid);
commit;
