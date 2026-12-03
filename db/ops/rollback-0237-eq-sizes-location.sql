-- Откат 0237: убрать каталог размеров и функцию серверной локации.
-- Заказы, строки заказов, платежи и каталог цен не затрагиваются (на таблицу нет ссылок). Теряются только списки размеров.
begin;
drop function if exists eq_kit_sizes();
drop function if exists eq_sizes_save(text, text[]);
drop function if exists eq_size_assert(uuid, text, text);
drop function if exists eq_player_location(uuid);
drop table if exists equipment_sizes;
commit;
