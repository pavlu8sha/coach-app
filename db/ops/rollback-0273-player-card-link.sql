-- Откат 0273: убирает публичные ссылки на карточки игроков и функции доступа. После отката все выданные ссылки перестают работать.
-- Таблица player_card_links стирается: выданные ссылки после повторного применения придётся создать заново.
drop function if exists public.public_player_card(text);
drop function if exists public.player_card_link_get(uuid);
drop function if exists public.player_card_link_create(uuid, jsonb);
drop function if exists public.player_card_link_set(uuid, jsonb);
drop function if exists public.player_card_link_revoke(uuid);
drop function if exists public.player_card_link_regen(uuid);
drop function if exists public.pcl_parent_ok(uuid);
drop function if exists public.pcl_new_token();
drop function if exists public.pcl_fields_ok(jsonb);
drop table if exists public.player_card_links;
