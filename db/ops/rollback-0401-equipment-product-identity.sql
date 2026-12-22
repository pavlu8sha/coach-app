-- Rollback 0401: remove only unused product identities. Never drop image data.
-- Once a photo or other dependent feature exists, rollback its dependencies first; preserve IDs in backup.
begin;
set local lock_timeout = '5s';
lock table public.equipment_catalog in share row exclusive mode;
do $$
begin
  if pg_catalog.to_regclass('public.equipment_product_photos') is not null then
    raise exception '0401 rollback blocked: product photo table exists';
  end if;
end;
$$;
drop trigger if exists equipment_product_identity_sync on public.equipment_catalog;
drop function if exists public.equipment_product_identity_sync() restrict;
drop table if exists public.equipment_products restrict;
commit;
