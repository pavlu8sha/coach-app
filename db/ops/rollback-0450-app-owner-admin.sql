-- Откат 0450: ссылки для новых клубов снова выдает владелец клуба Kickstart (0446), админки в общем боте нет.
-- Выданные права super_admin остаются в реестре и ничего не дают. Сначала вернуть прежний web, затем этот файл.
-- 0485 (цвет чужого клуба) снимается вместе: без отдельного права она досталась бы владельцу Kickstart. После возврата 0450 применить 0485 еще раз.
drop function if exists public.app_club_color_set(uuid, text, bigint);
drop function if exists public.app_club_colors(uuid);
drop function if exists public.club_color_revision(uuid);
drop function if exists public.app_clubs();
drop function if exists public.app_owner_ok(bigint);
drop function if exists public.app_owner_me();
create or replace function owner_private.is_app_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_profile p where lower(p.bot_username) = 'kicksapp' and owner_private.is_owner(p.club_id))
$$;
revoke all on function owner_private.is_app_owner() from public, anon, authenticated, service_role;
