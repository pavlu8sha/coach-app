-- Откат 0389: функции ссылки на карточку возвращаются к виду 0283, колонка show_photo удаляется.
-- После отката фото ребенка на публичной ссылке не показывается ни у кого. Сами фото (player_photos) не трогаются.
begin;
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

drop function if exists public.public_card_photo(text);
alter table player_card_links drop column if exists show_photo, drop column if exists photo_by;
commit;
