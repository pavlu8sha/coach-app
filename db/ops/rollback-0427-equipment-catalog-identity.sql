-- Roll back 0427 only. No identity or catalog row changes.
begin;
do $guard$
declare oid_ oid := pg_catalog.to_regprocedure('public.equipment_catalog_identity(uuid,uuid)');
begin
  if oid_ is null then
    if exists(select 1 from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='equipment_catalog_identity') then
      raise exception '0427 rollback unexpected signature' using errcode='55000';
    end if;
    return;
  end if;
  if pg_catalog.to_regclass('public.equipment_product_photos') is not null
    or not exists(select 1 from pg_catalog.pg_proc p where p.oid=oid_
       and p.proargnames=array['p_club','p_player'] and p.pronargdefaults=0
       and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
       and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='2bc7394654a867018b9936e0291dc9afb661f2453860a88b70f5b1d66e31c588') then
    raise exception '0427 rollback drift or photo dependency' using errcode='55000';
  end if;
end;
$guard$;
drop function if exists public.equipment_catalog_identity(uuid,uuid);
commit;
