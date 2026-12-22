-- 0361 (#1236 этап 1д): имя бота Telegram в паспорте клуба (ссылки t.me/<бот> на гостевой странице и в ссылке на сбор).
-- Kickstart получает прежнее имя kicksapp, только если клуб в базе один и поле пусто.
-- club_profile_save: ключа bot_username нет — значение остаётся (приложение до 0361 его не стирает), null — очистить.
-- Часовой пояс (решение Павла 21.12: свой пояс для клуба отложен): в паспорте явно записано Asia/Tbilisi, другое значение
-- база не примет, пока серверная логика (79 миграций) считает время по Тбилиси. Через club_profile_save не меняется.
-- Условия: docs/CLUB_PASSPORT_ACCEPTANCE.md (Д1–Д5). Откат: db/ops/rollback-0361-club-profile-bot.sql.

alter table public.club_profile add column if not exists bot_username text check (bot_username ~ '^[A-Za-z][A-Za-z0-9_]{3,31}$');
alter table public.club_profile add column if not exists time_zone text not null default 'Asia/Tbilisi'
  constraint club_profile_time_zone_tbilisi check (time_zone = 'Asia/Tbilisi');
comment on column public.club_profile.time_zone is 'Часовой пояс клуба. Пока только Asia/Tbilisi: серверная логика считает время по Тбилиси (#1236, #1109).';

update public.club_profile p
   set bot_username = 'kicksapp'
 where (select count(*) from public.clubs) = 1
   and p.title = 'FC KickStart Tbilisi'
   and p.bot_username is null
   and not exists (select 1 from public.audit_log a where a.entity = 'club_profile' and a.entity_id = p.club_id);

drop function if exists public.club_profile();
create function public.club_profile()
returns table (club_id uuid, title text, short_title text, logo_url text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, bot_username text, time_zone text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.club_id, p.title, p.short_title, p.logo_url, p.channel_url, p.admin_chat_url, p.installment_chat_url, p.branches, p.bot_username, p.time_zone, p.updated_at
  from public.club_profile p
  where p.club_id = public.club_event_current_club();
$$;
revoke all on function public.club_profile() from public, anon;
grant execute on function public.club_profile() to authenticated, service_role;

create or replace function public.club_profile_save(expected_club uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.club_event_current_club();
  v_title text;
  v_short text;
  v_logo text;
  v_bot text;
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
  if exists (select 1 from jsonb_object_keys(p) k where k not in ('title', 'channel_url', 'admin_chat_url', 'installment_chat_url', 'branches', 'short_title', 'logo_url', 'bot_username')) then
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
  if found and (old_row.title, old_row.channel_url, old_row.admin_chat_url, old_row.installment_chat_url, old_row.branches, old_row.short_title, old_row.logo_url, old_row.bot_username)
     is not distinct from (v_title, urls[1], urls[2], urls[3], v_branches, v_short, v_logo, v_bot) then
    return;
  end if;
  insert into public.club_profile as t (club_id, title, channel_url, admin_chat_url, installment_chat_url, branches, short_title, logo_url, bot_username, updated_at, updated_by)
  values (c, v_title, urls[1], urls[2], urls[3], v_branches, v_short, v_logo, v_bot, now(), public.current_user_id())
  on conflict (club_id) do update set title = excluded.title, channel_url = excluded.channel_url,
    admin_chat_url = excluded.admin_chat_url, installment_chat_url = excluded.installment_chat_url,
    branches = excluded.branches, short_title = excluded.short_title, logo_url = excluded.logo_url, bot_username = excluded.bot_username, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning t.* into new_row;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), case when old_row.club_id is null then 'create' else 'change' end, 'club_profile', c,
    case when old_row.club_id is null then null
      else jsonb_build_object('title', old_row.title, 'channel_url', old_row.channel_url, 'admin_chat_url', old_row.admin_chat_url,
        'installment_chat_url', old_row.installment_chat_url, 'branches', old_row.branches,
        'short_title', old_row.short_title, 'logo_url', old_row.logo_url, 'bot_username', old_row.bot_username) end,
    jsonb_build_object('title', new_row.title, 'channel_url', new_row.channel_url, 'admin_chat_url', new_row.admin_chat_url,
      'installment_chat_url', new_row.installment_chat_url, 'branches', new_row.branches,
      'short_title', new_row.short_title, 'logo_url', new_row.logo_url, 'bot_username', new_row.bot_username));
end $$;
revoke all on function public.club_profile_save(uuid, jsonb) from public, anon;
grant execute on function public.club_profile_save(uuid, jsonb) to authenticated;

-- Паспорт по имени бота (Д11): бот (служебная роль, без входа) не может читать club_profile() — у него нет пользователя
-- и club_event_current_club() даёт null. Бот узнаёт своё имя (getMe) и читает паспорт клуба, к которому привязан.
create or replace function public.club_profile_by_bot(p_bot text)
returns table (club_id uuid, title text, short_title text, logo_url text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, bot_username text, time_zone text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.club_id, p.title, p.short_title, p.logo_url, p.channel_url, p.admin_chat_url, p.installment_chat_url, p.branches, p.bot_username, p.time_zone, p.updated_at
  from public.club_profile p
  where p_bot is not null and lower(p.bot_username) = lower(regexp_replace(btrim(p_bot), '^@', ''))
    and (select count(*) from public.club_profile q where lower(q.bot_username) = lower(regexp_replace(btrim(p_bot), '^@', ''))) = 1;
$$;
revoke all on function public.club_profile_by_bot(text) from public, anon, authenticated;
grant execute on function public.club_profile_by_bot(text) to service_role;

-- Публичная страница сбора без входа (/camp/<имя>) ведёт в бота клуба, которому принадлежит сбор (Д4).
-- Тело из последнего определения (0247_definer_batch1); добавлено только camp.bot (имя бота из паспорта клуба сбора или null).
-- search_path функции не меняется: 0361 сохраняет ту конфигурацию, что была до неё (в проде пустой путь из 0247;
-- на базе без 0247 прежний путь public), иначе проверка отката 0247 видит чужое изменение.
create temp table m0361_camp_public_cfg as
  select proconfig from pg_catalog.pg_proc where oid = to_regprocedure('public.camp_public(text)');
create or replace function public.camp_public(sl text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.camps;
begin
  select * into c from public.camps where slug = lower(btrim(sl)) and active and ends_on >= (now() at time zone 'Asia/Tbilisi')::date;
  if not found then return null; end if;
  return jsonb_build_object(
    'camp', jsonb_build_object('name', c.name, 'location', c.location, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
      'booking_fee', c.booking_fee, 'booking_deadline', c.booking_deadline, 'full_payment_deadline', c.full_payment_deadline,
      'bot', (select p.bot_username from public.club_profile p where p.club_id = c.club_id)),
    'tariffs', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'price', t.price) order by t.price, t.name)
                           from public.camp_tariffs t where t.camp_id = c.id and t.active), '[]'::jsonb),
    'terms', coalesce((select periods from public.camp_cancel_terms where camp_id = c.id order by version desc limit 1), '[]'::jsonb),
    'seats_available', c.capacity is null or (select count(*) from public.camp_participants where camp_id = c.id and status = 'registered') < c.capacity);
end $$;
do $cfg$
declare c text[] := (select proconfig from m0361_camp_public_cfg); i int;
begin
  if c is not null and c is distinct from array['search_path=""'] then
    execute 'alter function public.camp_public(text) reset all';
    for i in 1 .. coalesce(array_length(c, 1), 0) loop
      execute format('alter function public.camp_public(text) set %s = %s', split_part(c[i], '=', 1), substr(c[i], position('=' in c[i]) + 1));
    end loop;
  end if;
end $cfg$;
drop table m0361_camp_public_cfg;
