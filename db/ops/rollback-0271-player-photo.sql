-- Откат 0271: убирает приватные фото игроков и функции доступа к ним.
-- ВНИМАНИЕ: таблица player_photos стирается вместе с фото. Если фото нужны, сначала выгрузить: select player_id, encode(image, 'base64') from public.player_photos;
drop function if exists public.player_photo_get(uuid);
drop function if exists public.player_photo_set(uuid, text);
drop function if exists public.player_photo_remove(uuid);
drop table if exists public.player_photos;
