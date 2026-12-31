-- Exact five 0240 helpers for a fresh isolated restore only. No seed, grants table DDL, finance or public RPC.
create function owner_private.grants_guard() returns trigger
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

create function owner_private.grants_truncate_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'owner grants are append-only' using errcode = '55000';
end $$;

-- Журнал: существующий public.audit_log (второго журнала нет). actor_id пуст, если назначение делается из SQL Editor без входа в приложение.
create function owner_private.grants_audit() returns trigger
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

create function owner_private.is_owner(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_club is not null and exists (
    select 1 from owner_private.grants g
    where g.user_id = public.current_user_id() and g.role = 'owner' and g.club_id = p_club and g.revoked_at is null
  )
$$;

-- Для серверных RPC: отказ, если пользователь не владелец этого клуба. Клуб передаёт серверный код, не клиент.
create function owner_private.require_owner(p_club uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not owner_private.is_owner(p_club) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

revoke all on function owner_private.grants_guard(), owner_private.grants_truncate_guard(), owner_private.grants_audit(),
  owner_private.is_owner(uuid), owner_private.require_owner(uuid) from public, anon, authenticated, service_role;
