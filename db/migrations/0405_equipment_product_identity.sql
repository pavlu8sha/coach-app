-- 0405 (#1329): stable catalog product identity, foundation only.
-- Legacy kit is an immutable lookup key, not a rename API; one product may have several dated prices.
-- No legacy row, permission, order, size, money or image is changed.
begin;
set local lock_timeout = '5s';
lock table public.equipment_catalog in share row exclusive mode;

create table public.equipment_products (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  catalog_key text not null,
  constraint equipment_products_club_key_unique unique (club_id, catalog_key),
  constraint equipment_products_club_id_unique unique (club_id, id)
);
alter table public.equipment_products enable row level security;
revoke all on table public.equipment_products from public, anon, authenticated, service_role;

-- Do not trim or normalize historical keys; keep the exact existing catalog identity.
insert into public.equipment_products (club_id, catalog_key)
select distinct c.club_id, c.kit
from public.equipment_catalog c
on conflict (club_id, catalog_key) do nothing;

create function public.equipment_product_identity_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.equipment_products (club_id, catalog_key)
  values (new.club_id, new.kit)
  on conflict (club_id, catalog_key) do nothing;
  return new;
end;
$$;
revoke all on function public.equipment_product_identity_sync()
  from public, anon, authenticated, service_role;
create trigger equipment_product_identity_sync
after insert or update of club_id, kit on public.equipment_catalog
for each row execute function public.equipment_product_identity_sync();

-- Backup gate before photo release: restore an encrypted synthetic dump in isolation and
-- compare the exact sorted (club_id,id,catalog_key) mapping and ACL, not only row counts.
-- A pre-0405 backup cannot recover UUIDs once photos reference them.
-- No user-facing API yet. The future photo RPC resolves exact price-row identity within
-- the caller's verified club and stores the product UUID; never accepts text as photo identity.
commit;
