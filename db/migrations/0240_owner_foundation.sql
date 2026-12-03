-- 0240 (#269, PR-A): основа полномочий Owner / Super Admin для будущего финансового кабинета.
-- Условия: docs/acceptance/owner-foundation-269-pr-a-2026-12-03.md (О1–О14). Тест: db/tests/rls_owner_foundation_test.sql.
--
-- Что создаётся:
--  * закрытая схема owner_private и реестр owner_private.grants (назначения; только добавление и отзыв, без удаления);
--  * owner_private.is_owner(club), owner_private.require_owner(club): серверная проверка «пользователь JWT владелец именно этого клуба»;
--  * public.owner_me(): вошедшему отдаёт его собственные клубы владельца (для будущего экрана);
--  * триггеры: охрана реестра (нет DELETE/TRUNCATE, UPDATE только как отзыв) и запись в существующий public.audit_log.
-- Чего нет: данных финансов, экранов, назначения реального владельца (seed), доступа для роли super_admin (она только хранится),
-- изменения RLS и прав существующих таблиц и функций.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), все объекты с квалификацией схемой, субъект только из public.current_user_id().
-- Права: у public, anon, authenticated, service_role нет ничего на схему, таблицу и внутренние функции; явные REVOKE не зависят от привилегий по умолчанию Supabase.
-- Назначение и отзыв владельца: только SQL владельца БД по шаблонам db/ops/owner-grant-template.sql и owner-revoke-template.sql.

create schema if not exists owner_private;
revoke all on schema owner_private from public, anon, authenticated, service_role;

create table if not exists owner_private.grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete restrict,
  role text not null check (role in ('owner', 'super_admin')),
  club_id uuid references public.clubs(id) on delete restrict,
  note text,
  granted_at timestamptz not null default now(),
  granted_by text not null default session_user,
  revoked_at timestamptz,
  revoked_by text,
  constraint grants_scope_check check ((role = 'owner' and club_id is not null) or (role = 'super_admin' and club_id is null)),
  constraint grants_revoked_check check ((revoked_at is null and revoked_by is null) or (revoked_at is not null and revoked_by is not null and revoked_at >= granted_at))
);
create unique index if not exists grants_owner_active_uq on owner_private.grants (user_id, club_id) where role = 'owner' and revoked_at is null;
create unique index if not exists grants_super_active_uq on owner_private.grants (user_id) where role = 'super_admin' and revoked_at is null;
create index if not exists grants_club_idx on owner_private.grants (club_id) where revoked_at is null;
alter table owner_private.grants enable row level security;
revoke all on owner_private.grants from public, anon, authenticated, service_role;

-- Охрана реестра: история не переписывается. Разрешён один переход: отзыв (revoked_at и revoked_by из пустых в заполненные).
create or replace function owner_private.grants_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'owner grants are append-only' using errcode = '55000';
  end if;
  if new.id is distinct from old.id or new.user_id is distinct from old.user_id or new.role is distinct from old.role
     or new.club_id is distinct from old.club_id or new.note is distinct from old.note or new.granted_at is distinct from old.granted_at
     or new.granted_by is distinct from old.granted_by or old.revoked_at is not null or old.revoked_by is not null
     or new.revoked_at is null then
    raise exception 'owner grants: only revocation is allowed' using errcode = '55000';
  end if;
  if new.revoked_by is null then
    raise exception 'owner grants: revoked_by is required' using errcode = '55000';
  end if;
  return new;
end $$;

create or replace function owner_private.grants_truncate_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'owner grants are append-only' using errcode = '55000';
end $$;

-- Журнал: существующий public.audit_log (второго журнала нет). actor_id пуст, если назначение делается из SQL Editor без входа в приложение.
create or replace function owner_private.grants_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (public.current_user_id(), 'owner_grant.insert', 'owner_grant', new.id, to_jsonb(new));
  else
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
      values (public.current_user_id(), 'owner_grant.revoke', 'owner_grant', new.id, to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end $$;

drop trigger if exists grants_guard on owner_private.grants;
create trigger grants_guard before update or delete on owner_private.grants for each row execute function owner_private.grants_guard();
drop trigger if exists grants_truncate_guard on owner_private.grants;
create trigger grants_truncate_guard before truncate on owner_private.grants for each statement execute function owner_private.grants_truncate_guard();
drop trigger if exists grants_audit on owner_private.grants;
create trigger grants_audit after insert or update on owner_private.grants for each row execute function owner_private.grants_audit();

-- Проверка: активное назначение owner именно на этот клуб у пользователя из JWT. Роль super_admin здесь не учитывается.
create or replace function owner_private.is_owner(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_club is not null and exists (
    select 1 from owner_private.grants g
    where g.user_id = public.current_user_id() and g.role = 'owner' and g.club_id = p_club and g.revoked_at is null
  )
$$;

-- Для серверных RPC: отказ, если пользователь не владелец этого клуба. Клуб передаёт серверный код, не клиент.
create or replace function owner_private.require_owner(p_club uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not owner_private.is_owner(p_club) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

-- Единственный публичный RPC PR-A: клубы, где вошедший пользователь владелец. Аргументов нет: ни пользователя, ни клуб указать нельзя.
create or replace function public.owner_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; c uuid[];
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select coalesce(array_agg(g.club_id order by g.club_id), '{}') into c
    from owner_private.grants g where g.user_id = uid and g.role = 'owner' and g.revoked_at is null;
  return jsonb_build_object('is_owner', coalesce(array_length(c, 1), 0) > 0, 'club_ids', to_jsonb(c));
end $$;

revoke all on function owner_private.grants_guard(), owner_private.grants_truncate_guard(), owner_private.grants_audit(),
  owner_private.is_owner(uuid), owner_private.require_owner(uuid) from public, anon, authenticated, service_role;
revoke all on function public.owner_me() from public, anon, authenticated, service_role;
grant execute on function public.owner_me() to authenticated;
