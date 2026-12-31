-- Откат 0485 (#1643): цвет клуба снова меняет только администратор своего клуба (0385). Сохраненные цвета и журнал остаются.
-- Сначала вернуть прежний web, затем этот файл. Повтор безопасен.
begin;
set local lock_timeout = '5s';
drop function if exists public.app_club_color_set(uuid, text, bigint);
drop function if exists public.app_club_colors(uuid);
drop function if exists public.club_color_revision(uuid);
commit;
