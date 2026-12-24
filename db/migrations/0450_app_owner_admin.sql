-- 0450 (#1236): админка владельца приложения. Условия: docs/APP_OWNER_ADMIN_ACCEPTANCE.md.
-- Нужны 0240, 0359, 0387, 0429, 0446. Право выдает db/ops/app-owner-grant-template.sql. Откат: db/ops/rollback-0450-app-owner-admin.sql.
set check_function_bodies = off;

-- П1, П3: было «владелец клуба с ботом Kickstart» (0446), стало отдельное право без клуба
create or replace function owner_private.is_app_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from owner_private.grants g
    where g.user_id = public.current_user_id() and g.role = 'super_admin' and g.club_id is null and g.revoked_at is null)
$$;

-- В3: приложение спрашивает один раз при запуске; ответ только про самого вошедшего
create or replace function public.app_owner_me() returns boolean
language sql stable security definer set search_path = '' as $$ select owner_private.is_app_owner() $$;

-- В1: сервер входа спрашивает по Telegram-аккаунту из проверенной подписи
create or replace function public.app_owner_ok(p_telegram_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users u join owner_private.grants g on g.user_id = u.id
    where u.telegram_id = p_telegram_id and g.role = 'super_admin' and g.club_id is null and g.revoked_at is null)
$$;

-- К1, К2: только сводные числа и владельцы клубов
create or replace function public.app_clubs() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.club_id, 'title', p.title,
      'created_on', (c.created_at at time zone p.time_zone)::date,
      'owners', coalesce((select jsonb_agg(jsonb_build_object('name', u.display_name, 'username', u.telegram_username) order by g.granted_at, g.id)
        from owner_private.grants g join public.users u on u.id = g.user_id
        where g.club_id = p.club_id and g.role = 'owner' and g.revoked_at is null), '[]'::jsonb),
      'players', (select count(*) from public.players x where x.club_id = p.club_id and x.status = 'active'),
      'groups', (select count(*) from public.groups x where x.club_id = p.club_id),
      'last_training', (select (max(s.starts_at) at time zone p.time_zone)::date from public.sessions s join public.groups x on x.id = s.group_id
        where x.club_id = p.club_id and s.starts_at <= now() and exists (select 1 from public.attendance a where a.session_id = s.id))
    ) order by c.created_at desc, p.club_id)
    from public.club_profile p join public.clubs c on c.id = p.club_id), '[]'::jsonb);
end $$;

revoke all on function owner_private.is_app_owner(), public.app_owner_me(), public.app_owner_ok(bigint), public.app_clubs() from public, anon, authenticated, service_role;
grant execute on function public.app_owner_me(), public.app_clubs() to authenticated;
grant execute on function public.app_owner_ok(bigint) to service_role;
