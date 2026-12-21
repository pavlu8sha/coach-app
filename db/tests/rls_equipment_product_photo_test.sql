-- pgTAP: фото товара в каталоге экипировки (#1329, миграция 0357). Условия: docs/EQUIPMENT_PRODUCT_PHOTO_ACCEPTANCE.md (Ф1–Ф8).
-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты пересоздаются после alter default privileges.
begin;
create extension if not exists pgtap;
select plan(44);

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists public.eq_photo_list();
drop function if exists public.eq_photo_get(text);
drop function if exists public.eq_photo_set(text, text);
drop function if exists public.eq_photo_remove(text);
drop table if exists public.equipment_product_photos;
\i db/migrations/0357_equipment_product_photo.sql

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
create function jpg(n int) returns text language sql immutable as $$ select encode(decode('ffd8ffe0', 'hex') || decode(repeat('00', n), 'hex'), 'base64') $$;
create function jpg_exif_late() returns text language sql immutable as $$ select encode(decode('ffd8ffe0', 'hex') || decode(repeat('00', 70000), 'hex') || decode('ffe1001045786966000000000000', 'hex'), 'base64') $$;

-- Клубы 1 и 2; админ 10 (клуб 1), админ 11 (клуб 2), тренер 12, родитель 13 (клуб 1), без клуба 14.
insert into clubs (id, name) values (tx(1), 'Клуб 1'), (tx(2), 'Клуб 2');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (tx(10), 7010, 'Админ 1', true, tx(1)), (tx(11), 7011, 'Админ 2', true, tx(2)),
  (tx(12), 7012, 'Тренер', false, tx(1)), (tx(13), 7013, 'Родитель', false, tx(1));
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (tx(1), 'Шапка', 20, '2026-09-01'), (tx(1), 'Термобельё', 60, '2026-09-01'), (tx(2), 'Шарф', 15, '2026-09-01');

-- Ф1: таблица закрыта, в том числе при привилегиях по умолчанию
select is(has_table_privilege('authenticated', 'public.equipment_product_photos', 'select'), false, 'Ф1: у authenticated нет SELECT');
select is(has_table_privilege('authenticated', 'public.equipment_product_photos', 'insert'), false, 'Ф1: нет INSERT');
select is(has_table_privilege('authenticated', 'public.equipment_product_photos', 'update'), false, 'Ф1: нет UPDATE');
select is(has_table_privilege('authenticated', 'public.equipment_product_photos', 'delete'), false, 'Ф1: нет DELETE');
select is(has_table_privilege('anon', 'public.equipment_product_photos', 'select'), false, 'Ф1: у anon нет SELECT');
select is(has_table_privilege('service_role', 'public.equipment_product_photos', 'select'), false, 'Ф1: у service_role нет SELECT');
select is((select relrowsecurity from pg_class where oid = 'public.equipment_product_photos'::regclass), true, 'Ф1: RLS включён');

-- Ф8: ACL и search_path
select is(has_function_privilege('authenticated', 'public.eq_photo_set(text,text)', 'execute'), true, 'Ф8: authenticated вызывает set');
select is(has_function_privilege('anon', 'public.eq_photo_set(text,text)', 'execute'), false, 'Ф8: anon не вызывает set');
select is(has_function_privilege('anon', 'public.eq_photo_remove(text)', 'execute'), false, 'Ф8: anon не вызывает remove');
select is(has_function_privilege('anon', 'public.eq_photo_list()', 'execute'), false, 'Ф8: anon не вызывает list');
select is(has_function_privilege('anon', 'public.eq_photo_get(text)', 'execute'), false, 'Ф8: anon не вызывает get');
select is((select count(*)::int from pg_proc p where p.proname in ('eq_photo_set','eq_photo_remove','eq_photo_list','eq_photo_get') and p.pronamespace = 'public'::regnamespace
  and p.prosecdef and p.proconfig = array['search_path=""']), 4, 'Ф8: четыре функции security definer с пустым search_path');

-- Ф6: не администратор не пишет; Ф4/Ф5: читают все вошедшие
select as_user(tx(12));
select throws_ok(format($$select public.eq_photo_set('Шапка', %L)$$, jpg(100)), '42501', 'forbidden', 'Ф6: тренер не загружает фото');
select throws_ok($$select public.eq_photo_remove('Шапка')$$, '42501', 'forbidden', 'Ф6: тренер не удаляет фото');
select as_user(tx(13));
select throws_ok(format($$select public.eq_photo_set('Шапка', %L)$$, jpg(100)), '42501', 'forbidden', 'Ф6: родитель не загружает фото');
select throws_ok($$select * from public.equipment_product_photos$$, '42501', null, 'Ф6: прямое чтение запрещено');
select throws_ok($$insert into public.equipment_product_photos (club_id, kit, image, size_bytes) values ('00000000-0000-0000-0000-000000000001', 'Шапка', '\xffd8ffe0'::bytea, 4)$$, '42501', null, 'Ф6: прямая запись запрещена');
reset role;
select as_anon();
select throws_ok($$select public.eq_photo_list()$$, '42501', null, 'Ф6: anon не читает список');
reset role;

-- Ф2: загрузка администратором
select as_user(tx(10));
select lives_ok(format($$select public.eq_photo_set('  Шапка ', %L)$$, jpg(1000)), 'Ф2: администратор загружает фото (название обрезается)');
select is((select kit from public.eq_photo_list()), 'Шапка', 'Ф4: в списке позиция Шапка');
select is((select size_bytes from public.eq_photo_list()), 1004, 'Ф4: размер 1004 байта');
select is(length(public.eq_photo_get('Шапка')) > 100, true, 'Ф5: администратор получает base64');
select lives_ok(format($$select public.eq_photo_set('Шапка', %L)$$, jpg(2000)), 'Ф2: повторная загрузка заменяет');
select is((select count(*)::int from public.eq_photo_list()), 1, 'Ф2: строка одна после замены');
select is((select size_bytes from public.eq_photo_list()), 2004, 'Ф2: размер после замены 2004');
select throws_ok(format($$select public.eq_photo_set('Шарф', %L)$$, jpg(100)), '22023', 'kit not in catalog', 'Ф7: позиция чужого клуба недоступна');
select throws_ok(format($$select public.eq_photo_set('Нет такой', %L)$$, jpg(100)), '22023', 'kit not in catalog', 'Ф2: позиции нет в каталоге');
select throws_ok($$select public.eq_photo_set('Шапка', 'не base64 !!!')$$, '22023', 'bad photo', 'Ф2: не base64');
select throws_ok(format($$select public.eq_photo_set('Шапка', %L)$$, encode('\x89504e470d0a1a0a'::bytea, 'base64')), '22023', 'bad photo', 'Ф2: не JPEG (PNG)');
select throws_ok(format($$select public.eq_photo_set('Шапка', %L)$$, jpg(204800)), '22023', 'bad photo', 'Ф2: больше 200 КБ');
select throws_ok(format($$select public.eq_photo_set('Шапка', %L)$$, jpg_exif_late()), '22023', 'bad photo', 'Ф2: Exif в любом месте файла');
select is((select size_bytes from public.eq_photo_list()), 2004, 'Ф2: после отказов фото не изменилось');
select is((select count(*)::int from public.audit_log where action = 'eq_photo_set'), 2, 'Ф2: две записи в журнале, без байтов');

-- Ф4/Ф5, Ф7: родитель читает свой клуб; админ клуба 2 ничего не видит и не меняет
select as_user(tx(13));
select is((select count(*)::int from public.eq_photo_list()), 1, 'Ф4: родитель видит список');
select as_user(tx(11));
select is((select count(*)::int from public.eq_photo_list()), 0, 'Ф7: админ клуба 2 не видит фото клуба 1');
select is(public.eq_photo_get('Шапка'), null, 'Ф7: get чужого клуба возвращает null');
select lives_ok($$select public.eq_photo_remove('Шапка')$$, 'Ф7: чужой админ вызывает remove без эффекта');
select as_user(tx(10));
select is((select count(*)::int from public.eq_photo_list()), 1, 'Ф7: фото клуба 1 осталось');

-- Ф3: удаление
select lives_ok($$select public.eq_photo_remove('Шапка')$$, 'Ф3: администратор удаляет фото');
select is((select count(*)::int from public.eq_photo_list()), 0, 'Ф3: список пуст');
select is(public.eq_photo_get('Шапка'), null, 'Ф3: get возвращает null');
select lives_ok($$select public.eq_photo_remove('Шапка')$$, 'Ф3: повторное удаление не ошибка');
select is((select count(*)::int from public.audit_log where action = 'eq_photo_remove'), 1, 'Ф3: в журнале одно удаление');

select * from finish();
rollback;
