-- 0327 only adds a read-only projection. Refuse missing or drifted function.
begin;
do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_dues_home_branch()')
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='74c6fa3e1666b9ba2c3dabe1108917b290a6f0b550c500da8777503654fa80e7'
  ) then raise exception '0327 debt projection missing or drifted' using errcode='55000'; end if;
end $guard$;
drop function public.club_dues_home_branch();
commit;
