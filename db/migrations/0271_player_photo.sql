-- 0271 (К2, Issue #654): приватное фото игрока для личной карточки. Условия: docs/PLAYER_PHOTO_ACCEPTANCE.md (Ф1.1–Ф1.10).
-- Фото лежит в закрытой таблице player_photos (одно на игрока, JPEG до 300 КБ). У ролей anon, authenticated и service_role прав на таблицу нет,
-- работа только через security definer-функции:
--  * player_photo_get(p): родитель с действующим доступом, ребёнок, администратор или тренер группы игрока; отдаёт {photo: base64 | null, can_edit}, can_edit только у родителя;
--  * player_photo_set(p, photo): только родитель; проверяет base64, размер, сигнатуру JPEG и отсутствие Exif (маркер «Exif\0\0» по всему файлу, а не только в начале); замена перезаписывает;
--  * player_photo_remove(p): только родитель; стирает строку.
-- Тренер другой группы, чужие родители и anon фото не получают; администратор и тренер группы игрока только смотрят. Загрузка и удаление пишутся в audit_log без байтов.
-- Откат: db/ops/rollback-0271-player-photo.sql (перед откатом выгрузить фото). Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
create table if not exists player_photos (
  player_id uuid primary key references players(id) on delete cascade,
  image bytea not null check (length(image) between 4 and 307200),
  mime text not null default 'image/jpeg' check (mime = 'image/jpeg'),
  size_bytes int not null check (size_bytes between 4 and 307200),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table player_photos enable row level security;
revoke all on player_photos from public, anon, authenticated, service_role;

create or replace function player_photo_get(p uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); parent boolean; b bytea;
begin
  parent := u is not null and is_guardian_of(p) and parent_access_ok(u, p);
  if u is null or not (parent or is_self_player(p) or is_admin() or is_coach_of_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  select image into b from player_photos where player_id = p;
  return jsonb_build_object('photo', case when b is null then null else translate(encode(b, 'base64'), E'\n', '') end, 'can_edit', parent);
end $$;

create or replace function player_photo_set(p uuid, photo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); b bytea;
begin
  if u is null or not (is_guardian_of(p) and parent_access_ok(u, p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if photo is null or btrim(photo) = '' then raise exception 'bad photo' using errcode = '22023'; end if;
  begin
    b := decode(photo, 'base64');
  exception when others then
    raise exception 'bad photo' using errcode = '22023';
  end;
  if length(b) < 4 or length(b) > 307200
     or get_byte(b, 0) <> 255 or get_byte(b, 1) <> 216 or get_byte(b, 2) <> 255
     or position('\x457869660000'::bytea in b) > 0 then
    raise exception 'bad photo' using errcode = '22023';
  end if;
  insert into player_photos (player_id, image, size_bytes, updated_by, updated_at)
  values (p, b, length(b), u, now())
  on conflict (player_id) do update set image = excluded.image, size_bytes = excluded.size_bytes, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into audit_log (actor_id, action, entity, entity_id, after)
  values (u, 'player_photo_set', 'player', p, jsonb_build_object('size_bytes', length(b)));
  return jsonb_build_object('size_bytes', length(b));
end $$;

create or replace function player_photo_remove(p uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_user_id(); n int;
begin
  if u is null or not (is_guardian_of(p) and parent_access_ok(u, p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from player_photos where player_id = p;
  get diagnostics n = row_count;
  if n > 0 then
    insert into audit_log (actor_id, action, entity, entity_id) values (u, 'player_photo_remove', 'player', p);
  end if;
end $$;

revoke execute on function player_photo_get(uuid) from public, anon;
revoke execute on function player_photo_set(uuid, text) from public, anon;
revoke execute on function player_photo_remove(uuid) from public, anon;
grant execute on function player_photo_get(uuid) to authenticated;
grant execute on function player_photo_set(uuid, text) to authenticated;
grant execute on function player_photo_remove(uuid) to authenticated;
