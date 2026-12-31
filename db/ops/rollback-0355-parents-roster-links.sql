-- 0355 has no data/schema changes outside its one function. Refuse drift.
begin;
do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.parents_roster_snapshot()')
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='5910d9eedd880163329dabafe0b9900a913f8c7028e30b77809a6b320bb2b886'
  ) then raise exception '0355 snapshot missing or drifted' using errcode='55000'; end if;
end $guard$;
drop function public.parents_roster_snapshot();
commit;
