-- 0359 (#1236 этап 1а): паспорт клуба. Название, канал, чат администратора, контакт рассрочки и филиалы
-- берутся из данных клуба, а не из кода (раньше web/src/lib/clubInfo.ts). Условия: docs/CLUB_PASSPORT_ACCEPTANCE.md.
-- Kickstart заполняется ровно прежними значениями, только если клуб в базе один. Новая пустая установка
-- и база с несколькими клубами значений Kickstart не получают. Повторный запуск не меняет сохранённый паспорт.
-- Чтение только через club_profile() (клуб вошедшего, без «первого клуба»), запись только через club_profile_save().
-- Откат: db/ops/rollback-0359-club-profile.sql.

create table if not exists public.club_profile (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  title text not null check (btrim(title) <> '' and length(title) <= 80),
  channel_url text check (channel_url ~ '^https://' and length(channel_url) <= 300),
  admin_chat_url text check (admin_chat_url ~ '^https://' and length(admin_chat_url) <= 300),
  installment_chat_url text check (installment_chat_url ~ '^https://' and length(installment_chat_url) <= 300),
  branches jsonb not null default '[]'::jsonb check (jsonb_typeof(branches) = 'array' and jsonb_array_length(branches) <= 20),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete set null
);
alter table public.club_profile enable row level security;
revoke all on public.club_profile from public, anon, authenticated;
grant all on public.club_profile to service_role;

insert into public.club_profile (club_id, title, channel_url, admin_chat_url, installment_chat_url, branches)
select c.id, 'FC KickStart Tbilisi', 'https://t.me/fc_kickstart_tbs', 'https://t.me/fc_kickstart_tbs_admin', 'https://t.me/coach_siordia',
  '[{"name":"Red Garden","map":"https://www.google.com/maps?q=41.724328,44.755409"},
    {"name":"Ortachala","map":"https://maps.app.goo.gl/o1VdhsCw8cdAWUq4A"},
    {"name":"Isani","map":"https://maps.app.goo.gl/cSQRGNk3Ug1UBedx8"}]'::jsonb
from public.clubs c
-- Только явно опознанный Kickstart: единственный клуб, в названии которого есть «KickStart» (регистр, пробелы, дефисы не важны).
-- Единственный клуб с другим названием паспорт не получает: значения Kickstart не копируются чужому клубу (ревью #1344).
where (select count(*) from public.clubs) = 1
  and regexp_replace(lower(c.name), '[^a-z]', '', 'g') like '%kickstart%'
on conflict (club_id) do nothing;

-- #club-profile-read: паспорт клуба вошедшего пользователя (users.club_id, иначе единственный клуб; иначе пусто).
create or replace function public.club_profile()
returns table (club_id uuid, title text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.club_id, p.title, p.channel_url, p.admin_chat_url, p.installment_chat_url, p.branches, p.updated_at
  from public.club_profile p
  where p.club_id = public.club_event_current_club();
$$;
revoke all on function public.club_profile() from public, anon;
grant execute on function public.club_profile() to authenticated, service_role;

-- #club-profile-save: только администратор своего клуба; клуб из сессии, expected_club защищает от устаревшего экрана.
-- Поля: title (обязательно), channel_url, admin_chat_url, installment_chat_url (https:// или пусто), branches [{name, map}].
create or replace function public.club_profile_save(expected_club uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.club_event_current_club();
  v_title text;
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
  if exists (select 1 from jsonb_object_keys(p) k where k not in ('title', 'channel_url', 'admin_chat_url', 'installment_chat_url', 'branches')) then
    raise exception 'bad profile: unknown field' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'title') is distinct from 'string' then raise exception 'bad title' using errcode = '22023'; end if;
  v_title := btrim(p ->> 'title');
  if v_title = '' or length(v_title) > 80 then raise exception 'bad title' using errcode = '22023'; end if;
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
  if found and (old_row.title, old_row.channel_url, old_row.admin_chat_url, old_row.installment_chat_url, old_row.branches)
     is not distinct from (v_title, urls[1], urls[2], urls[3], v_branches) then
    return;
  end if;
  insert into public.club_profile as t (club_id, title, channel_url, admin_chat_url, installment_chat_url, branches, updated_at, updated_by)
  values (c, v_title, urls[1], urls[2], urls[3], v_branches, now(), public.current_user_id())
  on conflict (club_id) do update set title = excluded.title, channel_url = excluded.channel_url,
    admin_chat_url = excluded.admin_chat_url, installment_chat_url = excluded.installment_chat_url,
    branches = excluded.branches, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning t.* into new_row;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), case when old_row.club_id is null then 'create' else 'change' end, 'club_profile', c,
    case when old_row.club_id is null then null
      else jsonb_build_object('title', old_row.title, 'channel_url', old_row.channel_url, 'admin_chat_url', old_row.admin_chat_url,
        'installment_chat_url', old_row.installment_chat_url, 'branches', old_row.branches) end,
    jsonb_build_object('title', new_row.title, 'channel_url', new_row.channel_url, 'admin_chat_url', new_row.admin_chat_url,
      'installment_chat_url', new_row.installment_chat_url, 'branches', new_row.branches));
end $$;
revoke all on function public.club_profile_save(uuid, jsonb) from public, anon;
grant execute on function public.club_profile_save(uuid, jsonb) to authenticated;
