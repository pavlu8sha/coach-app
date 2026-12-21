-- 0357 (#1329): фото товара в каталоге экипировки, которое администратор загружает сам. Условия: docs/EQUIPMENT_PRODUCT_PHOTO_ACCEPTANCE.md (Ф1–Ф9).
-- Номер кандидатский (0355, 0356 заняты открытыми PR); перед слиянием сверить master.
-- Фото привязано к позиции каталога своего клуба (club_id + kit, как equipment_sizes), а не к глобальным ключам club_photos.
-- Таблица закрыта для всех клиентских ролей; работа через security definer-функции (search_path пустой, объекты public.*):
--  * eq_photo_set(k, photo): только администратор; позиция должна быть в каталоге клуба; base64 JPEG до 200 КБ без Exif; перезаписывает;
--  * eq_photo_remove(k): только администратор; удаляет фото позиции своего клуба (отсутствие фото не ошибка);
--  * eq_photo_list(): любой вошедший; позиции своего клуба с размером и временем, без байтов;
--  * eq_photo_get(k): любой вошедший; base64 фото позиции своего клуба или null.
-- Загрузка и удаление пишутся в audit_log без байтов. Откат: db/ops/rollback-0357-equipment-product-photos.sql (перед откатом выгрузить фото).
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
create table if not exists public.equipment_product_photos (
  club_id uuid not null references public.clubs(id) on delete cascade,
  kit text not null check (kit = btrim(kit) and kit <> ''),
  image bytea not null check (length(image) between 4 and 204800),
  size_bytes int not null check (size_bytes between 4 and 204800),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (club_id, kit)
);
alter table public.equipment_product_photos enable row level security;
revoke all on public.equipment_product_photos from public, anon, authenticated, service_role;

create or replace function public.eq_photo_set(k text, photo text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid; kk text := btrim(k); b bytea;
begin
  perform public.eq_assert_admin();
  c := public.club_event_current_club();
  if c is null then raise exception 'club not found' using errcode = 'P0002'; end if;
  if kk is null or kk = '' or not exists (select 1 from public.equipment_catalog where club_id = c and kit = kk) then
    raise exception 'kit not in catalog' using errcode = '22023';
  end if;
  if photo is null or btrim(photo) = '' then raise exception 'bad photo' using errcode = '22023'; end if;
  begin
    b := decode(photo, 'base64');
  exception when others then
    raise exception 'bad photo' using errcode = '22023';
  end;
  if length(b) < 4 or length(b) > 204800
     or get_byte(b, 0) <> 255 or get_byte(b, 1) <> 216 or get_byte(b, 2) <> 255
     or position('\x457869660000'::bytea in b) > 0 then
    raise exception 'bad photo' using errcode = '22023';
  end if;
  insert into public.equipment_product_photos (club_id, kit, image, size_bytes, updated_by, updated_at)
  values (c, kk, b, length(b), public.current_user_id(), now())
  on conflict (club_id, kit) do update set image = excluded.image, size_bytes = excluded.size_bytes, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into public.audit_log (actor_id, action, entity, after)
  values (public.current_user_id(), 'eq_photo_set', 'equipment_catalog', jsonb_build_object('kit', kk, 'size_bytes', length(b)));
end $$;

create or replace function public.eq_photo_remove(k text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid; kk text := btrim(k); n int;
begin
  perform public.eq_assert_admin();
  c := public.club_event_current_club();
  if c is null then raise exception 'club not found' using errcode = 'P0002'; end if;
  delete from public.equipment_product_photos where club_id = c and kit = kk;
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_log (actor_id, action, entity, after)
    values (public.current_user_id(), 'eq_photo_remove', 'equipment_catalog', jsonb_build_object('kit', kk));
  end if;
end $$;

create or replace function public.eq_photo_list() returns table(kit text, updated_at timestamptz, size_bytes int)
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  return query select p.kit, p.updated_at, p.size_bytes from public.equipment_product_photos p where p.club_id = c order by p.kit;
end $$;

create or replace function public.eq_photo_get(k text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare c uuid; b bytea;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  select p.image into b from public.equipment_product_photos p where p.club_id = c and p.kit = btrim(k);
  if b is null then return null; end if;
  return translate(encode(b, 'base64'), E'\n', '');
end $$;

revoke execute on function public.eq_photo_set(text, text), public.eq_photo_remove(text), public.eq_photo_list(), public.eq_photo_get(text) from public, anon, authenticated, service_role;
grant execute on function public.eq_photo_set(text, text), public.eq_photo_remove(text), public.eq_photo_list(), public.eq_photo_get(text) to authenticated;
