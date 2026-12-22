-- 0387 #1236 этап 4: создание второго клуба и первого администратора, общий бот только по приглашению,
-- бот клуба не меняется из приложения при нескольких клубах, требование к форме и версии согласия по клубам
-- (docs/SECOND_CLUB_LAUNCH_ACCEPTANCE.md: К1–К4, К6–К7, Б1–Б3, Т2, Т5).
-- Тела club_profile_save, equipment_requirement и public_player_card взяты из текущих определений, правки помечены «0387».
-- Откат: db/ops/rollback-0387-second-club-launch.sql. Требует 0362, 0363, 0381.
set check_function_bodies = off;

-- К1–К3. Новый клуб с паспортом. Только владелец базы (SQL Editor) и ключ службы.
create or replace function public.club_create(p_title text, p_short text, p_bot text, p_invite text)
returns table (club_id uuid, invite_link text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_short text := nullif(btrim(coalesce(p_short, '')), '');
  v_bot text := regexp_replace(btrim(coalesce(p_bot, '')), '^@', '');
  v_code text := lower(btrim(coalesce(p_invite, '')));
  v_day date := public.tbilisi_day(now());
  v_src uuid;
  c uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('club_create', 0));
  if v_title = '' or length(v_title) > 80 then raise exception 'bad title' using errcode = '22023'; end if;
  if length(v_short) > 40 then raise exception 'bad short_title' using errcode = '22023'; end if;
  if v_bot !~ '^[A-Za-z][A-Za-z0-9_]{3,31}$' then raise exception 'bad bot_username' using errcode = '22023'; end if;
  if v_code !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' then raise exception 'bad invite_code' using errcode = '22023'; end if;
  -- решение Павла 21.12: kicksapp только у Kickstart
  if lower(v_bot) = 'kicksapp' then raise exception 'bot belongs to Kickstart' using errcode = '22023'; end if;
  if exists (select 1 from public.club_profile p where p.invite_code = v_code) then raise exception 'invite_code taken' using errcode = '23505'; end if;
  -- клуб без кода приглашения на этом боте после появления второго не смог бы принимать новых людей
  if exists (select 1 from public.club_profile p where lower(p.bot_username) = lower(v_bot) and p.invite_code is null) then
    raise exception 'bot is used by a club without invite_code' using errcode = '22023';
  end if;
  perform public.users_fill_single_club();
  if exists (select 1 from public.users u where u.club_id is null) then
    raise exception 'users without club: fill users.club_id first' using errcode = '55000';
  end if;
  if exists (select 1 from public.clubs x where not exists
      (select 1 from public.club_profile p where p.club_id = x.id and p.bot_username is not null)) then
    raise exception 'existing club has no profile or bot_username' using errcode = '55000';
  end if;
  select p.club_id into v_src from public.club_profile p where lower(p.bot_username) = 'kicksapp' order by p.club_id limit 1;
  insert into public.clubs (name) values (v_title) returning id into c;
  insert into public.club_profile (club_id, title, short_title, bot_username, invite_code, branches)
  values (c, v_title, v_short, v_bot, v_code, '[]'::jsonb);
  -- К7: без правила attendance_present отметки не сохраняются; новый клуб начинает с действующих правил баллов Kickstart и меняет их сам.
  insert into public.rules (club_id, code, version, points, explanation, active_from)
  select distinct on (r.code) c, r.code, 1, r.points, r.explanation, least(r.active_from, v_day)
    from public.rules r where r.club_id = v_src and r.active_from <= v_day and (r.active_to is null or r.active_to >= v_day)
   order by r.code, r.version desc;
  if not exists (select 1 from public.rules r where r.club_id = c and r.code = 'attendance_present') then
    raise exception 'source club has no rule attendance_present' using errcode = '55000';
  end if;
  insert into public.points_rule_versions (club_id, effective_from, params, comment)
  select c, v.effective_from, v.params, 'Начальные правила: как у Kickstart'
    from public.points_rule_versions v where v.club_id = v_src and v.effective_from <= v_day
   order by v.effective_from desc limit 1;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (null, 'create', 'club_profile', c, null, jsonb_build_object('title', v_title, 'bot_username', v_bot, 'invite_code', v_code));
  return query select c, 'https://t.me/' || v_bot || '?startapp=club_' || v_code;
end $$;
revoke all on function public.club_create(text, text, text, text) from public, anon, authenticated;
grant execute on function public.club_create(text, text, text, text) to service_role;

-- К4. Администратор клуба: человек уже вошёл по приглашению. Строку users заранее не создаём (tg-auth вернул бы identity_mismatch).
create or replace function public.club_admin_grant(p_invite text, p_telegram_id bigint)
returns table (user_id uuid, display_name text, club_title text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare c uuid; t text; u public.users;
begin
  select p.club_id, p.title into c, t from public.club_profile p where p.invite_code = lower(btrim(coalesce(p_invite, '')));
  if c is null then raise exception 'club not found' using errcode = 'P0002'; end if;
  select x.* into u from public.users x where x.telegram_id = p_telegram_id and x.club_id = c for update;
  if u.id is null then raise exception 'user not found in this club: open the invite link first' using errcode = 'P0002'; end if;
  if not u.is_admin then
    update public.users x set is_admin = true where x.id = u.id;
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (null, 'change', 'users', u.id, jsonb_build_object('is_admin', false), jsonb_build_object('is_admin', true, 'club_id', c));
  end if;
  return query select u.id, u.display_name, t;
end $$;
revoke all on function public.club_admin_grant(text, bigint) from public, anon, authenticated;
grant execute on function public.club_admin_grant(text, bigint) to service_role;

-- К6. Группа нового клуба: экрана создания групп в приложении нет. Повторный вызов обновляет площадку.
create or replace function public.club_group_add(p_invite text, p_name text, p_location text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c uuid; g uuid; v_name text := btrim(coalesce(p_name, '')); v_loc text := nullif(btrim(coalesce(p_location, '')), '');
begin
  perform pg_advisory_xact_lock(hashtextextended('club_create', 0));
  select p.club_id into c from public.club_profile p where p.invite_code = lower(btrim(coalesce(p_invite, '')));
  if c is null then raise exception 'club not found' using errcode = 'P0002'; end if;
  if v_name = '' or length(v_name) > 60 then raise exception 'bad group name' using errcode = '22023'; end if;
  select x.id into g from public.groups x where x.club_id = c and lower(x.name) = lower(v_name) order by x.id limit 1;
  if g is null then
    insert into public.groups (club_id, name, location) values (c, v_name, v_loc) returning id into g;
  else
    update public.groups x set location = v_loc where x.id = g and x.location is distinct from v_loc;
  end if;
  return g;
end $$;
revoke all on function public.club_group_add(text, text, text) from public, anon, authenticated;
grant execute on function public.club_group_add(text, text, text) to service_role;

-- Б1. Вход через общий бот: новому человеку нужен верный код приглашения, даже если клуб в боте один.
create or replace function public.auth_shared_login_club(p_bot text, p_start text, p_user_club uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user_club is null and not exists (
    select 1 from public.club_profile p
     where lower(p.bot_username) = lower(regexp_replace(btrim(coalesce(p_bot, '')), '^@', ''))
       and p.invite_code = substring(coalesce(p_start, '') from '^club_([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$')) then
    return jsonb_build_object('error', 'no_club_invite');
  end if;
  return public.auth_login_club(p_bot, p_start, p_user_club);
end $$;
revoke all on function public.auth_shared_login_club(text, text, uuid) from public, anon, authenticated;
grant execute on function public.auth_shared_login_club(text, text, uuid) to service_role;

-- Б2. Паспорт для текстов общего бота: клуб человека или клуб по коду, иначе пусто.
create or replace function public.shared_bot_club_profile(p_bot text, p_tg bigint, p_start text)
returns table (club_id uuid, title text, short_title text, logo_url text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, bot_username text, time_zone text, invite_code text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.* from public.bot_club_profile(p_bot, p_tg, p_start) b
   where exists (select 1 from public.users u where u.telegram_id = p_tg and u.club_id = b.club_id)
      or b.invite_code = substring(coalesce(p_start, '') from '^club_([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$')
$$;
revoke all on function public.shared_bot_club_profile(text, bigint, text) from public, anon, authenticated;
grant execute on function public.shared_bot_club_profile(text, bigint, text) to service_role;

-- Т2. Версии шаблона согласия для клубов без собственного текста (web/src/lib/consent.ts).
insert into public.consent_versions (version, active, coach_contacts) values
  ('club-2026-12-v1', true, true), ('club-2026-12-v1-en', true, true) on conflict (version) do nothing;

-- Б3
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
  -- 0387 (Б3): когда клубов несколько, бот клуба меняет только владелец базы: чужое имя бота закрыло бы вход новым людям другого клуба.
  if v_bot is distinct from old_row.bot_username and (select count(*) from public.clubs) > 1 then
    raise exception 'bot_username locked' using errcode = '42501';
  end if;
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

-- Т5
CREATE OR REPLACE FUNCTION public.equipment_requirement()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select nullif(trim(value), '') from club_settings where club_id = public.my_club() and key = 'equipment.required_text' and scope = '' limit 1),
-- 0387 (Т5): утверждённый текст Kickstart только его клубу; у другого клуба без своего текста — null (строки на экране нет)
    case when (select count(*) from clubs) = 1
           or exists (select 1 from club_profile p where p.club_id = public.my_club() and lower(p.bot_username) = 'kicksapp')
         then E'Тренировочный комплект FC Kickstart обязателен для всех воспитанников: клуб переходит на единую тренировочную экипировку.\nЕсли у ребёнка уже есть старая форма клуба, её можно использовать.' end
  )
$function$;

-- Т4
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
  -- 0387 (Т4): название клуба нужно странице только у других клубов (у Kickstart ответ прежний)
  select coalesce(p.short_title, p.title) into gname from club_profile p where p.club_id = pl.club_id and lower(coalesce(p.bot_username, '')) <> 'kicksapp';
  if gname is not null then res := res || jsonb_build_object('club', gname); end if;
  return res;
end $function$;

-- Экран «Родители» (0355): прежняя версия отказывала всем, как только клубов в базе больше одного. Без 0355 шаг пропускается.
do $roster$ begin
  if to_regprocedure('public.parents_roster_snapshot()') is not null then
    execute $body$create or replace function public.parents_roster_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $f$
declare
  uid uuid := public.current_user_id();
  cid uuid;
  result jsonb;
begin
  if uid is null or not coalesce(public.is_admin(),false) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  select u.club_id into cid from public.users u where u.id=uid and u.is_admin;
  -- 0387: клубов может быть несколько, список ограничен клубом администратора
  if cid is null or not exists (select 1 from public.clubs c where c.id=cid) then
    raise exception 'club scope not confirmed' using errcode='42501';
  end if;

  with cp as (
    select p.id,p.full_name,p.group_id,p.status from public.players p where p.club_id=cid
  ), gu as (
    select distinct g.user_id,g.player_id from public.player_guardians g
      join cp p on p.id=g.player_id join public.users u on u.id=g.user_id
      where u.club_id=cid or u.club_id is null
  ), rq as (
    select distinct r.user_id,r.player_id from public.link_requests r
      join cp p on p.id=r.player_id join public.users u on u.id=r.user_id
      where r.status='pending' and (u.club_id=cid or u.club_id is null)
  ), valid_gu as (
    select g.user_id,g.player_id from gu g where public.parent_access_ok(g.user_id,g.player_id)
  ), known as (
    select u.id,u.display_name,u.telegram_id::text as telegram_id,u.chosen_role,u.is_admin
      from public.users u where not u.is_admin and u.club_id=cid
        and (u.chosen_role='parent' or exists(select 1 from valid_gu g where g.user_id=u.id)
          or exists(select 1 from rq r where r.user_id=u.id))
  ), unknown as (
    select u.id,u.display_name,u.telegram_id::text as telegram_id,u.chosen_role,u.is_admin,
      (select count(*) from valid_gu g where g.user_id=u.id) as linked_count,
      (select count(*) from rq r where r.user_id=u.id) as pending_count
      from public.users u where not u.is_admin and u.club_id is null
        -- 0387: родитель без клуба и без ребенка этого клуба виден, только пока клуб в базе один
        and ((u.chosen_role='parent' and (select count(*) from public.clubs)=1) or exists(select 1 from gu g where g.user_id=u.id)
          or exists(select 1 from rq r where r.user_id=u.id))
  ), scoped_gu as (
    select g.user_id,g.player_id from valid_gu g join known k on k.id=g.user_id
  ), scoped_rq as (
    select r.user_id,r.player_id from rq r join known k on k.id=r.user_id
  ), cg as (
    select id,name from public.groups where club_id=cid
  ), active_players as (
    select p.id,p.full_name,case when exists(select 1 from cg g where g.id=p.group_id) then p.group_id else null end as group_id
      from cp p where p.status='active'
  ), covered as (
    select distinct g.player_id from valid_gu g join active_players p on p.id=g.player_id
  )
  select jsonb_build_object(
    'actor_id',uid,'club_id',cid,
    'users',coalesce((select jsonb_agg(to_jsonb(k) order by k.id) from known k),'[]'::jsonb),
    'unknown_users',coalesce((select jsonb_agg(to_jsonb(u) order by u.id) from unknown u),'[]'::jsonb),
    'guards',coalesce((select jsonb_agg(to_jsonb(g) order by g.user_id,g.player_id) from scoped_gu g),'[]'::jsonb),
    'players',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from active_players p),'[]'::jsonb),
    'reqs',coalesce((select jsonb_agg(to_jsonb(r) order by r.user_id,r.player_id) from scoped_rq r),'[]'::jsonb),
    'groups',coalesce((select jsonb_agg(to_jsonb(g) order by g.id) from cg g),'[]'::jsonb),
    'covered_players',coalesce((select jsonb_agg(c.player_id order by c.player_id) from covered c),'[]'::jsonb)
  ) into result;
  return result;
end $f$;$body$;
  end if;
end $roster$;

reset check_function_bodies;
