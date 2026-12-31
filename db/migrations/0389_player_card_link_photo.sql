-- Фото ребенка в публичной ссылке на карточку (продолжение 0273/0283), решение Павла 21.12.2026:
-- фото своего ребенка гостям показывается только по настройке родителя, по умолчанию выключено.
--  * player_card_links.show_photo: false по умолчанию; у уже выпущенных ссылок фото не появляется само.
--    photo_by: кто включил фото. Отзыв согласия этим родителем сразу прячет фото, даже если у второго родителя согласие есть.
--  * pcl_fields_ok принимает ключ photo; create/set/get пишут и отдают его, как остальные поля.
--  * public_card_photo отдает base64 JPEG из player_photos только если ссылка действует, родитель включил фото и фото загружено.
--    Отдельная функция: public_player_card (0387) не пересоздается, действует ли ссылка, решает сама public_player_card.
--  * Сама таблица player_photos по-прежнему закрыта; anon получает фото только через эту ссылку.
-- Откат: db/ops/rollback-0389-player-card-link-photo.sql.
begin;
do $guard$
begin
  if to_regclass('public.player_card_links') is null or to_regclass('public.player_photos') is null
     or not exists (select from pg_catalog.pg_attribute where attrelid = 'public.player_card_links'::regclass and attname = 'theme' and not attisdropped) then
    raise exception '0389 requires 0271 and 0283' using errcode = '55000';
  end if;
end $guard$;

alter table player_card_links add column if not exists show_photo boolean not null default false;
alter table player_card_links add column if not exists photo_by uuid references users(id) on delete set null;

create or replace function pcl_fields_ok(f jsonb) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select f is not null and jsonb_typeof(f) = 'object'
    and not exists (select 1 from jsonb_each(f) e where e.key not in ('first_name', 'last_name', 'position', 'number', 'group', 'birth_year', 'photo') or jsonb_typeof(e.value) <> 'boolean')
    and exists (select 1 from jsonb_each(f) e where e.value = 'true'::jsonb)
$$;

create or replace function player_card_link_create(p uuid, fields jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); tok text; n int;
begin
  if not pcl_parent_ok(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not pcl_fields_ok(fields) then raise exception 'bad fields' using errcode = '22023'; end if;
  tok := pcl_new_token();
  insert into player_card_links (player_id, token_hash, show_first_name, show_last_name, show_position, show_number, show_group, show_birth_year, show_photo, photo_by, created_by)
  values (p, sha256(convert_to(tok, 'UTF8')), coalesce((fields ->> 'first_name')::boolean, false), coalesce((fields ->> 'last_name')::boolean, false), coalesce((fields ->> 'position')::boolean, false),
          coalesce((fields ->> 'number')::boolean, false), coalesce((fields ->> 'group')::boolean, false), coalesce((fields ->> 'birth_year')::boolean, false), coalesce((fields ->> 'photo')::boolean, false), case when (fields ->> 'photo')::boolean then u end, u)
  on conflict (player_id) do update
    set token_hash = excluded.token_hash, show_first_name = excluded.show_first_name, show_last_name = excluded.show_last_name, show_position = excluded.show_position,
        show_number = excluded.show_number, show_group = excluded.show_group, show_birth_year = excluded.show_birth_year, show_photo = excluded.show_photo, photo_by = excluded.photo_by,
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
         show_group = coalesce((fields ->> 'group')::boolean, false), show_birth_year = coalesce((fields ->> 'birth_year')::boolean, false),
         show_photo = coalesce((fields ->> 'photo')::boolean, false), photo_by = case when (fields ->> 'photo')::boolean then u end, updated_at = now()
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
    'first_name', l.show_first_name, 'last_name', l.show_last_name, 'position', l.show_position, 'number', l.show_number, 'group', l.show_group, 'birth_year', l.show_birth_year, 'photo', l.show_photo and parent_access_ok(l.photo_by, l.player_id)));
end $$;

create or replace function public.public_card_photo(tok text) returns text
language sql stable security definer set search_path = '' as $$
  select translate(encode(f.image, 'base64'), E'\n', '')
  from public.player_card_links l
  join public.player_photos f on f.player_id = l.player_id
  where length(tok) between 24 and 200
    and l.token_hash = sha256(convert_to(tok, 'UTF8')) and l.revoked_at is null and l.show_photo
    and public.parent_access_ok(l.photo_by, l.player_id)
    and public.public_player_card(tok) is not null;
$$;
revoke all on function public.public_card_photo(text) from public, anon, authenticated, service_role;
grant execute on function public.public_card_photo(text) to anon, authenticated;
commit;
