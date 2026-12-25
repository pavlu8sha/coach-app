-- Откат 0457: гость Kickstart снова не может создать свой клуб по ссылке (тело 0446). Уже созданные клубы и переходы остаются.
-- tg-auth откатывать не обязательно: без club_guest_can_move она отвечает прежним отказом.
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
revoke all on function public.club_self_create(text, text, uuid, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.club_self_create(text, text, uuid, bigint, text, jsonb) to service_role;
drop function if exists public.club_guest_can_move(bigint);
