-- Откат 0387 (#1236 этап 4). Выполнять только по решению Павла. Клубы, администраторов и версии согласия не удаляет
-- (на версии могут ссылаться согласия родителей).
set check_function_bodies = off;
drop function if exists public.club_create(text, text, text, text);
drop function if exists public.club_admin_grant(text, bigint);
drop function if exists public.club_group_add(text, text, text);
drop function if exists public.auth_shared_login_club(text, text, uuid);
drop function if exists public.shared_bot_club_profile(text, bigint, text);

CREATE OR REPLACE FUNCTION public.club_profile_save(expected_club uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION public.equipment_requirement()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select nullif(trim(value), '') from club_settings where key = 'equipment.required_text' and scope = '' limit 1),
    E'Тренировочный комплект FC Kickstart обязателен для всех воспитанников: клуб переходит на единую тренировочную экипировку.\nЕсли у ребёнка уже есть старая форма клуба, её можно использовать.'
  )
$function$;

CREATE OR REPLACE FUNCTION public.public_player_card(tok text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare l player_card_links; pl players; pr player_profiles; gname text; d date; res jsonb;
begin
  if tok is null or length(tok) < 24 or length(tok) > 200 then return null; end if;
  select * into l from player_card_links where token_hash = sha256(convert_to(tok, 'UTF8')) and revoked_at is null;
  if not found then return null; end if;
  select * into pl from players where id = l.player_id and status = 'active';
  if not found then return null; end if;
  if not exists (select 1 from player_guardians g where g.player_id = pl.id and parent_access_ok(g.user_id, pl.id)) then return null; end if;
  select * into pr from player_profiles where player_id = pl.id;
  select g.name into gname from groups g where g.id = pl.group_id;
  d := tbilisi_day(now());
  res := jsonb_build_object('theme', l.theme);
  if l.show_first_name and pr.first_name is not null then res := res || jsonb_build_object('first_name', pr.first_name); end if;
  if l.show_last_name and pr.last_name is not null then res := res || jsonb_build_object('last_name', pr.last_name); end if;
  if l.show_position and pr.primary_position is not null then res := res || jsonb_build_object('position', pr.primary_position); end if;
  if l.show_number and pr.jersey_number is not null and pr.jersey_team is not distinct from player_team_of(pl.id)
     and pr.jersey_season_start = current_season_start(d) then res := res || jsonb_build_object('number', pr.jersey_number); end if;
  if l.show_group and gname is not null then res := res || jsonb_build_object('group', gname); end if;
  if l.show_birth_year and pl.birth_date is not null then res := res || jsonb_build_object('birth_year', extract(year from pl.birth_date)::int); end if;
  return res;
end $function$;

reset check_function_bodies;
