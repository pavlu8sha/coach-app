-- pgTAP: стиль публичной ссылки на карточку (миграция 0283). Условия: docs/PLAYER_CARD_LINK_THEME_ACCEPTANCE.md (Н1–Н5).
begin;
create extension if not exists pgtap;
select plan(29);

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists player_card_link_theme(uuid, text);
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
\i db/migrations/0283_player_card_link_theme.sql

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

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U10-A');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (tx(10), 9010, 'Админ', true, tx(1), null), (tx(11), 9011, 'Тренер', false, tx(1), null),
  (tx(21), 9021, 'Р21', false, tx(1), null), (tx(22), 9022, 'Р22', false, tx(1), null), (tx(41), 9041, 'Ребёнок 31', false, tx(1), 'child');
insert into coach_groups (user_id, group_id) values (tx(11), tx(2));
insert into players (id, club_id, group_id, full_name, birth_date) values (tx(31), tx(1), tx(2), 'Синтетик Альфа', '2016-05-05'), (tx(32), tx(1), tx(2), 'Синтетик Бета', '2016-06-06');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (tx(31), tx(21), 'lawyer-2026-11-v1', now()), (tx(32), tx(22), 'lawyer-2026-11-v1', now());
insert into child_links (user_id, player_id) values (tx(41), tx(31));
update player_profiles set first_name = 'Альфа', last_name = 'Синтетик' where player_id = tx(31);

select is(has_function_privilege('authenticated', 'public.player_card_link_theme(uuid,text)', 'execute'), true, 'Н5: authenticated меняет стиль');
select is(has_function_privilege('anon', 'public.player_card_link_theme(uuid,text)', 'execute'), false, 'Н5: anon не меняет стиль');

select as_user(tx(21));
select set_config('pc.tok', player_card_link_create(tx(31), '{"first_name": true}'), true);
select as_anon();
select is(public_player_card(current_setting('pc.tok')) ->> 'theme', 'classic', 'Н1: по умолчанию classic');
select as_user(tx(21));
select is(player_card_link_get(tx(31)) ->> 'theme', 'classic', 'Н4: родитель видит classic');

select lives_ok($$select player_card_link_theme(tx(31), 'premium')$$, 'Н2: родитель меняет стиль');
select as_anon();
select is(public_player_card(current_setting('pc.tok')) ->> 'theme', 'premium', 'Н4: публичная выдача отдаёт premium');
select is(public_player_card(current_setting('pc.tok')) ->> 'first_name', 'Альфа', 'Н3: поля и токен не изменились');
select is(public_player_card(current_setting('pc.tok')) ? 'last_name', false, 'К3: фамилия по умолчанию не показывается');
select as_user(tx(21));
select is(player_card_link_get(tx(31)) ->> 'theme', 'premium', 'Н4: родитель видит premium');
select is((player_card_link_get(tx(31)) -> 'fields' ->> 'last_name')::boolean, false, 'Н6: фамилия выключена по умолчанию');
select lives_ok($$select player_card_link_set(tx(31), '{"first_name": true, "last_name": true}')$$, 'Н6: родитель включает фамилию');
select is((player_card_link_get(tx(31)) -> 'fields' ->> 'last_name')::boolean, true, 'Н6: родитель видит включённую фамилию');
select as_anon();
select is(public_player_card(current_setting('pc.tok')) ->> 'last_name', 'Синтетик', 'Н6: фамилия на странице только после включения');
select is(public_player_card(current_setting('pc.tok')) ->> 'theme', 'premium', 'Н6: стиль после смены полей сохранился');
select as_user(tx(21));
select lives_ok($$select player_card_link_set(tx(31), '{"first_name": true}')$$, 'Н6: родитель выключает фамилию');
select as_anon();
select is(public_player_card(current_setting('pc.tok')) ? 'last_name', false, 'Н6: после выключения фамилии на странице нет');
select as_user(tx(21));
select lives_ok($$select player_card_link_theme(tx(31), 'premium')$$, 'Н3: повтор того же стиля безопасен');
select lives_ok($$select player_card_link_theme(tx(31), 'dynamic')$$, 'Н1: dynamic допустим');
select throws_ok($$select player_card_link_theme(tx(31), 'gold')$$, '22023', 'bad theme', 'Н2: неверный стиль');
select throws_ok($$select player_card_link_theme(tx(31), null)$$, '22023', 'bad theme', 'Н2: пустой стиль');
select throws_ok($$select player_card_link_theme(tx(32), 'premium')$$, '42501', 'forbidden', 'Н2: чужой игрок');

select as_user(tx(22));
select throws_ok($$select player_card_link_theme(tx(31), 'premium')$$, '42501', 'forbidden', 'Н2: чужой родитель');
select as_user(tx(41));
select throws_ok($$select player_card_link_theme(tx(31), 'premium')$$, '42501', 'forbidden', 'Н2: ребёнок');
select as_user(tx(11));
select throws_ok($$select player_card_link_theme(tx(31), 'premium')$$, '42501', 'forbidden', 'Н2: тренер');
select as_user(tx(10));
select throws_ok($$select player_card_link_theme(tx(31), 'premium')$$, '42501', 'forbidden', 'Н2: админ без родства');
select as_anon();
select throws_ok($$select player_card_link_theme(tx(31), 'premium')$$, '42501', null, 'Н5: anon отклонён');

select as_user(tx(21));
select player_card_link_revoke(tx(31));
select throws_ok($$select player_card_link_theme(tx(31), 'premium')$$, 'P0002', 'no active link', 'Н2: без активной ссылки');
reset role;
select is((select count(*)::int from audit_log where action = 'player_card_link_theme' and entity_id = tx(31)), 2, 'Н3: в журнале две смены (premium, dynamic), повтор не пишется');
select is((select count(*)::int from audit_log where action = 'player_card_link_theme' and entity_id = tx(31) and before is null and after is null), 2, 'Н3: записи без значений');

select * from finish();
rollback;
