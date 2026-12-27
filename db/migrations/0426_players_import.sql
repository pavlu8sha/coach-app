-- 0426 (#1236): загрузка игроков из таблицы и её отмена. Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, З1–З14.
-- Требует 0363 (my_club), 0251 (joined_on). Существующие строки не меняет. Откат: db/ops/rollback-0426-players-import.sql.

set check_function_bodies = off; -- неполная база: части таблиц может не быть

create table if not exists public.player_imports (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  request_id uuid not null,
  rows_hash text not null,
  player_ids uuid[] not null,
  skipped int not null,
  actor_id uuid references public.users(id),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  unique (club_id, request_id)
);
alter table public.player_imports enable row level security;
revoke all on public.player_imports from public, anon, authenticated, service_role;

-- З7: имя без регистра, «ё/е», знаков и порядка слов
create or replace function public.player_name_key(t text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(string_agg(w, ' ' order by w), '')
    from regexp_split_to_table(regexp_replace(replace(lower(coalesce(t, '')), 'ё', 'е'), '[^[:alnum:]]+', ' ', 'g'), ' ') w where w <> ''
$$;

-- З4: только ГГГГ-ММ-ДД существующего дня, иначе null
create or replace function public.players_import_date(t text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  if t !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
  return make_date(substr(t, 1, 4)::int, substr(t, 6, 2)::int, substr(t, 9, 2)::int);
exception when others then return null;
end $$;

-- З12: у скольких из этих игроков есть записи, кроме создаваемых вместе с игроком.
create or replace function public.players_import_used(p_ids uuid[]) returns int
language plpgsql stable security definer set search_path = '' as $$
declare
  t record; v uuid[]; used uuid[] := '{}';
begin
  for t in
    select format('select array_agg(distinct x.%I) from %s x where x.%I = any ($1)', a.attname, k.conrelid::regclass, a.attname) as q
      from pg_catalog.pg_constraint k
      join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
      join pg_catalog.pg_attribute ra on ra.attrelid = k.confrelid and ra.attname = 'id'
     where k.contype = 'f' and k.confrelid = 'public.players'::regclass
       and ra.attnum = k.confkey[array_position(k.conkey, a.attnum)]
       and k.conrelid not in (select to_regclass(n) from unnest(array['public.player_profiles', 'public.player_group_history',
             'public.player_profile_history', 'public.player_jersey_history']) n where to_regclass(n) is not null)
    union all
    -- игрок записан без внешнего ключа
    select format('select array_agg(distinct x.%I) from %s x where x.%I = any ($1)', s.col, s.tab, s.col)
      from (values ('public.match_payments', 'player_id'), ('public.match_revisions', 'player_id'), ('public.rsvp_notice_stage', 'player_id'),
                   ('diary.snapshots', 'player'), ('owner_private.extra_waivers', 'player_id'), ('owner_private.own_visit_waivers', 'player_id')) s(tab, col)
     where to_regclass(s.tab) is not null
    union all
    select format('select array_agg(distinct u) from %s x, unnest(x.player_ids) u where x.player_ids && $1 and u = any ($1)', s.tab)
      from unnest(array['public.notifications', 'public.fee_pay_requests', 'public.debt_reminder_recipients']) s(tab)
     where to_regclass(s.tab) is not null
  loop
    execute t.q into v using p_ids;
    used := used || coalesce(v, '{}');
  end loop;
  return (select count(distinct u)::int from unnest(used) u);
end $$;

-- Просмотр (p_commit = false) и запись одной функцией: проверки одни и те же (З10).
-- Строка: n (номер в файле), name или last + first, birth, joined, group (id), number, position, sex, force (добавить при совпавшем имени).
create or replace function public.players_import(p_request uuid, p_rows jsonb, p_commit boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.my_club();
  me uuid := public.current_user_id();
  v_today date;
  v_hash text;
  b public.player_imports;
  k_key text[]; k_birth date[]; k_info jsonb[]; -- игроки клуба и уже разобранные строки файла
  r jsonb; x jsonb; same jsonb; out_rows jsonb := '[]'; ready jsonb := '[]';
  problems text[];
  v_last text; v_first text; v_name text; v_key text; v_state text; v_num text; v_pos text; v_gname text;
  v_birth date; v_joined date; v_group uuid; v_id uuid;
  n_add int := 0; n_skip int := 0; n_err int := 0; ids uuid[] := '{}';
begin
  if public.is_admin() is not true or c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_request is null or p_commit is null then raise exception 'invalid request' using errcode = '22023'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0
     or exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) <> 'object') then
    raise exception 'invalid rows' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows' using errcode = '22023'; end if;
  v_hash := md5(p_rows::text);

  if p_commit then
    perform pg_advisory_xact_lock(hashtextextended('players_import:' || c, 0));
    select * into b from public.player_imports i where i.club_id = c and i.request_id = p_request;
    if b.id is not null then
      if b.rows_hash <> v_hash then raise exception 'request reused' using errcode = '22023'; end if;
      if b.undone_at is not null then raise exception 'import undone' using errcode = '22023'; end if;
      return jsonb_build_object('ok', true, 'repeated', true, 'id', b.id, 'add', cardinality(b.player_ids), 'skip', b.skipped, 'error', 0, 'rows', '[]'::jsonb);
    end if;
  end if;

  v_today := (now() at time zone coalesce((select cp.time_zone from public.club_profile cp where cp.club_id = c), 'Asia/Tbilisi'))::date;
  select coalesce(array_agg(public.player_name_key(p.full_name) order by p.id), '{}'), coalesce(array_agg(p.birth_date order by p.id), '{}'),
         coalesce(array_agg(jsonb_build_object('name', p.full_name, 'birth', p.birth_date, 'status', p.status, 'group', g.name) order by p.id), '{}')
    into k_key, k_birth, k_info
    from public.players p left join public.groups g on g.id = p.group_id where p.club_id = c;

  for r in select e from jsonb_array_elements(p_rows) with ordinality q(e, i) order by i loop
    problems := '{}'; same := null; v_birth := null; v_joined := null; v_group := null; v_gname := null;
    v_last := nullif(regexp_replace(btrim(coalesce(r ->> 'last', '')), '\s+', ' ', 'g'), '');
    v_first := nullif(regexp_replace(btrim(coalesce(r ->> 'first', '')), '\s+', ' ', 'g'), '');
    v_name := case when v_last is null and v_first is null then regexp_replace(btrim(coalesce(r ->> 'name', '')), '\s+', ' ', 'g')
                   else concat_ws(' ', v_last, v_first) end;
    if v_name !~ '[[:alpha:]]' or length(v_name) not between 3 and 100 or length(v_last) > 60 or length(v_first) > 60 then problems := problems || 'name'::text; end if;

    if nullif(btrim(r ->> 'birth'), '') is not null then
      v_birth := public.players_import_date(btrim(r ->> 'birth'));
      if v_birth is null or v_birth > v_today or v_birth < date '1900-01-01' then problems := problems || 'birth'::text; end if;
    end if;
    if nullif(btrim(r ->> 'joined'), '') is not null then
      v_joined := public.players_import_date(btrim(r ->> 'joined'));
      if v_joined is null or v_joined < date '2020-01-01' or v_joined > v_today + 366 then problems := problems || 'joined'::text; end if;
    end if;
    if nullif(btrim(r ->> 'group'), '') is not null then
      select g.id, g.name into v_group, v_gname from public.groups g where g.club_id = c and g.id::text = lower(btrim(r ->> 'group'));
      if v_group is null then problems := problems || 'group'::text; end if;
    end if;
    v_num := nullif(btrim(r ->> 'number'), '');
    if v_num is not null then
      if v_num !~ '^[1-9][0-9]?$' then problems := problems || 'number'::text;
      elsif public.player_team(v_gname) is null and not ('group' = any (problems)) then problems := problems || 'number_group'::text; end if;
    end if;
    v_pos := nullif(btrim(r ->> 'position'), '');
    if length(v_pos) > 40 then problems := problems || 'position'::text; end if;
    if nullif(r ->> 'sex', '') is not null and r ->> 'sex' not in ('m', 'f') then problems := problems || 'sex'::text; end if;

    v_state := 'add';
    v_key := public.player_name_key(v_name);
    if not ('name' = any (problems)) then
      -- точное совпадение (имя и дата рождения) важнее совпадения одного имени
      select k.info || jsonb_build_object('exact', k.birth is not null and k.birth is not distinct from v_birth) into same
        from unnest(k_key, k_birth, k_info) with ordinality k(key, birth, info, i)
       where k.key = v_key order by (k.birth is not null and k.birth is not distinct from v_birth) desc, k.i limit 1;
      if (same ->> 'exact')::boolean then v_state := 'skip';
      elsif same is not null and (r -> 'force') is distinct from 'true'::jsonb then problems := problems || 'same_name'::text; end if;
    end if;
    if v_state <> 'skip' and cardinality(problems) > 0 then v_state := 'error'; end if;
    if v_state = 'skip' then problems := '{}'; end if;

    if v_state = 'add' then
      n_add := n_add + 1;
      ready := ready || jsonb_build_object('name', v_name, 'last', v_last, 'first', v_first, 'birth', v_birth, 'joined', v_joined, 'group', v_group,
        'number', v_num, 'position', v_pos, 'sex', nullif(r ->> 'sex', ''));
    elsif v_state = 'skip' then n_skip := n_skip + 1;
    else n_err := n_err + 1; end if;
    if v_state <> 'skip' and not ('name' = any (problems)) then
      k_key := k_key || v_key; k_birth := k_birth || v_birth;
      k_info := k_info || jsonb_build_object('name', v_name, 'birth', v_birth, 'group', v_gname, 'row', r -> 'n');
    end if;
    out_rows := out_rows || jsonb_build_object('n', r -> 'n', 'state', v_state, 'problems', to_jsonb(problems), 'same', same - 'exact');
  end loop;

  if not p_commit or n_err > 0 then
    return jsonb_build_object('ok', false, 'repeated', false, 'id', null, 'add', n_add, 'skip', n_skip, 'error', n_err, 'rows', out_rows);
  end if;

  for x in select e from jsonb_array_elements(ready) with ordinality q(e, i) order by i loop
    insert into public.players (club_id, full_name, birth_date, group_id, status, joined_on, sex)
    values (c, x ->> 'name', (x ->> 'birth')::date, (x ->> 'group')::uuid, 'active', (x ->> 'joined')::date, x ->> 'sex') returning id into v_id;
    insert into public.player_profiles (player_id, first_name, last_name, primary_position, jersey_number)
    values (v_id, x ->> 'first', x ->> 'last', x ->> 'position', (x ->> 'number')::int)
    on conflict (player_id) do update set first_name = excluded.first_name, last_name = excluded.last_name,
      primary_position = excluded.primary_position, jersey_number = excluded.jersey_number;
    ids := ids || v_id;
  end loop;
  insert into public.player_imports (club_id, request_id, rows_hash, player_ids, skipped, actor_id)
  values (c, p_request, v_hash, ids, n_skip, me) returning * into b;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
  values (me, 'players_import', 'player_imports', b.id, jsonb_build_object('club_id', c, 'added', n_add, 'skipped', n_skip));
  return jsonb_build_object('ok', true, 'repeated', false, 'id', b.id, 'add', n_add, 'skip', n_skip, 'error', 0, 'rows', out_rows);
end $$;

-- З12
create or replace function public.players_import_undo(p_import uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.my_club();
  b public.player_imports;
  n int;
begin
  if public.is_admin() is not true or c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into b from public.player_imports i where i.id = p_import and i.club_id = c for update;
  if b.id is null then raise exception 'import not found' using errcode = 'P0002'; end if;
  if b.undone_at is not null then
    return jsonb_build_object('ok', true, 'used', 0, 'deleted',
      coalesce((select (a.after ->> 'deleted')::int from public.audit_log a where a.entity = 'player_imports' and a.entity_id = b.id and a.action = 'players_import_undo' limit 1), 0));
  end if;
  -- блокировка строк: новая отметка или оплата ждёт и после удаления получает отказ
  perform 1 from public.players p where p.id = any (b.player_ids) and p.club_id = c order by p.id for update;
  n := public.players_import_used(b.player_ids);
  if n > 0 then return jsonb_build_object('ok', false, 'used', n, 'deleted', 0); end if;
  delete from public.players p where p.id = any (b.player_ids) and p.club_id = c;
  get diagnostics n = row_count;
  update public.player_imports i set undone_at = now() where i.id = b.id;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
  values (public.current_user_id(), 'players_import_undo', 'player_imports', b.id, jsonb_build_object('club_id', c, 'deleted', n));
  return jsonb_build_object('ok', true, 'used', 0, 'deleted', n);
end $$;

-- Последние загрузки клуба: отменить можно и после выхода с экрана итога
create or replace function public.players_import_list()
returns table (id uuid, created_at timestamptz, added int, remaining int, undone_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare c uuid := public.my_club();
begin
  if public.is_admin() is not true or c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select i.id, i.created_at, cardinality(i.player_ids),
           (select count(*)::int from public.players p where p.id = any (i.player_ids)), i.undone_at
      from public.player_imports i where i.club_id = c and cardinality(i.player_ids) > 0 order by i.created_at desc, i.id limit 5;
end $$;

revoke all on function public.player_name_key(text), public.players_import_date(text), public.players_import_used(uuid[]),
  public.players_import(uuid, jsonb, boolean), public.players_import_undo(uuid), public.players_import_list()
  from public, anon, authenticated, service_role;
grant execute on function public.players_import(uuid, jsonb, boolean), public.players_import_undo(uuid), public.players_import_list() to authenticated;

reset check_function_bodies;
