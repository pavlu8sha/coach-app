-- pgTAP: приватное фото игрока для личной карточки (К2, миграция 0271). Условия: docs/PLAYER_PHOTO_ACCEPTANCE.md (Ф1.1–Ф1.9).
-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты пересоздаются после alter default privileges.
begin;
create extension if not exists pgtap;
select plan(55);

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists player_photo_get(uuid);
drop function if exists player_photo_set(uuid, text);
drop function if exists player_photo_remove(uuid);
drop table if exists player_photos;
\i db/migrations/0271_player_photo.sql

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
-- Синтетический JPEG: сигнатура FF D8 FF E0 и n нулевых байт. Метаданные Exif: сегмент APP1 с меткой Exif.
create function jpg(n int) returns text language sql immutable as $$ select encode(decode('ffd8ffe0', 'hex') || decode(repeat('00', n), 'hex'), 'base64') $$;
create function jpg_exif_late() returns text language sql immutable as $$ select encode(decode('ffd8ffe0', 'hex') || decode(repeat('00', 70000), 'hex') || decode('ffe1001045786966000000000000', 'hex'), 'base64') $$;
create function jpg_exif() returns text language sql immutable as $$ select encode(decode('ffd8ffe1001045786966000000000000', 'hex'), 'base64') $$;

-- Клуб 1, группа 2; админ 10, тренер 11; родители 21 (игрок 31), 22 (игрок 32), 23 (отозван у игрока 31), 24 (без связи); ребёнок 41 (игрок 31), ребёнок 42 (игрок 32).
insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U10-A'), (tx(3), tx(1), 'U11-A');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (tx(10), 8010, 'Админ', true, tx(1), null), (tx(11), 8011, 'Тренер', false, tx(1), null),
  (tx(12), 8012, 'Тренер другой группы', false, tx(1), null),
  (tx(21), 8021, 'Р21', false, tx(1), null), (tx(22), 8022, 'Р22', false, tx(1), null), (tx(23), 8023, 'Р23', false, tx(1), null), (tx(24), 8024, 'Р24', false, tx(1), null),
  (tx(41), 8041, 'Ребёнок 31', false, tx(1), 'child'), (tx(42), 8042, 'Ребёнок 32', false, tx(1), 'child');
insert into coach_groups (user_id, group_id) values (tx(11), tx(2)), (tx(12), tx(3));
insert into players (id, club_id, group_id, full_name) values (tx(31), tx(1), tx(2), 'Синтетик Альфа'), (tx(32), tx(1), tx(2), 'Синтетик Бета');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (tx(31), tx(21), 'lawyer-2026-11-v1', now()), (tx(32), tx(22), 'lawyer-2026-11-v1', now());
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (tx(31), tx(23), 'lawyer-2026-11-v1', now() - interval '30 days', now() - interval '20 days');
insert into child_links (user_id, player_id) values (tx(41), tx(31)), (tx(42), tx(32));

-- Ф1.1: таблица закрыта, в том числе при привилегиях по умолчанию
select is(has_table_privilege('authenticated', 'public.player_photos', 'select'), false, 'Ф1.1: у authenticated нет SELECT на таблицу');
select is(has_table_privilege('authenticated', 'public.player_photos', 'insert'), false, 'Ф1.1: нет INSERT');
select is(has_table_privilege('authenticated', 'public.player_photos', 'update'), false, 'Ф1.1: нет UPDATE');
select is(has_table_privilege('authenticated', 'public.player_photos', 'delete'), false, 'Ф1.1: нет DELETE');
select is(has_table_privilege('anon', 'public.player_photos', 'select'), false, 'Ф1.1: у anon нет SELECT');
select is(has_table_privilege('service_role', 'public.player_photos', 'select'), false, 'Ф1.1: у service_role нет SELECT');
select is((select relrowsecurity from pg_class where oid = 'public.player_photos'::regclass), true, 'Ф1.1: RLS включён');

-- Ф1.9: права на функции
select is(has_function_privilege('authenticated', 'public.player_photo_set(uuid,text)', 'execute'), true, 'Ф1.9: authenticated вызывает set');
select is(has_function_privilege('anon', 'public.player_photo_set(uuid,text)', 'execute'), false, 'Ф1.9: anon не вызывает set');
select is(has_function_privilege('anon', 'public.player_photo_get(uuid)', 'execute'), false, 'Ф1.9: anon не вызывает get');
select is(has_function_privilege('anon', 'public.player_photo_remove(uuid)', 'execute'), false, 'Ф1.9: anon не вызывает remove');
select is((select bool_and(prosecdef and coalesce(proconfig::text, '') like '%search_path%') from pg_proc where proname in ('player_photo_get', 'player_photo_set', 'player_photo_remove') and pronamespace = 'public'::regnamespace), true, 'Ф1.9: security definer и закрытый search_path');

-- Ф1.3: загрузка только родителем
select as_user(tx(41));
select throws_ok($$select player_photo_set(tx(31), jpg(100))$$, '42501', null, 'Ф1.3: ребёнок не загружает');
select as_user(tx(11));
select throws_ok($$select player_photo_set(tx(31), jpg(100))$$, '42501', null, 'Ф1.3: тренер не загружает');
select as_user(tx(10));
select throws_ok($$select player_photo_set(tx(31), jpg(100))$$, '42501', null, 'Ф1.3: администратор не загружает');
select as_user(tx(22));
select throws_ok($$select player_photo_set(tx(31), jpg(100))$$, '42501', null, 'Ф1.3: чужой родитель не загружает');
select as_user(tx(23));
select throws_ok($$select player_photo_set(tx(31), jpg(100))$$, '42501', null, 'Ф1.8: родитель с отозванным доступом не загружает');
select as_anon();
select throws_ok($$select player_photo_set(tx(31), jpg(100))$$, '42501', null, 'Ф1.3: anon не загружает');
reset role;
select is((select count(*)::int from player_photos), 0, 'Ф1.3: после отказов фото нет');

-- Ф1.4: проверки файла (родитель 21)
select as_user(tx(21));
select throws_ok($$select player_photo_set(tx(31), null)$$, '22023', 'bad photo', 'Ф1.4: пустое значение');
select throws_ok($$select player_photo_set(tx(31), '')$$, '22023', 'bad photo', 'Ф1.4: пустая строка');
select throws_ok($$select player_photo_set(tx(31), '!!!не base64!!!')$$, '22023', 'bad photo', 'Ф1.4: не base64');
select throws_ok($$select player_photo_set(tx(31), encode('GIF89a123456'::bytea, 'base64'))$$, '22023', 'bad photo', 'Ф1.4: не JPEG');
select throws_ok($$select player_photo_set(tx(31), jpg(307201))$$, '22023', 'bad photo', 'Ф1.4: больше 300 КБ');
select throws_ok($$select player_photo_set(tx(31), jpg_exif())$$, '22023', 'bad photo', 'Ф1.4: с метаданными Exif');
select throws_ok($$select player_photo_set(tx(31), jpg_exif_late())$$, '22023', 'bad photo', 'Ф1.4: Exif после первых 64 КиБ');
select throws_ok($$select player_photo_set(tx(99), jpg(100))$$, '42501', null, 'Ф1.4: несуществующий игрок даёт отказ как чужой');
reset role;
select is((select count(*)::int from player_photos), 0, 'Ф1.4: после отказов ничего не сохранено');

-- Ф1.2, Ф1.5: загрузка и чтение
select as_user(tx(21));
select lives_ok($$select player_photo_set(tx(31), jpg(100))$$, 'Ф1.5: родитель загружает фото');
select is((select player_photo_get(tx(31)) ->> 'can_edit'), 'true', 'Ф1.2: родитель видит can_edit = true');
select is(decode(player_photo_get(tx(31)) ->> 'photo', 'base64'), decode(jpg(100), 'base64'), 'Ф1.2: родитель получает те же байты');
select lives_ok($$select player_photo_set(tx(31), jpg(200))$$, 'Ф1.5: замена фото');
reset role;
select is((select count(*)::int from player_photos), 1, 'Ф1.5: одна строка на игрока');
select is((select size_bytes from player_photos where player_id = tx(31)), 204, 'Ф1.5: размер обновлён (4 байта сигнатуры и 200 нулей)');
select as_user(tx(41));
select is((select player_photo_get(tx(31)) ->> 'can_edit'), 'false', 'Ф1.2: ребёнок видит can_edit = false');
select isnt((select player_photo_get(tx(31)) ->> 'photo'), null, 'Ф1.2: ребёнок получает фото');

-- Ф1.2: остальные не читают
select as_user(tx(11));
select isnt((select player_photo_get(tx(31)) ->> 'photo'), null, 'Ф1.2: тренер группы игрока читает фото');
select is((select player_photo_get(tx(31)) ->> 'can_edit'), 'false', 'Ф1.2: тренеру can_edit = false');
select as_user(tx(10));
select isnt((select player_photo_get(tx(31)) ->> 'photo'), null, 'Ф1.2: администратор читает фото');
select is((select player_photo_get(tx(31)) ->> 'can_edit'), 'false', 'Ф1.2: администратору can_edit = false');
select as_user(tx(12));
select throws_ok($$select player_photo_get(tx(31))$$, '42501', null, 'Ф1.2: тренер другой группы не читает');
select as_user(tx(22));
select throws_ok($$select player_photo_get(tx(31))$$, '42501', null, 'Ф1.2: чужой родитель не читает');
select as_user(tx(42));
select throws_ok($$select player_photo_get(tx(31))$$, '42501', null, 'Ф1.2: чужой ребёнок не читает');
select as_user(tx(23));
select throws_ok($$select player_photo_get(tx(31))$$, '42501', null, 'Ф1.8: отозванный доступ фото не отдаёт');
select as_anon();
select throws_ok($$select player_photo_get(tx(31))$$, '42501', null, 'Ф1.2: anon не читает');

-- Ф1.1: прямой доступ закрыт
select as_user(tx(10));
select throws_ok($$select * from player_photos$$, '42501', null, 'Ф1.1: прямой SELECT от администратора отклонён');
select as_user(tx(21));
select throws_ok($$select * from player_photos$$, '42501', null, 'Ф1.1: прямой SELECT от родителя отклонён');
select throws_ok($$delete from player_photos$$, '42501', null, 'Ф1.1: прямой DELETE отклонён');
reset role;

-- Ф1.7: журнал и Ф1.6: удаление
select is((select count(*)::int from audit_log where action = 'player_photo_set' and entity = 'player' and entity_id = tx(31) and actor_id = tx(21)), 2, 'Ф1.7: загрузка и замена записаны в журнал');
select is((select count(*)::int from audit_log where after::text like '%AAAA%' or before::text like '%AAAA%'), 0, 'Ф1.7: байты фото в журнал не попали');
select as_user(tx(41));
select throws_ok($$select player_photo_remove(tx(31))$$, '42501', null, 'Ф1.6: ребёнок не удаляет');
select as_user(tx(21));
select lives_ok($$select player_photo_remove(tx(31))$$, 'Ф1.6: родитель удаляет');
select lives_ok($$select player_photo_remove(tx(31))$$, 'Ф1.6: повторное удаление не ошибка');
select is((select player_photo_get(tx(31)) ->> 'photo'), null, 'Ф1.6: после удаления фото нет (photo = null)');
select is((select player_photo_get(tx(31)) ->> 'can_edit'), 'true', 'Ф1.6: после удаления can_edit остаётся true');

select * from finish();
rollback;
