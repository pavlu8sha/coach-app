-- 0362 (#1236 этап 2, docs/SECOND_CLUB_BOTS_ACCEPTANCE.md С1–С3, Л2–Л4): клуб у каждого пользователя, код приглашения клуба,
-- выбор клуба при входе через бота. Решения Павла 21.12: одна база; @kicksapp только Kickstart, остальные клубы в общем боте;
-- один Telegram-аккаунт = один клуб; в общем боте клуб только по ссылке-приглашению.
-- Откат: db/ops/rollback-0362-club-invite-login.sql.

alter table public.club_profile add column if not exists invite_code text check (invite_code ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$');
create unique index if not exists club_profile_invite_code_key on public.club_profile (invite_code);

-- С1: пользователи без клуба получают клуб, только если клуб в базе один (иначе разбор вручную).
update public.users u set club_id = (select id from public.clubs)
 where u.club_id is null and (select count(*) from public.clubs) = 1;

drop function if exists public.club_profile();
create function public.club_profile()
returns table (club_id uuid, title text, short_title text, logo_url text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, bot_username text, time_zone text, invite_code text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.club_id, p.title, p.short_title, p.logo_url, p.channel_url, p.admin_chat_url, p.installment_chat_url, p.branches, p.bot_username, p.time_zone, p.invite_code, p.updated_at
  from public.club_profile p
  where p.club_id = public.club_event_current_club();
$$;
revoke all on function public.club_profile() from public, anon;
grant execute on function public.club_profile() to authenticated, service_role;

-- Тело club_profile_save из последнего определения (0361) + invite_code (ключа нет — значение прежнее).
create or replace function public.club_profile_save(expected_club uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.club_event_current_club();
  v_title text;
  v_short text;
  v_logo text;
  v_bot text;
  v_invite text;
  urls text[] := array[null, null, null];
  keys text[] := array['channel_url', 'admin_chat_url', 'installment_chat_url'];
  v_branches jsonb := '[]'::jsonb;
  b jsonb;
  bname text;
  bmap text;
  i int;
  old_row public.club_profile;
  new_row public.club_profile;
begin
  if public.is_admin() is not true or c is null or c is distinct from expected_club then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'bad profile' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_object_keys(p) k where k not in ('title', 'channel_url', 'admin_chat_url', 'installment_chat_url', 'branches', 'short_title', 'logo_url', 'bot_username', 'invite_code')) then
    raise exception 'bad profile: unknown field' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'title') is distinct from 'string' then raise exception 'bad title' using errcode = '22023'; end if;
  v_title := btrim(p ->> 'title');
  if v_title = '' or length(v_title) > 80 then raise exception 'bad title' using errcode = '22023'; end if;
  if p ? 'short_title' and jsonb_typeof(p -> 'short_title') <> 'null' then
    if jsonb_typeof(p -> 'short_title') <> 'string' then raise exception 'bad short_title' using errcode = '22023'; end if;
    v_short := nullif(btrim(p ->> 'short_title'), '');
    if length(v_short) > 40 then raise exception 'bad short_title' using errcode = '22023'; end if;
  end if;
  if p ? 'logo_url' and jsonb_typeof(p -> 'logo_url') <> 'null' then
    if jsonb_typeof(p -> 'logo_url') <> 'string' then raise exception 'bad logo_url' using errcode = '22023'; end if;
    v_logo := nullif(btrim(p ->> 'logo_url'), '');
    if v_logo is not null and (length(v_logo) > 300
       or not (v_logo ~ '^https://[^\s]+$' or v_logo ~ '^/img/[a-z0-9][a-z0-9-]{0,60}\.(jpg|png|svg)$')) then
      raise exception 'bad logo_url' using errcode = '22023';
    end if;
  end if;
  if p ? 'bot_username' and jsonb_typeof(p -> 'bot_username') <> 'null' then
    if jsonb_typeof(p -> 'bot_username') <> 'string' then raise exception 'bad bot_username' using errcode = '22023'; end if;
    v_bot := nullif(regexp_replace(btrim(p ->> 'bot_username'), '^@', ''), '');
    if v_bot is not null and v_bot !~ '^[A-Za-z][A-Za-z0-9_]{3,31}$' then raise exception 'bad bot_username' using errcode = '22023'; end if;
  end if;
  if p ? 'invite_code' and jsonb_typeof(p -> 'invite_code') <> 'null' then
    if jsonb_typeof(p -> 'invite_code') <> 'string' then raise exception 'bad invite_code' using errcode = '22023'; end if;
    v_invite := nullif(lower(btrim(p ->> 'invite_code')), '');
    if v_invite is not null and v_invite !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' then raise exception 'bad invite_code' using errcode = '22023'; end if;
    if v_invite is not null and exists (select 1 from public.club_profile q where q.invite_code = v_invite and q.club_id <> c) then
      raise exception 'invite_code taken' using errcode = '23505';
    end if;
  end if;
  for i in 1..3 loop
    if p ? keys[i] and jsonb_typeof(p -> keys[i]) <> 'null' then
      if jsonb_typeof(p -> keys[i]) <> 'string' then raise exception 'bad %', keys[i] using errcode = '22023'; end if;
      urls[i] := nullif(btrim(p ->> keys[i]), '');
      if urls[i] is not null and (urls[i] !~ '^https://[^\s]+$' or length(urls[i]) > 300) then
        raise exception 'bad %', keys[i] using errcode = '22023';
      end if;
    end if;
  end loop;
  if p ? 'branches' and jsonb_typeof(p -> 'branches') <> 'null' then
    if jsonb_typeof(p -> 'branches') <> 'array' or jsonb_array_length(p -> 'branches') > 20 then
      raise exception 'bad branches' using errcode = '22023';
    end if;
    for b in select * from jsonb_array_elements(p -> 'branches') loop
      if jsonb_typeof(b) <> 'object' or jsonb_typeof(b -> 'name') is distinct from 'string'
         or exists (select 1 from jsonb_object_keys(b) k where k not in ('name', 'map')) then
        raise exception 'bad branches' using errcode = '22023';
      end if;
      bname := btrim(b ->> 'name');
      if bname = '' or length(bname) > 60 then raise exception 'bad branches' using errcode = '22023'; end if;
      bmap := null;
      if b ? 'map' and jsonb_typeof(b -> 'map') <> 'null' then
        if jsonb_typeof(b -> 'map') <> 'string' then raise exception 'bad branches' using errcode = '22023'; end if;
        bmap := nullif(btrim(b ->> 'map'), '');
        if bmap is not null and (bmap !~ '^https://[^\s]+$' or length(bmap) > 300) then
          raise exception 'bad branches' using errcode = '22023';
        end if;
      end if;
      v_branches := v_branches || jsonb_build_array(jsonb_build_object('name', bname, 'map', bmap));
    end loop;
  end if;

  select * into old_row from public.club_profile where club_id = c for update;
  -- Приложение без поля бота (версия до 0361) не стирает его: ключа нет — значение прежнее; null — очистить.
  if not (p ? 'bot_username') then v_bot := old_row.bot_username; end if;
  if not (p ? 'invite_code') then v_invite := old_row.invite_code; end if;
  if found and (old_row.title, old_row.channel_url, old_row.admin_chat_url, old_row.installment_chat_url, old_row.branches, old_row.short_title, old_row.logo_url, old_row.bot_username, old_row.invite_code)
     is not distinct from (v_title, urls[1], urls[2], urls[3], v_branches, v_short, v_logo, v_bot, v_invite) then
    return;
  end if;
  insert into public.club_profile as t (club_id, title, channel_url, admin_chat_url, installment_chat_url, branches, short_title, logo_url, bot_username, invite_code, updated_at, updated_by)
  values (c, v_title, urls[1], urls[2], urls[3], v_branches, v_short, v_logo, v_bot, v_invite, now(), public.current_user_id())
  on conflict (club_id) do update set title = excluded.title, channel_url = excluded.channel_url,
    admin_chat_url = excluded.admin_chat_url, installment_chat_url = excluded.installment_chat_url,
    branches = excluded.branches, short_title = excluded.short_title, logo_url = excluded.logo_url, bot_username = excluded.bot_username, invite_code = excluded.invite_code, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning t.* into new_row;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), case when old_row.club_id is null then 'create' else 'change' end, 'club_profile', c,
    case when old_row.club_id is null then null
      else jsonb_build_object('title', old_row.title, 'channel_url', old_row.channel_url, 'admin_chat_url', old_row.admin_chat_url,
        'installment_chat_url', old_row.installment_chat_url, 'branches', old_row.branches,
        'short_title', old_row.short_title, 'logo_url', old_row.logo_url, 'bot_username', old_row.bot_username, 'invite_code', old_row.invite_code) end,
    jsonb_build_object('title', new_row.title, 'channel_url', new_row.channel_url, 'admin_chat_url', new_row.admin_chat_url,
      'installment_chat_url', new_row.installment_chat_url, 'branches', new_row.branches,
      'short_title', new_row.short_title, 'logo_url', new_row.logo_url, 'bot_username', new_row.bot_username, 'invite_code', new_row.invite_code));
end $$;
revoke all on function public.club_profile_save(uuid, jsonb) from public, anon;
grant execute on function public.club_profile_save(uuid, jsonb) to authenticated;

-- Л2–Л4: клуб при входе через бота p_bot (имя бота, чья подпись initData подошла).
--  * человек уже есть (p_user_club не null): вход разрешён, если этот бот обслуживает его клуб; иначе other_club;
--  * новый человек: бот одного клуба — этот клуб; общий бот — клуб по start_param 'club_<код>' среди клубов этого бота;
--    иначе no_club_invite. Бот без клубов в паспортах — unknown_bot.
create or replace function public.auth_login_club(p_bot text, p_start text, p_user_club uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  b text := lower(regexp_replace(btrim(coalesce(p_bot, '')), '^@', ''));
  n int;
  c uuid;
  code text;
begin
  select count(*) into n from public.club_profile p where lower(p.bot_username) = b;
  if b = '' or n = 0 then return jsonb_build_object('error', 'unknown_bot'); end if;
  if p_user_club is not null then
    if exists (select 1 from public.club_profile p where p.club_id = p_user_club and lower(p.bot_username) = b) then
      return jsonb_build_object('club', p_user_club);
    end if;
    return jsonb_build_object('error', 'other_club');
  end if;
  if n = 1 then
    select p.club_id into c from public.club_profile p where lower(p.bot_username) = b;
    return jsonb_build_object('club', c);
  end if;
  code := substring(coalesce(p_start, '') from '^club_([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$');
  if code is not null then
    select p.club_id into c from public.club_profile p where p.invite_code = code and lower(p.bot_username) = b;
    if c is not null then return jsonb_build_object('club', c); end if;
  end if;
  return jsonb_build_object('error', 'no_club_invite');
end $$;
revoke all on function public.auth_login_club(text, text, uuid) from public, anon, authenticated;
grant execute on function public.auth_login_club(text, text, uuid) to service_role;

-- Н1: бот клуба получателя для рассылки (tg-notify отправляет от этого бота; Telegram пишет человеку только из бота,
-- который он запустил). null — у клуба получателя бот не задан: сообщение не уходит от чужого бота.
create or replace function public.notify_bots(p_tg bigint[])
returns table (telegram_id bigint, bot_username text)
language sql stable security definer set search_path = '' as $$
  select u.telegram_id, p.bot_username
  from public.users u left join public.club_profile p on p.club_id = u.club_id
  where u.telegram_id = any(p_tg);
$$;
revoke all on function public.notify_bots(bigint[]) from public, anon, authenticated;
grant execute on function public.notify_bots(bigint[]) to service_role;

-- Н3: паспорт для текстов бота. Бот одного клуба — его клуб; общий бот — клуб человека (если этот бот обслуживает его клуб),
-- иначе клуб по коду из /start club_<код> среди клубов этого бота; иначе пусто (нейтральные тексты).
create or replace function public.bot_club_profile(p_bot text, p_tg bigint, p_start text)
returns table (club_id uuid, title text, short_title text, logo_url text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, bot_username text, time_zone text, invite_code text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  b text := lower(regexp_replace(btrim(coalesce(p_bot, '')), '^@', ''));
  n int;
  c uuid;
  code text;
begin
  select count(*) into n from public.club_profile p where lower(p.bot_username) = b;
  if b = '' or n = 0 then return; end if;
  if n = 1 then
    select p.club_id into c from public.club_profile p where lower(p.bot_username) = b;
  else
    select u.club_id into c from public.users u
      join public.club_profile p on p.club_id = u.club_id and lower(p.bot_username) = b
     where u.telegram_id = p_tg;
    if c is null then
      code := substring(coalesce(p_start, '') from '^club_([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$');
      if code is not null then
        select p.club_id into c from public.club_profile p where p.invite_code = code and lower(p.bot_username) = b;
      end if;
    end if;
  end if;
  if c is null then return; end if;
  return query select p.club_id, p.title, p.short_title, p.logo_url, p.channel_url, p.admin_chat_url, p.installment_chat_url,
    p.branches, p.bot_username, p.time_zone, p.invite_code, p.updated_at
    from public.club_profile p where p.club_id = c;
end $$;
revoke all on function public.bot_club_profile(text, bigint, text) from public, anon, authenticated;
grant execute on function public.bot_club_profile(text, bigint, text) to service_role;
