-- Публичная ссылка на карточку (К3, продолжение 0273): стиль и фамилия по выбору родителя.
-- До этого страница всегда рисовалась «Классикой», выбор родителя жил только в его браузере, фамилии не было совсем.
--  * player_card_links.show_last_name: фамилия на странице только если родитель включил (по умолчанию выключено; решение Павла 12.12).
--  * player_card_links.theme: classic по умолчанию, допустимы три значения.
--  * player_card_link_theme(p, t): меняет стиль активной ссылки, только родитель с действующим доступом; адрес и поля не меняются.
--  * player_card_link_get отдаёт theme родителю; public_player_card отдаёт theme на страницу.
-- Откат: db/ops/rollback-0283-player-card-link-theme.sql.

alter table player_card_links add column if not exists theme text not null default 'classic';
alter table player_card_links add column if not exists show_last_name boolean not null default false;
alter table player_card_links drop constraint if exists player_card_links_theme_check;
alter table player_card_links add constraint player_card_links_theme_check check (theme in ('classic', 'dynamic', 'premium'));

create or replace function player_card_link_theme(p uuid, t text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if t is null or t not in ('classic', 'dynamic', 'premium') then raise exception 'bad theme' using errcode = '22023'; end if;
  update player_card_links set theme = t, updated_at = now() where player_id = p and revoked_at is null and theme is distinct from t;
  get diagnostics n = row_count;
  if n > 0 then
    insert into audit_log (actor_id, action, entity, entity_id) values (u, 'player_card_link_theme', 'player', p);
  elsif not exists (select 1 from player_card_links where player_id = p and revoked_at is null) then
    raise exception 'no active link' using errcode = 'P0002';
  end if;
end $$;
revoke execute on function player_card_link_theme(uuid, text) from public, anon;
grant execute on function player_card_link_theme(uuid, text) to authenticated;

create or replace function pcl_fields_ok(f jsonb) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select f is not null and jsonb_typeof(f) = 'object'
    and not exists (select 1 from jsonb_each(f) e where e.key not in ('first_name', 'last_name', 'position', 'number', 'group', 'birth_year') or jsonb_typeof(e.value) <> 'boolean')
    and exists (select 1 from jsonb_each(f) e where e.value = 'true'::jsonb)
$$;

create or replace function player_card_link_create(p uuid, fields jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); tok text; n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not pcl_fields_ok(fields) then raise exception 'bad fields' using errcode = '22023'; end if;
  tok := pcl_new_token();
  insert into player_card_links (player_id, token_hash, show_first_name, show_last_name, show_position, show_number, show_group, show_birth_year, created_by)
  values (p, sha256(convert_to(tok, 'UTF8')), coalesce((fields ->> 'first_name')::boolean, false), coalesce((fields ->> 'last_name')::boolean, false), coalesce((fields ->> 'position')::boolean, false),
          coalesce((fields ->> 'number')::boolean, false), coalesce((fields ->> 'group')::boolean, false), coalesce((fields ->> 'birth_year')::boolean, false), u)
  on conflict (player_id) do update
    set token_hash = excluded.token_hash, show_first_name = excluded.show_first_name, show_last_name = excluded.show_last_name, show_position = excluded.show_position,
        show_number = excluded.show_number, show_group = excluded.show_group, show_birth_year = excluded.show_birth_year,
        theme = 'classic', created_by = excluded.created_by, created_at = now(), updated_at = now(), revoked_at = null
    where player_card_links.revoked_at is not null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'link exists' using errcode = '23505'; end if;
  insert into audit_log (actor_id, action, entity, entity_id) values (u, 'player_card_link_create', 'player', p);
  return tok;
end $$;

create or replace function player_card_link_set(p uuid, fields jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not pcl_fields_ok(fields) then raise exception 'bad fields' using errcode = '22023'; end if;
  update player_card_links
     set show_first_name = coalesce((fields ->> 'first_name')::boolean, false), show_last_name = coalesce((fields ->> 'last_name')::boolean, false),
         show_position = coalesce((fields ->> 'position')::boolean, false), show_number = coalesce((fields ->> 'number')::boolean, false),
         show_group = coalesce((fields ->> 'group')::boolean, false), show_birth_year = coalesce((fields ->> 'birth_year')::boolean, false), updated_at = now()
   where player_id = p and revoked_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'no active link' using errcode = 'P0002'; end if;
  insert into audit_log (actor_id, action, entity, entity_id) values (u, 'player_card_link_set', 'player', p);
end $$;

create or replace function player_card_link_get(p uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare l player_card_links;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into l from player_card_links where player_id = p and revoked_at is null;
  if not found then return jsonb_build_object('active', false); end if;
  return jsonb_build_object('active', true, 'theme', l.theme, 'fields', jsonb_build_object(
    'first_name', l.show_first_name, 'last_name', l.show_last_name, 'position', l.show_position, 'number', l.show_number, 'group', l.show_group, 'birth_year', l.show_birth_year));
end $$;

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
  res := jsonb_build_object('theme', l.theme);
  if l.show_first_name and pr.first_name is not null then res := res || jsonb_build_object('first_name', pr.first_name); end if;
  if l.show_last_name and pr.last_name is not null then res := res || jsonb_build_object('last_name', pr.last_name); end if;
  if l.show_position and pr.primary_position is not null then res := res || jsonb_build_object('position', pr.primary_position); end if;
  if l.show_number and pr.jersey_number is not null and pr.jersey_team is not distinct from player_team_of(pl.id)
     and pr.jersey_season_start = current_season_start(d) then res := res || jsonb_build_object('number', pr.jersey_number); end if;
  if l.show_group and gname is not null then res := res || jsonb_build_object('group', gname); end if;
  if l.show_birth_year and pl.birth_date is not null then res := res || jsonb_build_object('birth_year', extract(year from pl.birth_date)::int); end if;
  return res;
end $$;

