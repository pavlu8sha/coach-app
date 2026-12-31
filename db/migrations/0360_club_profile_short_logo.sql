-- 0360 (#1236 этап 1б): короткое название (приветствие выбора роли) и эмблема в паспорте клуба (0359).
-- Kickstart получает прежние «FC KickStart» и /img/club-logo.jpg, только если клуб в базе один и поля пусты.
-- club_profile() меняет набор столбцов, поэтому пересоздаётся (права выдаются заново). Условия: docs/CLUB_PASSPORT_ACCEPTANCE.md (Б1–Б4).
-- Откат: db/ops/rollback-0360-club-profile-short-logo.sql.

alter table public.club_profile add column if not exists short_title text check (btrim(short_title) <> '' and length(short_title) <= 40);
alter table public.club_profile add column if not exists logo_url text check (length(logo_url) <= 300
  and (logo_url ~ '^https://[^\s]+$' or logo_url ~ '^/img/[a-z0-9][a-z0-9-]{0,60}\.(jpg|png|svg)$'));

update public.club_profile p
   set short_title = coalesce(p.short_title, 'FC KickStart'), logo_url = coalesce(p.logo_url, '/img/club-logo.jpg')
 where (select count(*) from public.clubs) = 1
   and p.title = 'FC KickStart Tbilisi'
   and p.short_title is null and p.logo_url is null
   and not exists (select 1 from public.audit_log a where a.entity = 'club_profile' and a.entity_id = p.club_id);

drop function if exists public.club_profile();
create function public.club_profile()
returns table (club_id uuid, title text, short_title text, logo_url text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.club_id, p.title, p.short_title, p.logo_url, p.channel_url, p.admin_chat_url, p.installment_chat_url, p.branches, p.updated_at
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
  if exists (select 1 from jsonb_object_keys(p) k where k not in ('title', 'channel_url', 'admin_chat_url', 'installment_chat_url', 'branches', 'short_title', 'logo_url')) then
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
  if found and (old_row.title, old_row.channel_url, old_row.admin_chat_url, old_row.installment_chat_url, old_row.branches, old_row.short_title, old_row.logo_url)
     is not distinct from (v_title, urls[1], urls[2], urls[3], v_branches, v_short, v_logo) then
    return;
  end if;
  insert into public.club_profile as t (club_id, title, channel_url, admin_chat_url, installment_chat_url, branches, short_title, logo_url, updated_at, updated_by)
  values (c, v_title, urls[1], urls[2], urls[3], v_branches, v_short, v_logo, now(), public.current_user_id())
  on conflict (club_id) do update set title = excluded.title, channel_url = excluded.channel_url,
    admin_chat_url = excluded.admin_chat_url, installment_chat_url = excluded.installment_chat_url,
    branches = excluded.branches, short_title = excluded.short_title, logo_url = excluded.logo_url, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning t.* into new_row;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), case when old_row.club_id is null then 'create' else 'change' end, 'club_profile', c,
    case when old_row.club_id is null then null
      else jsonb_build_object('title', old_row.title, 'channel_url', old_row.channel_url, 'admin_chat_url', old_row.admin_chat_url,
        'installment_chat_url', old_row.installment_chat_url, 'branches', old_row.branches,
        'short_title', old_row.short_title, 'logo_url', old_row.logo_url) end,
    jsonb_build_object('title', new_row.title, 'channel_url', new_row.channel_url, 'admin_chat_url', new_row.admin_chat_url,
      'installment_chat_url', new_row.installment_chat_url, 'branches', new_row.branches,
      'short_title', new_row.short_title, 'logo_url', new_row.logo_url));
end $$;
revoke all on function public.club_profile_save(uuid, jsonb) from public, anon;
grant execute on function public.club_profile_save(uuid, jsonb) to authenticated;
