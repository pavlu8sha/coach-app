-- Откат 0449: контуры игроков и функции к ним удаляются, фото (player_photos) не трогаются и показываются со своим фоном.
-- Контур родитель может построить заново после повторного применения.
begin;
drop trigger if exists player_photo_mask_clear on public.player_photos;
drop function if exists public.player_photo_mask_clear();
drop function if exists public.public_card_photo_mask(text);
drop function if exists public.player_photo_mask_set(uuid, text, text);
drop function if exists public.player_photo_mask_get(uuid);
drop table if exists public.player_photo_masks;
commit;
