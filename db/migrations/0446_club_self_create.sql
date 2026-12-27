-- 0446 (#1236): владелец сам создает клуб по одноразовой ссылке. Условия: docs/CLUB_SELF_CREATE_ACCEPTANCE.md.
-- Для работы нужны 0387, 0421, 0423, 0429 (вызываются по имени). Существующие функции не меняет. Откат: db/ops/rollback-0446-club-self-create.sql.
set check_function_bodies = off;

create table if not exists owner_private.club_invites (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique,
  note text check (length(note) <= 60),
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  used_at timestamptz,
  club_id uuid references public.clubs(id) on delete set null
);
alter table owner_private.club_invites enable row level security;
revoke all on owner_private.club_invites from public, anon, authenticated, service_role;

-- П1: владелец клуба с ботом Kickstart
create or replace function owner_private.is_app_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_profile p where lower(p.bot_username) = 'kicksapp' and owner_private.is_owner(p.club_id))
$$;

create or replace function public.club_invite_create(p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  r owner_private.club_invites;
begin
  if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(v_note) > 60 then raise exception 'bad note' using errcode = '22023'; end if;
  tok := substr(tok, 1, 12) || substr(tok, 45, 20);
  perform pg_advisory_xact_lock(hashtextextended('club_invites', 0));
  if (select count(*) from owner_private.club_invites i where i.used_at is null and i.revoked_at is null and i.expires_at > now()) >= 20 then
    raise exception 'too many invites' using errcode = '54000';
  end if;
  insert into owner_private.club_invites (token_hash, note, created_by, expires_at)
  values (sha256(convert_to(tok, 'UTF8')), v_note, public.current_user_id(), now() + interval '14 days') returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'create', 'club_invite', r.id, null, jsonb_build_object('note', v_note, 'expires_at', r.expires_at));
  return jsonb_build_object('id', r.id, 'token', tok, 'expires_at', r.expires_at);
end $$;

create or replace function public.club_invite_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'note', i.note, 'created_at', i.created_at, 'expires_at', i.expires_at, 'used_at', i.used_at,
      'club', (select p.title from public.club_profile p where p.club_id = i.club_id),
      'state', case when i.used_at is not null then 'used' when i.revoked_at is not null then 'revoked' when i.expires_at <= now() then 'expired' else 'active' end)
      order by i.created_at desc, i.id)
    from (select * from owner_private.club_invites x order by x.created_at desc limit 100) i), '[]'::jsonb);
end $$;

create or replace function public.club_invite_revoke(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r owner_private.club_invites;
begin
  if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from owner_private.club_invites i where i.id = p_id for update;
  if r.id is null then raise exception 'invite not found' using errcode = 'P0002'; end if;
  if r.used_at is not null then raise exception 'invite used' using errcode = '55000'; end if;
  if r.revoked_at is not null then return; end if;
  update owner_private.club_invites i set revoked_at = now() where i.id = p_id;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'change', 'club_invite', p_id, jsonb_build_object('revoked', false), jsonb_build_object('revoked', true));
end $$;

-- К4: годится ли параметр запуска new_<ссылка>; ничего не меняет
create or replace function public.club_invite_ok(p_start text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from owner_private.club_invites i
    where i.token_hash = sha256(convert_to(substring(coalesce(p_start, '') from '^new_([0-9a-f]{32})$'), 'UTF8'))
      and i.used_at is null and i.revoked_at is null and i.expires_at > now())
$$;

-- К2: клуб, его владелец и отметка ссылки одной транзакцией. Подпись Telegram, имя бота и telegram_id проверила tg-auth.
create or replace function public.club_self_create(p_bot text, p_start text, p_user uuid, p_telegram_id bigint, p_name text, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i owner_private.club_invites;
  c uuid;
  had uuid;
  code text := 'c' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 9);
begin
  select * into i from owner_private.club_invites x
   where x.token_hash = sha256(convert_to(substring(coalesce(p_start, '') from '^new_([0-9a-f]{32})$'), 'UTF8')) for update;
  if i.id is null or i.used_at is not null or i.revoked_at is not null or i.expires_at <= now() then
    raise exception 'club link inactive' using errcode = 'P0002';
  end if;
  if p_user is null or p_telegram_id is null then raise exception 'bad user' using errcode = '22023'; end if;
  if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(p -> 'title') is distinct from 'string'
     or coalesce(jsonb_typeof(p -> 'short_title'), 'null') not in ('string', 'null')
     or jsonb_typeof(p -> 'currency') is distinct from 'string' or jsonb_typeof(p -> 'time_zone') is distinct from 'string' then
    raise exception 'bad club' using errcode = '22023';
  end if;
  select k.club_id into c from public.club_create(p ->> 'title', p ->> 'short_title', p_bot, code) k;
  begin
    update public.club_profile q set currency = p ->> 'currency', time_zone = p ->> 'time_zone' where q.club_id = c;
  exception when check_violation then raise exception 'bad currency or time zone' using errcode = '22023';
  end;
  insert into public.users (id, telegram_id, display_name, club_id) values (p_user, p_telegram_id, p_name, c) on conflict do nothing;
  select u.club_id into had from public.users u where u.id = p_user and u.telegram_id = p_telegram_id;
  if had is distinct from c then raise exception 'user has club' using errcode = '55000'; end if;
  perform 1 from public.club_admin_grant(code, p_telegram_id);
  update owner_private.club_invites x set used_at = now(), club_id = c where x.id = i.id;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (p_user, 'change', 'club_invite', i.id, jsonb_build_object('used', false), jsonb_build_object('used', true, 'club_id', c));
  return c;
end $$;

revoke all on function owner_private.is_app_owner(), public.club_invite_create(text), public.club_invite_list(), public.club_invite_revoke(uuid),
  public.club_invite_ok(text), public.club_self_create(text, text, uuid, bigint, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.club_invite_create(text), public.club_invite_list(), public.club_invite_revoke(uuid) to authenticated;
grant execute on function public.club_invite_ok(text), public.club_self_create(text, text, uuid, bigint, text, jsonb) to service_role;
