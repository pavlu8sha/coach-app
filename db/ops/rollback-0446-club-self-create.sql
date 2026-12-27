-- Откат 0446: создание клуба по ссылке исчезает. Созданные клубы и их владельцы остаются; журнал приглашений удаляется вместе с таблицей.
-- Вход в обоих ботах продолжает работать: без club_invite_ok функция tg-auth отвечает «Откройте приглашение клуба».
drop function if exists public.club_self_create(text, text, uuid, bigint, text, jsonb);
drop function if exists public.club_invite_ok(text);
drop function if exists public.club_invite_create(text);
drop function if exists public.club_invite_list();
drop function if exists public.club_invite_revoke(uuid);
drop function if exists owner_private.is_app_owner();
drop table if exists owner_private.club_invites;
