-- Откат 0237: убрать каталог размеров и функцию серверной локации.
-- Заказы, строки заказов, платежи и каталог цен не затрагиваются (на таблицу нет ссылок). Теряются только списки размеров.
-- Все имена квалифицированы схемой public: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
drop function if exists public.eq_kit_sizes();
drop function if exists public.eq_sizes_save(text, text[]);
drop function if exists public.eq_size_assert(uuid, text, text);
drop function if exists public.eq_player_location(uuid);
drop table if exists public.equipment_sizes;
commit;
