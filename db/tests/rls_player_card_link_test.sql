-- pgTAP: публичная ссылка на карточку игрока (К3, миграция 0273). Условия: docs/PLAYER_CARD_PUBLIC_ACCEPTANCE.md (П1.1–П1.11).
-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты пересоздаются после alter default privileges.
begin;
create extension if not exists pgtap;
select plan(70);

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists public_player_card(text);
drop function if exists player_card_link_get(uuid);
drop function if exists player_card_link_create(uuid, jsonb);
drop function if exists player_card_link_set(uuid, jsonb);
drop function if exists player_card_link_revoke(uuid);
drop function if exists player_card_link_regen(uuid);
drop function if exists pcl_parent_ok(uuid);
drop function if exists pcl_new_token();
drop function if exists pcl_fields_ok(jsonb);
drop table if exists player_card_links;
\i db/migrations/0273_player_card_link.sql

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;
create function keys_of(j jsonb) returns text language sql immutable as $$ select coalesce(string_agg(k, ',' order by k), '') from jsonb_object_keys(j) k $$;

-- Клуб 1, группа 2; админ 10, тренер 11; родители 21 (игрок 31), 22 (игрок 32), 23 (отозван у игрока 31), 24 (без связи); ребёнок 41 (игрок 31).
insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U10-A');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (tx(10), 9010, 'Админ', true, tx(1), null), (tx(11), 9011, 'Тренер', false, tx(1), null),
  (tx(21), 9021, 'Р21', false, tx(1), null), (tx(22), 9022, 'Р22', false, tx(1), null), (tx(23), 9023, 'Р23', false, tx(1), null), (tx(24), 9024, 'Р24', false, tx(1), null),
  (tx(41), 9041, 'Ребёнок 31', false, tx(1), 'child');
insert into coach_groups (user_id, group_id) values (tx(11), tx(2));
insert into players (id, club_id, group_id, full_name, birth_date) values (tx(31), tx(1), tx(2), 'Синтетик Альфа', '2016-05-05'), (tx(32), tx(1), tx(2), 'Синтетик Бета', '2016-06-06');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (tx(31), tx(21), 'lawyer-2026-11-v1', now()), (tx(32), tx(22), 'lawyer-2026-11-v1', now());
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (tx(31), tx(23), 'lawyer-2026-11-v1', now() - interval '30 days', now() - interval '20 days');
insert into child_links (user_id, player_id) values (tx(41), tx(31));
update player_profiles set first_name = 'Альфа', last_name = 'Синтетик', primary_position = 'Нападающий', jersey_number = 10 where player_id = tx(31);

-- П1.1: таблица закрыта, в том числе при привилегиях по умолчанию
select is(has_table_privilege('authenticated', 'public.player_card_links', 'select'), false, 'П1.1: у authenticated нет SELECT на таблицу');
select is(has_table_privilege('authenticated', 'public.player_card_links', 'insert'), false, 'П1.1: нет INSERT');
select is(has_table_privilege('authenticated', 'public.player_card_links', 'update'), false, 'П1.1: нет UPDATE');
select is(has_table_privilege('authenticated', 'public.player_card_links', 'delete'), false, 'П1.1: нет DELETE');
select is(has_table_privilege('anon', 'public.player_card_links', 'select'), false, 'П1.1: у anon нет SELECT');
select is(has_table_privilege('service_role', 'public.player_card_links', 'select'), false, 'П1.1: у service_role нет SELECT');
select is((select relrowsecurity from pg_class where oid = 'public.player_card_links'::regclass), true, 'П1.1: RLS включён');

-- П1.11: права на функции
select is(has_function_privilege('authenticated', 'public.player_card_link_create(uuid,jsonb)', 'execute'), true, 'П1.11: authenticated управляет ссылкой');
select is(has_function_privilege('anon', 'public.player_card_link_create(uuid,jsonb)', 'execute'), false, 'П1.11: anon не создаёт');
select is(has_function_privilege('anon', 'public.player_card_link_get(uuid)', 'execute'), false, 'П1.11: anon не читает состояние');
select is(has_function_privilege('anon', 'public.public_player_card(text)', 'execute'), true, 'П1.11: anon читает публичную выдачу');
select is(has_function_privilege('authenticated', 'public.public_player_card(text)', 'execute'), true, 'П1.11: authenticated читает публичную выдачу');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('pcl_fields_ok', 'pcl_new_token', 'pcl_parent_ok')
            and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 0, 'П1.11: внутренние функции закрыты');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('player_card_link_get', 'player_card_link_create', 'player_card_link_set', 'player_card_link_revoke', 'player_card_link_regen', 'public_player_card')
            and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']), 6, 'П1.11: security definer и закрытый search_path');

-- Отказы: ребёнок, тренер, админ, чужой родитель, родитель без связи, отозванный доступ, anon
select as_user(tx(41));
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.4: ребёнок не создаёт');
select as_user(tx(11));
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.4: тренер не создаёт');
select as_user(tx(10));
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.4: администратор не создаёт');
select as_user(tx(22));
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.4: чужой родитель не создаёт');
select as_user(tx(24));
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.4: родитель без связи не создаёт');
select as_user(tx(23));
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.4: родитель с отозванным доступом не создаёт');
select as_anon();
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.4: anon не создаёт');
reset role;
select is((select count(*)::int from player_card_links), 0, 'П1.4: после отказов ссылок нет');

-- Набор полей
select as_user(tx(21));
select throws_ok($$select player_card_link_create(tx(31), '{}')$$, '22023', 'bad fields', 'П1.4: пустой набор отклонён');
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": false}')$$, '22023', 'bad fields', 'П1.4: все поля выключены: отклонено');
select throws_ok($$select player_card_link_create(tx(31), '{"last_name": true}')$$, '22023', 'bad fields', 'П1.4: фамилию включить нельзя');
select throws_ok($$select player_card_link_create(tx(31), '{"photo": true}')$$, '22023', 'bad fields', 'П1.4: фото включить нельзя');
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": "yes"}')$$, '22023', 'bad fields', 'П1.4: не булево значение отклонено');
select throws_ok($$select player_card_link_create(tx(31), null)$$, '22023', 'bad fields', 'П1.4: пустое значение отклонено');

-- Выпуск
select set_config('pc.tok', player_card_link_create(tx(31), '{"first_name": true, "number": true}'), true);
select is(length(current_setting('pc.tok')), 64, 'П1.2: токен 64 символа (244 бита)');
select throws_ok($$select player_card_link_create(tx(31), '{"first_name": true}')$$, '23505', 'link exists', 'П1.4: при активной ссылке повторный выпуск отклонён');
reset role;
select is((select count(*)::int from player_card_links where token_hash = sha256(convert_to(current_setting('pc.tok'), 'UTF8'))), 1, 'П1.2: в базе хэш токена');
select is((select count(*)::int from audit_log where action like 'player_card_link%' and (coalesce(after::text, '') || coalesce(before::text, '')) like '%' || current_setting('pc.tok') || '%'), 0, 'П1.7: токена в журнале нет');
select is((select count(*)::int from audit_log where action = 'player_card_link_create' and entity_id = tx(31)), 1, 'П1.7: выпуск записан в журнал');

select is((select count(*)::int from audit_log where action = 'player_card_link_create' and entity_id = tx(31) and before is null and after is null), 1, 'П1.7: запись о выпуске без значений полей (нет ключа fields)');

-- Состояние для родителя
select as_user(tx(21));
select is(player_card_link_get(tx(31)), '{"active": true, "fields": {"first_name": true, "position": false, "number": true, "group": false, "birth_year": false}}'::jsonb, 'П1.3: состояние без токена');
select is(player_card_link_get(tx(31)) ? 'token', false, 'П1.3: токен не возвращается');
select as_user(tx(22));
select throws_ok($$select player_card_link_get(tx(31))$$, '42501', null, 'П1.3: чужой родитель не читает состояние');
select as_user(tx(41));
select throws_ok($$select player_card_link_get(tx(31))$$, '42501', null, 'П1.3: ребёнок не читает состояние');

-- Публичная выдача: только включённые поля, нет player_id, нет фамилии
select as_anon();
select is(keys_of(public_player_card(current_setting('pc.tok'))), 'first_name,number,season', 'П1.8: только включённые поля и сезон');
select is(public_player_card(current_setting('pc.tok')) ->> 'first_name', 'Альфа', 'П1.8: имя без фамилии');
select is((public_player_card(current_setting('pc.tok')) ->> 'number')::int, 10, 'П1.8: номер');
select is(public_player_card(current_setting('pc.tok')) ->> 'season' ~ '^[0-9]{4}/[0-9]{2}$', true, 'П1.8: сезон в формате 2026/27');
select is(public_player_card(current_setting('pc.tok'))::text like '%' || tx(31)::text || '%', false, 'П1.8: player_id в ответе нет');

-- Неизвестные токены: один ответ
select is(public_player_card('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'), null, 'П1.8: неизвестный токен: null');
select is(public_player_card(''), null, 'П1.8: пустой токен: null');
select is(public_player_card('abc'), null, 'П1.8: короткий токен: null');
select is(public_player_card(null), null, 'П1.8: null: null');

-- Смена полей
select as_user(tx(21));
select lives_ok($$select player_card_link_set(tx(31), '{"first_name": true, "position": true, "group": true, "birth_year": true}')$$, 'П1.5: родитель меняет поля');
select throws_ok($$select player_card_link_set(tx(31), '{"first_name": false}')$$, '22023', 'bad fields', 'П1.5: пустой набор при смене отклонён');
select as_user(tx(22));
select throws_ok($$select player_card_link_set(tx(31), '{"first_name": true}')$$, '42501', null, 'П1.5: чужой родитель не меняет поля');
select as_anon();
select is(keys_of(public_player_card(current_setting('pc.tok'))), 'birth_year,first_name,group,position,season', 'П1.5: токен прежний, поля новые');
select is((public_player_card(current_setting('pc.tok')) ->> 'birth_year')::int, 2016, 'П1.8: год рождения');
select is(public_player_card(current_setting('pc.tok')) ->> 'group', 'U10-A', 'П1.8: группа');

reset role;
select is((select count(*)::int from audit_log where action = 'player_card_link_set' and entity_id = tx(31) and before is null and after is null), 1, 'П1.7: запись о смене полей без значений полей');

-- Игрок без имени: ключ не выводится и не подменяется полным именем
reset role;
update player_profiles set first_name = null, last_name = null where player_id = tx(31);
select as_anon();
select is(keys_of(public_player_card(current_setting('pc.tok'))), 'birth_year,group,position,season', 'П1.8: нет имени: ключа first_name нет, полное имя не подставляется');
reset role;
update player_profiles set first_name = 'Альфа', last_name = 'Синтетик' where player_id = tx(31);

-- Автоотключение: отозван доступ единственного родителя, неактивный игрок
update player_guardians set consent_revoked_at = now() where player_id = tx(31) and user_id = tx(21);
select as_anon();
select is(public_player_card(current_setting('pc.tok')), null, 'П1.9: у всех родителей нет доступа: ссылка не работает');
reset role;
update player_guardians set consent_revoked_at = null where player_id = tx(31) and user_id = tx(21);
update players set status = 'inactive' where id = tx(31);
select as_anon();
select is(public_player_card(current_setting('pc.tok')), null, 'П1.9: неактивный игрок: ссылка не работает');
reset role;
update players set status = 'active' where id = tx(31);
select as_anon();
select isnt(public_player_card(current_setting('pc.tok')), null, 'П1.9: после возврата доступа ссылка снова работает');

-- Перевыпуск
select as_user(tx(21));
select set_config('pc.tok2', player_card_link_regen(tx(31)), true);
select as_anon();
select is(public_player_card(current_setting('pc.tok')), null, 'П1.6: старый токен после перевыпуска не работает');
select is(keys_of(public_player_card(current_setting('pc.tok2'))), 'birth_year,first_name,group,position,season', 'П1.6: новый токен, поля сохранены');
select as_user(tx(22));
select throws_ok($$select player_card_link_regen(tx(31))$$, '42501', null, 'П1.6: чужой родитель не перевыпускает');

-- Отключение
select as_user(tx(21));
select lives_ok($$select player_card_link_revoke(tx(31))$$, 'П1.6: родитель отключает ссылку');
select lives_ok($$select player_card_link_revoke(tx(31))$$, 'П1.6: повторное отключение безопасно');
select is(player_card_link_get(tx(31)), '{"active": false}'::jsonb, 'П1.3: после отключения ссылки нет');
select throws_ok($$select player_card_link_set(tx(31), '{"first_name": true}')$$, 'P0002', 'no active link', 'П1.5: поля отключённой ссылки не меняются');
select throws_ok($$select player_card_link_regen(tx(31))$$, 'P0002', 'no active link', 'П1.6: отключённую ссылку не перевыпускают');
select as_anon();
select is(public_player_card(current_setting('pc.tok2')), null, 'П1.6: отключённая ссылка: тот же null, что у неизвестной');
reset role;
select is((select count(*)::int from audit_log where action = 'player_card_link_revoke' and entity_id = tx(31)), 1, 'П1.7: в журнале одно отключение');

-- Новый выпуск после отключения
select as_user(tx(21));
select set_config('pc.tok3', player_card_link_create(tx(31), '{"position": true}'), true);
select as_anon();
select is(keys_of(public_player_card(current_setting('pc.tok3'))), 'position,season', 'П1.4: новый выпуск после отключения');
select is(public_player_card(current_setting('pc.tok2')), null, 'П1.4: прежние токены остаются мёртвыми');

select * from finish();
rollback;
