-- pgTAP: #951, третья пачка (0482): проверки доступа и публичная карточка на search_path = ''. Условия: docs/acceptance/security-951-batch3-0482.md (П1–П6).
-- Фикстуры вымышленные. Ответы по ролям заданы явно и те же, что до миграции; подмена через pg_temp их не меняет.
begin;
create extension if not exists pgtap;
select no_plan();
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0482-' || lpad(n::text, 12, '0'))::uuid $$;
create temp table fns(sig text primary key);
insert into fns values ('camp_assert_admin()'), ('camp_documents_can_read(uuid)'), ('camp_is_confirmed(uuid,uuid)'), ('camp_participant_mine(uuid)'), ('club_event_assert_admin()'),
  ('consent_current_version(text)'), ('consent_new_model_for(uuid,uuid)'), ('eq_assert_admin()'), ('event_assert_admin()'), ('event_assert_staff()'), ('has_consent(uuid,uuid,text)'), ('ind_assert_admin()'),
  ('match_assert_fees(uuid)'), ('parent_access_ok(uuid,uuid)'), ('parental_consent_link_check(uuid,uuid)'), ('pcl_parent_ok(uuid)'), ('player_team_of(uuid)'), ('public_player_card(text)'),
  ('rsvp_assert_staff(uuid)'), ('sdc_check_access(uuid)'), ('tl_assert_admin()');

-- П1 и П2: режим, путь поиска, права; повторное применение на базе с правами Supabase по умолчанию ничего не меняет
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create temp table before_ as select p.oid, p.proacl::text as acl, md5(pg_get_functiondef(p.oid)) as def from fns f join pg_proc p on p.oid = to_regprocedure('public.' || f.sig);
\i db/migrations/0482_definer_access_checks.sql
select is((select count(*)::int from before_), 21, 'П1: все 21 функций на месте');
select is((select count(*)::int from before_ b join pg_proc p on p.oid = b.oid where p.prosecdef and p.proconfig = array['search_path=""']), 21, 'П1: SECURITY DEFINER и пустой search_path');
select is((select count(*)::int from before_ b join pg_proc p on p.oid = b.oid where p.proacl::text is distinct from b.acl or md5(pg_get_functiondef(p.oid)) <> b.def), 0, 'П2: повторное применение не меняет ни права, ни тела');
select is((select string_agg(f.sig || ':' || r, ', ' order by f.sig, r) from fns f, unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, to_regprocedure('public.' || f.sig), 'execute')),
  'consent_current_version(text):authenticated, public_player_card(text):anon, public_player_card(text):authenticated', 'П2: снаружи по-прежнему вызываются только публичная карточка и номер версии согласия');

-- Два клуба. 1 админ, 2 тренер, 3 родитель, 4 посторонний, 5 администратор площадки, 6 родитель с отозванным согласием; 11 и 12 админ и родитель клуба Б.
set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.u(100), 'Клуб А482'), (pg_temp.u(200), 'Клуб Б482');
insert into club_profile (club_id, title, short_title, bot_username, time_zone) values (pg_temp.u(100), 'Клуб А482', 'А482', 'a482bot', 'Asia/Tbilisi'), (pg_temp.u(200), 'Клуб Б482', 'Б482', 'b482bot', 'Asia/Tbilisi') on conflict (club_id) do nothing;
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.u(1), 48201, 'Админ', true, pg_temp.u(100)), (pg_temp.u(2), 48202, 'Тренер', false, pg_temp.u(100)), (pg_temp.u(3), 48203, 'Родитель', false, pg_temp.u(100)),
  (pg_temp.u(4), 48204, 'Посторонний', false, null), (pg_temp.u(5), 48205, 'Площадка', false, pg_temp.u(100)), (pg_temp.u(6), 48206, 'Отозвал', false, pg_temp.u(100)),
  (pg_temp.u(11), 48211, 'Админ Б', true, pg_temp.u(200)), (pg_temp.u(12), 48212, 'Родитель Б', false, pg_temp.u(200));
insert into groups (id, club_id, name, location) values (pg_temp.u(21), pg_temp.u(100), 'U10-A', 'Isani'), (pg_temp.u(22), pg_temp.u(200), 'U10-A', 'Isani');
insert into coach_groups (user_id, group_id) values (pg_temp.u(2), pg_temp.u(21));
insert into location_admins (user_id, location) values (pg_temp.u(5), 'Surami');
insert into players (id, club_id, group_id, full_name, status, birth_date) values (pg_temp.u(31), pg_temp.u(100), pg_temp.u(21), 'Альфа Игрок', 'active', '2016-05-05'), (pg_temp.u(32), pg_temp.u(200), pg_temp.u(22), 'Бета Игрок', 'active', '2017-05-05');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (pg_temp.u(31), pg_temp.u(3), 'v1', now(), null), (pg_temp.u(31), pg_temp.u(6), 'v1', now(), now()), (pg_temp.u(32), pg_temp.u(12), 'v1', now(), null);
insert into camps (id, club_id, name, starts_on, ends_on, location, slug, active) values (pg_temp.u(41), pg_temp.u(100), 'Сбор', current_date + 5, current_date + 15, 'Surami', 'camp-0482', true);
insert into camp_participants (id, camp_id, player_id, guest_name, amount, owner_user_id, status) values
  (pg_temp.u(42), pg_temp.u(41), pg_temp.u(31), null, 300, null, 'registered'), (pg_temp.u(43), pg_temp.u(41), null, 'Гость', 300, pg_temp.u(4), 'cancelled');
insert into tournaments (id, club_id, team, kind, name, fee) values (pg_temp.u(51), pg_temp.u(100), 'U10-A', 'championship', 'Чемпионат', 0), (pg_temp.u(52), pg_temp.u(100), 'U10-A', 'cup', 'Кубок', 0);
insert into matches (id, club_id, played_on, team, kind, tournament_id, lifecycle_status, starts_at) values
  (pg_temp.u(61), pg_temp.u(100), current_date, 'U10-A', 'friendly', null, 'published', now()), (pg_temp.u(62), pg_temp.u(100), current_date, 'U10-A', 'game', pg_temp.u(51), 'published', now()),
  (pg_temp.u(63), pg_temp.u(100), current_date, 'U10-A', 'game', pg_temp.u(52), 'published', now());
insert into player_profiles (player_id, first_name, last_name, primary_position, jersey_number, jersey_team, jersey_season_start) values
  (pg_temp.u(31), 'Альфа', 'Игрок', 'GK', 7, public.player_team_of(pg_temp.u(31)), public.current_season_start(public.tbilisi_day((select public.club_tz()), now()))), (pg_temp.u(32), 'Бета', 'Игрок', 'GK', null, null, null);
insert into player_card_links (player_id, token_hash, show_first_name, show_last_name, show_position, show_number, show_group, show_birth_year) values
  (pg_temp.u(31), sha256(convert_to('token-0482-alpha-alpha-alpha', 'UTF8')), true, true, true, true, true, true), (pg_temp.u(32), sha256(convert_to('token-0482-beta-beta-beta-be', 'UTF8')), true, false, false, false, false, false);
set local session_replication_role = origin;

create function pg_temp.try(q text) returns text language plpgsql as $$
declare res text;
begin
  execute q into res;
  return coalesce(nullif(res, ''), 'ok');
exception when others then return sqlstate;
end $$;
-- ответы всех проверок по ролям: админ, тренер, родитель, посторонний, площадка, без входа
create function pg_temp.answers() returns table (what text, res text) language plpgsql as $$
declare q record; w record; a text[];
begin
  for q in select * from (values
    ('admin', 'select public.camp_assert_admin()'), ('admin eq', 'select public.eq_assert_admin()'), ('admin ind', 'select public.ind_assert_admin()'), ('admin tl', 'select public.tl_assert_admin()'),
    ('admin event', 'select public.event_assert_admin()'), ('admin club_event', 'select (public.club_event_assert_admin() = pg_temp.u(100))::text'), ('staff event', 'select public.event_assert_staff()'),
    ('staff rsvp', 'select public.rsvp_assert_staff(pg_temp.u(100))'), ('staff rsvp чужой клуб', 'select public.rsvp_assert_staff(pg_temp.u(200))'),
    ('sdc', 'select public.sdc_check_access(pg_temp.u(21))'), ('sdc чужой клуб', 'select public.sdc_check_access(pg_temp.u(22))'),
    ('fees товарищеский', 'select public.match_assert_fees(pg_temp.u(61))'), ('fees чемпионат', 'select public.match_assert_fees(pg_temp.u(62))'), ('fees кубок', 'select public.match_assert_fees(pg_temp.u(63))'),
    ('документы сбора', 'select public.camp_documents_can_read(pg_temp.u(41))::text'), ('участник мой', 'select public.camp_participant_mine(pg_temp.u(42))::text'), ('гость мой', 'select public.camp_participant_mine(pg_temp.u(43))::text'),
    ('карточка родителя', 'select public.pcl_parent_ok(pg_temp.u(31))::text'), ('карточка чужого', 'select public.pcl_parent_ok(pg_temp.u(32))::text')) v(n, s)
  loop
    a := '{}';
    for w in select * from (values (1, '1'), (2, '2'), (3, '3'), (4, '4'), (5, '5'), (6, null)) v(o, i) order by o loop
      perform set_config('request.jwt.claims', case when w.i is null then '{}' else json_build_object('sub', pg_temp.u(w.i::int), 'role', 'authenticated')::text end, true);
      a := a || pg_temp.try(q.s);
    end loop;
    what := q.n; res := array_to_string(a, ' '); return next;
  end loop;
  perform set_config('request.jwt.claims', '{}', true);
end $$;
create temp table want(what text, res text);
insert into want values
  ('admin', 'ok 42501 42501 42501 42501 42501'), ('admin eq', 'ok 42501 42501 42501 42501 42501'), ('admin ind', 'ok 42501 42501 42501 42501 42501'), ('admin tl', 'ok 42501 42501 42501 42501 42501'),
  ('admin event', 'ok 42501 42501 42501 42501 42501'), ('admin club_event', 'true 42501 42501 42501 42501 42501'), ('staff event', 'ok ok 42501 42501 42501 42501'),
  ('staff rsvp', 'ok ok 42501 42501 42501 42501'), ('staff rsvp чужой клуб', '42501 42501 42501 42501 42501 42501'), ('sdc', 'ok ok 42501 42501 42501 42501'), ('sdc чужой клуб', '42501 42501 42501 42501 42501 42501'),
  ('fees товарищеский', 'ok ok 42501 42501 42501 42501'), ('fees чемпионат', 'ok 42501 42501 42501 42501 42501'), ('fees кубок', 'ok ok 42501 42501 42501 42501'),
  ('документы сбора', 'true false true false true false'), ('участник мой', 'false false true false false false'), ('гость мой', 'false false false true false false'),
  ('карточка родителя', 'false false true false false false'), ('карточка чужого', 'false false false false false false');
create function pg_temp.consents() returns text language sql as $$
  select concat_ws(' ', public.parent_access_ok(pg_temp.u(3), pg_temp.u(31)), public.parent_access_ok(pg_temp.u(6), pg_temp.u(31)), public.parent_access_ok(pg_temp.u(4), pg_temp.u(31)),
    public.camp_is_confirmed(pg_temp.u(41), pg_temp.u(3)), public.camp_is_confirmed(pg_temp.u(41), pg_temp.u(6)), public.camp_is_confirmed(pg_temp.u(41), pg_temp.u(4)), public.camp_is_confirmed(pg_temp.u(41), null))
$$;

-- П4: подмена таблиц через pg_temp. Проверяется до первых вызовов, иначе сохраненный план скрыл бы подмену. Каждая строка подмены открывала бы доступ чужому.
create temp table camp_participants as select * from public.camp_participants with no data;
insert into pg_temp.camp_participants (id, camp_id, amount, owner_user_id, status) select x, pg_temp.u(41), 1, pg_temp.u(o), 'registered' from (values (pg_temp.u(42), 1), (pg_temp.u(42), 2), (pg_temp.u(43), 5)) v(x, o);
insert into pg_temp.camp_participants (id, camp_id, amount, owner_user_id, status) values (pg_temp.u(44), pg_temp.u(41), 1, pg_temp.u(6), 'registered');
create temp table player_guardians as select * from public.player_guardians with no data;
insert into pg_temp.player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.u(31), pg_temp.u(4), 'x', now()), (pg_temp.u(31), pg_temp.u(6), 'x', now()), (pg_temp.u(32), pg_temp.u(3), 'x', now());
create temp table users as select * from public.users;
update pg_temp.users set is_admin = true;
create temp table club_settings as select * from public.club_settings with no data;
insert into pg_temp.club_settings (club_id, key, value, scope) values (pg_temp.u(100), 'consent.mode', 'all', '');
create temp table matches as select * from public.matches where false;
create temp table tournaments as select * from public.tournaments where false;
create temp table player_card_links as select * from public.player_card_links where false;
create temp table players as select * from public.players where false;
set local search_path = pg_temp, public;
select results_eq('select what, res from pg_temp.answers() order by what', 'select what, res from pg_temp.want order by what', 'П4: временные таблицы не меняют ни одного ответа');
select is(pg_temp.consents(), 't f f t f f f', 'П4: временные таблицы не меняют доступ родителя и участника сбора');
select is(public.public_player_card('token-0482-alpha-alpha-alpha') ->> 'first_name', 'Альфа', 'П4: временные таблицы не мешают публичной карточке');
reset search_path;
drop table pg_temp.camp_participants, pg_temp.player_guardians, pg_temp.users, pg_temp.club_settings, pg_temp.matches, pg_temp.tournaments, pg_temp.player_card_links, pg_temp.players;

-- П3: те же ответы без подмены
select results_eq('select what, res from pg_temp.answers() order by what', 'select what, res from want order by what', 'П3: ответы по ролям прежние');
select is(pg_temp.consents(), 't f f t f f f', 'П3: доступ родителя, отозванное согласие, участник сбора');
select lives_ok($$select public.parental_consent_link_check(pg_temp.u(3), pg_temp.u(31))$$, 'П3: связь родителя с ребенком найдена');
select throws_ok($$select public.parental_consent_link_check(pg_temp.u(4), pg_temp.u(31))$$, '23503', null, 'П3: без связи прежний отказ');
-- новая модель согласий: режим «тест» действует только для родителя из списка, режим «все» требует записи согласия
insert into club_settings (club_id, key, value, scope) values (pg_temp.u(100), 'consent.mode', 'test', '') on conflict (club_id, key, scope) do update set value = excluded.value;
insert into consent_test_parents (parent_user_id) values (pg_temp.u(3));
select is(concat_ws(' ', public.consent_new_model_for(pg_temp.u(3), pg_temp.u(31)), public.consent_new_model_for(pg_temp.u(6), pg_temp.u(31)), public.consent_new_model_for(pg_temp.u(3), pg_temp.u(32))), 't f f', 'П3: режим «тест» по списку родителей и клубу ребенка');
select is(concat_ws(' ', public.has_consent(pg_temp.u(3), pg_temp.u(31), 'data_processing'), public.parent_access_ok(pg_temp.u(3), pg_temp.u(31))), 'f f', 'П3: в новой модели без записи согласия доступа нет');

-- действующая версия согласия: будущая не берется; с записью о ней доступ в новой модели есть
set local session_replication_role = replica;
insert into consent_doc_versions (id, consent_type, version, effective_from) values
  (pg_temp.u(71), 'data_processing', 'v-0482-now', now() - interval '1 second'), (pg_temp.u(72), 'data_processing', 'v-0482-later', now() + interval '1 day');
insert into parental_consents (parent_user_id, player_id, consent_type, version_id, status, granted_at, last_event_id) values (pg_temp.u(3), pg_temp.u(31), 'data_processing', pg_temp.u(71), 'granted', now(), 482001);
set local session_replication_role = origin;
select is(concat_ws(' ', public.has_consent(pg_temp.u(3), pg_temp.u(31), 'data_processing'), public.parent_access_ok(pg_temp.u(3), pg_temp.u(31))), 't t', 'П3: с согласием на действующую версию доступ есть');
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(3), 'role', 'authenticated')::text, true);
select is(public.consent_current_version('data_processing')::text, '00000000-0000-0000-0482-000000000071', '[public.consent_current_version(text)] direct');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(12), 'role', 'authenticated')::text, true);
select is(public.consent_current_version('data_processing')::text, '00000000-0000-0000-0482-000000000071', '[public.consent_current_version(text)] cross-club'); -- версии общие, данных клуба в ответе нет
select is(public.consent_current_version('нет такого'), null, '[public.consent_current_version(text)] legacy: неизвестный вид');
reset role;
select set_config('request.jwt.claims', '{}', true);
set local session_replication_role = replica;
delete from parental_consents where parent_user_id = pg_temp.u(3);
set local session_replication_role = origin;

-- П5: публичная карточка: гость получает только данные своего токена
set local role anon;
select is(public.public_player_card('token-0482-alpha-alpha-alpha'), null, '[public.public_player_card(text)] legacy: без действующего согласия карточки нет');
reset role;
delete from consent_test_parents where parent_user_id = pg_temp.u(3);
set local role anon;
select is(public.public_player_card('token-0482-alpha-alpha-alpha') - 'theme', '{"first_name": "Альфа", "last_name": "Игрок", "position": "GK", "number": 7, "group": "U10-A", "birth_year": 2016, "club": "А482"}'::jsonb, '[public.public_player_card(text)] direct');
select is(public.public_player_card('token-0482-beta-beta-beta-be') - 'theme', '{"first_name": "Бета", "club": "Б482"}'::jsonb, '[public.public_player_card(text)] cross-club');
select is(public.public_player_card('token-0482-unknown-unknown-u'), null, 'П5: неизвестный токен');
reset role;
select * from finish();
rollback;
