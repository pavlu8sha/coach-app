-- 0273 (Issue #654, этап К3): публичная ссылка на карточку игрока. Условия: docs/PLAYER_CARD_PUBLIC_ACCEPTANCE.md.
--  * Таблица player_card_links закрыта полностью; пишут и читают только функции ниже.
--  * Токен случайный (две uuid v4, 244 бита), в базе только sha256; токен показывается родителю один раз.
--  * Публично только включённые родителем поля: имя (без фамилии), позиция, номер, группа, год рождения.
--    Фото, фамилия, статистика, player_id наружу не выводятся.
--  * Создаёт, меняет, отключает и перевыпускает только родитель с действующим доступом (is_guardian_of и parent_access_ok).
--  * public_player_card(tok): anon и authenticated; неизвестный, отключённый и устаревший токен дают один ответ null.
--    Ссылка не работает, если игрок неактивен или ни у одного родителя нет действующего доступа (проверка при каждом чтении).
-- Откат: db/ops/rollback-0273-player-card-link.sql.

create table player_card_links (
  player_id uuid primary key references players(id) on delete cascade,
  token_hash bytea not null unique,
  show_first_name boolean not null default false,
  show_position boolean not null default false,
  show_number boolean not null default false,
  show_group boolean not null default false,
  show_birth_year boolean not null default false,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz
);
alter table player_card_links enable row level security;
revoke all on player_card_links from public, anon, authenticated, service_role;

-- Проверка набора полей: объект только с известными ключами и булевыми значениями; хотя бы одно поле включено.
create or replace function pcl_fields_ok(f jsonb) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select f is not null and jsonb_typeof(f) = 'object'
    and not exists (select 1 from jsonb_each(f) e where e.key not in ('first_name', 'position', 'number', 'group', 'birth_year') or jsonb_typeof(e.value) <> 'boolean')
    and exists (select 1 from jsonb_each(f) e where e.value = 'true'::jsonb)
$$;

create or replace function pcl_new_token() returns text
language sql volatile set search_path = public, pg_temp as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
$$;

create or replace function pcl_parent_ok(p uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select current_user_id() is not null and is_guardian_of(p) and parent_access_ok(current_user_id(), p)
$$;

-- Состояние ссылки для родителя: есть ли активная ссылка и какие поля включены. Токен не возвращается.
create or replace function player_card_link_get(p uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare l player_card_links;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into l from player_card_links where player_id = p and revoked_at is null;
  if not found then return jsonb_build_object('active', false); end if;
  return jsonb_build_object('active', true, 'fields', jsonb_build_object(
    'first_name', l.show_first_name, 'position', l.show_position, 'number', l.show_number, 'group', l.show_group, 'birth_year', l.show_birth_year));
end $$;

-- Выпуск ссылки: токен возвращается один раз. При активной ссылке: отказ (23505).
create or replace function player_card_link_create(p uuid, fields jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); tok text; n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not pcl_fields_ok(fields) then raise exception 'bad fields' using errcode = '22023'; end if;
  tok := pcl_new_token();
  insert into player_card_links (player_id, token_hash, show_first_name, show_position, show_number, show_group, show_birth_year, created_by)
  values (p, sha256(convert_to(tok, 'UTF8')), coalesce((fields ->> 'first_name')::boolean, false), coalesce((fields ->> 'position')::boolean, false),
          coalesce((fields ->> 'number')::boolean, false), coalesce((fields ->> 'group')::boolean, false), coalesce((fields ->> 'birth_year')::boolean, false), u)
  on conflict (player_id) do update
    set token_hash = excluded.token_hash, show_first_name = excluded.show_first_name, show_position = excluded.show_position,
        show_number = excluded.show_number, show_group = excluded.show_group, show_birth_year = excluded.show_birth_year,
        created_by = excluded.created_by, created_at = now(), updated_at = now(), revoked_at = null
    where player_card_links.revoked_at is not null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'link exists' using errcode = '23505'; end if;
  insert into audit_log (actor_id, action, entity, entity_id, after) values (u, 'player_card_link_create', 'player', p, jsonb_build_object('fields', fields));
  return tok;
end $$;

create or replace function player_card_link_set(p uuid, fields jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not pcl_fields_ok(fields) then raise exception 'bad fields' using errcode = '22023'; end if;
  update player_card_links
     set show_first_name = coalesce((fields ->> 'first_name')::boolean, false), show_position = coalesce((fields ->> 'position')::boolean, false),
         show_number = coalesce((fields ->> 'number')::boolean, false), show_group = coalesce((fields ->> 'group')::boolean, false),
         show_birth_year = coalesce((fields ->> 'birth_year')::boolean, false), updated_at = now()
   where player_id = p and revoked_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'no active link' using errcode = 'P0002'; end if;
  insert into audit_log (actor_id, action, entity, entity_id, after) values (u, 'player_card_link_set', 'player', p, jsonb_build_object('fields', fields));
end $$;

-- Отключение: повторный вызов безопасен, в журнал пишется только реальное отключение.
create or replace function player_card_link_revoke(p uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  update player_card_links set revoked_at = now(), updated_at = now() where player_id = p and revoked_at is null;
  get diagnostics n = row_count;
  if n > 0 then
    insert into audit_log (actor_id, action, entity, entity_id) values (u, 'player_card_link_revoke', 'player', p);
  end if;
end $$;

-- Перевыпуск: новый токен, поля сохраняются, старый токен перестаёт работать сразу.
create or replace function player_card_link_regen(p uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); tok text; n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  tok := pcl_new_token();
  update player_card_links set token_hash = sha256(convert_to(tok, 'UTF8')), updated_at = now() where player_id = p and revoked_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'no active link' using errcode = 'P0002'; end if;
  insert into audit_log (actor_id, action, entity, entity_id) values (u, 'player_card_link_regen', 'player', p);
  return tok;
end $$;

-- Публичная выдача. Только включённые поля; нет имени у игрока: ключ first_name не выводится, а не подменяется полным именем.
create or replace function public_player_card(tok text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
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
  res := jsonb_build_object('season', to_char(current_season_start(d), 'YYYY') || '/' || to_char(current_season_start(d) + interval '1 year', 'YY'));
  if l.show_first_name and pr.first_name is not null then res := res || jsonb_build_object('first_name', pr.first_name); end if;
  if l.show_position and pr.primary_position is not null then res := res || jsonb_build_object('position', pr.primary_position); end if;
  if l.show_number and pr.jersey_number is not null and pr.jersey_team is not distinct from player_team_of(pl.id)
     and pr.jersey_season_start = current_season_start(d) then res := res || jsonb_build_object('number', pr.jersey_number); end if;
  if l.show_group and gname is not null then res := res || jsonb_build_object('group', gname); end if;
  if l.show_birth_year and pl.birth_date is not null then res := res || jsonb_build_object('birth_year', extract(year from pl.birth_date)::int); end if;
  return res;
end $$;

revoke execute on function pcl_fields_ok(jsonb), pcl_new_token(), pcl_parent_ok(uuid) from public, anon, authenticated;
revoke execute on function player_card_link_get(uuid), player_card_link_create(uuid, jsonb), player_card_link_set(uuid, jsonb), player_card_link_revoke(uuid), player_card_link_regen(uuid) from public, anon;
grant execute on function player_card_link_get(uuid), player_card_link_create(uuid, jsonb), player_card_link_set(uuid, jsonb), player_card_link_revoke(uuid), player_card_link_regen(uuid) to authenticated;
revoke execute on function public_player_card(text) from public;
grant execute on function public_player_card(text) to anon, authenticated;
