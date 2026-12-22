-- #911 isolated scope: refuse a missing or drifted function; no legacy changes.
begin;
do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_squad(uuid,uuid)')
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='a70038efefd80a5dff11e2589323b01edaf7090fd4534b429a8cc9f6bdb132be'
  ) then raise exception '0400 coach_squad missing or drifted' using errcode='55000'; end if;
end $guard$;
drop function public.coach_squad(uuid,uuid);
commit;
