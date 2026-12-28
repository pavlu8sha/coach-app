-- Откат 0472 (фото товара экипировки): только пока не загружено ни одного фото. Сначала вернуть веб без загрузки фото.
-- Если фото есть, откат отказывает: таблицу и загруженные файлы оставить. ID товаров (0405), цены, размеры и заказы не меняются.
do $$ begin
  set local lock_timeout = '5s';
  if to_regclass('public.equipment_product_photos') is not null then
    -- Дождаться незавершенной первой загрузки и не пустить новую до конца отката
    lock table public.equipment_catalog in share row exclusive mode;
    lock table public.equipment_product_photos in access exclusive mode;
    if exists (select 1 from public.equipment_product_photos) then
      raise exception '0472 rollback blocked: product photos exist' using errcode = '55000';
    end if;
  end if;
  drop trigger if exists equipment_product_photo_cleanup on public.equipment_catalog;
  drop function if exists public.equipment_product_photo_cleanup(), public.eq_product_photo_remove(uuid), public.eq_product_photo_set(uuid, text),
    public.eq_product_photos_get(uuid[]), public.eq_product_list(), public.eq_product_photo_lock(uuid), public.eq_product_jpeg(bytea),
    public.eq_product_active(uuid), public.eq_product_photo_club(boolean);
  drop table if exists public.equipment_product_photos;
end $$;
