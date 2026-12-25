-- 0457 (#1236): гость Kickstart без ролей и заявок создает свой клуб по одноразовой ссылке и переходит в него.
-- Условия: docs/CLUB_SELF_CREATE_ACCEPTANCE.md, раздел Г. Требует 0446. Повтор 0446 возвращает прежнее тело club_self_create: применить 0457 еще раз.
-- Существующие данные миграция не меняет. Откат: db/ops/rollback-0457-guest-to-own-club.sql.

-- Г2. Любая запись о человеке, кроме перечисленных, считается ролью или заявкой. Таблицы берутся из внешних ключей на users.
create or replace function public.club_guest_can_move(p_telegram_id bigint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  u public.users;
  r record;
  hit boolean;
begin
  select x.* into u from public.users x where x.telegram_id = p_telegram_id;
  if u.id is null or u.is_admin
     or not exists (select 1 from public.club_profile p where p.club_id = u.club_id and lower(p.bot_username) = 'kicksapp')
     or exists (select 1 from public.trials t where t.telegram_id = p_telegram_id) then
    return false;
  end if;
  for r in
    select n.nspname, k.relname, a.attname
      from pg_catalog.pg_constraint f
      join pg_catalog.pg_class k on k.oid = f.conrelid
      join pg_catalog.pg_namespace n on n.oid = k.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = f.conrelid and a.attnum = f.conkey[1]
     where f.contype = 'f' and f.confrelid = 'public.users'::pg_catalog.regclass
       and not (n.nspname = 'public' and k.relname in ('notification_prefs', 'notifications', 'audit_log'))
  loop
    execute pg_catalog.format('select exists (select 1 from %I.%I where %I = $1)', r.nspname, r.relname, r.attname) into hit using u.id;
    if hit then return false; end if;
  end loop;
  return true;
end $$;
revoke all on function public.club_guest_can_move(bigint) from public, anon, authenticated;
grant execute on function public.club_guest_can_move(bigint) to service_role;

create or replace function public.club_self_create(p_bot text, p_start text, p_user uuid, p_telegram_id bigint, p_name text, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i owner_private.club_invites;
  c uuid;
  had uuid;
  was uuid;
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
  -- 0457 Г5: гость Kickstart переходит в свой клуб только с подтверждением. Блокировка строки не дает параллельно добавить ему запрос или роль.
  if (p -> 'move') = 'true'::jsonb then
    select u.club_id into was from public.users u where u.id = p_user and u.telegram_id = p_telegram_id for update;
    if was is not null and not public.club_guest_can_move(p_telegram_id) then raise exception 'user has club' using errcode = '55000'; end if;
  end if;
  select k.club_id into c from public.club_create(p ->> 'title', p ->> 'short_title', p_bot, code) k;
  begin
    update public.club_profile q set currency = p ->> 'currency', time_zone = p ->> 'time_zone' where q.club_id = c;
  exception when check_violation then raise exception 'bad currency or time zone' using errcode = '22023';
  end;
  if was is not null then
    update public.users u set club_id = c, chosen_role = null, booking_info_seen_at = null where u.id = p_user;
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (p_user, 'change', 'users', p_user, jsonb_build_object('club_id', was), jsonb_build_object('club_id', c));
  end if;
  insert into public.users (id, telegram_id, display_name, club_id) values (p_user, p_telegram_id, p_name, c) on conflict do nothing;
  select u.club_id into had from public.users u where u.id = p_user and u.telegram_id = p_telegram_id;
  if had is distinct from c then raise exception 'user has club' using errcode = '55000'; end if;
  perform 1 from public.club_admin_grant(code, p_telegram_id);
  update owner_private.club_invites x set used_at = now(), club_id = c where x.id = i.id;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (p_user, 'change', 'club_invite', i.id, jsonb_build_object('used', false), jsonb_build_object('used', true, 'club_id', c));
  return c;
end $$;
revoke all on function public.club_self_create(text, text, uuid, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.club_self_create(text, text, uuid, bigint, text, jsonb) to service_role;
