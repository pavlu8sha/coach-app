-- Откат 0357 (#1329): убирает загруженные фото товаров каталога экипировки и функции доступа к ним.
-- ВНИМАНИЕ: таблица equipment_product_photos стирается вместе с фото. Если фото нужны, сначала выгрузить: select club_id, kit, encode(image, 'base64') from public.equipment_product_photos;
-- Родительская витрина после отката показывает встроенные фото или заглушку; заказы, цены и размеры не меняются.
drop function if exists public.eq_photo_set(text, text);
drop function if exists public.eq_photo_remove(text);
drop function if exists public.eq_photo_list();
drop function if exists public.eq_photo_get(text);
drop table if exists public.equipment_product_photos;
