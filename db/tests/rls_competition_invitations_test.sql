-- pgTAP: приглашения на соревнования (0478, #987). Условия: docs/acceptance/competition-invitations-0478.md (С1–С12).
begin;
create extension if not exists pgtap;
select no_plan();

-- Тела остальных функций до повторной установки (С12)
create temp table bodies as select p.oid::regprocedure::text as sig, md5(pg_get_functiondef(p.oid)) as h from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname not like '%competition%';
-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты создаются заново и получают их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
\i db/ops/rollback-0478-competition-invitations.sql
\i db/migrations/0478_competition_invitations.sql
select is((select count(*)::int from bodies b where b.h is distinct from (select md5(pg_get_functiondef(to_regprocedure(b.sig))))), 0, 'С12: тела остальных функций не изменились');

create function pg_temp.k(n int) returns uuid language sql immutable as $$ select ('04780000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(n), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.as_pg() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '{}', true); end $$;
-- День клуба через n дней: клуб живет в Нью-Йорке, чтобы ошибка с поясом была видна
create function pg_temp.d(n int) returns date language sql stable as $$ select (now() at time zone 'America/New_York')::date + n $$;
create function pg_temp.det(over jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('tournament_id', null, 'kind', 'cup', 'name', 'Кубок', 'starts_on', pg_temp.d(20), 'ends_on', pg_temp.d(21), 'starts_time', '10:00',
    'place', 'Парк', 'terms', 'Форма синяя', 'fee', 50, 'answer_until', null) || over $$;

-- 1, 2 клубы; 11.. пользователи; 31.. дети; 41.. турниры; 51.. соревнования
insert into clubs (id, name) values (pg_temp.k(1), 'Клуб 0478'), (pg_temp.k(2), 'Чужой клуб 0478');
insert into club_profile (club_id, time_zone, title) values (pg_temp.k(1), 'America/New_York', 'Клуб 0478'), (pg_temp.k(2), 'Asia/Tbilisi', 'Чужой')
  on conflict (club_id) do update set time_zone = excluded.time_zone;
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.k(11), 9478011, 'Админ', true, pg_temp.k(1)), (pg_temp.k(12), 9478012, 'Админ чужого клуба', true, pg_temp.k(2)),
  (pg_temp.k(13), 9478013, 'Мама Ани и Бори', false, pg_temp.k(1)), (pg_temp.k(14), 9478014, 'Папа Ани', false, pg_temp.k(1)),
  (pg_temp.k(15), 9478015, 'Родитель Вовы', false, pg_temp.k(1)), (pg_temp.k(16), 9478016, 'Отозвал согласие', false, pg_temp.k(1)),
  (pg_temp.k(17), 9478017, 'Тренер', false, pg_temp.k(1)), (pg_temp.k(18), 9478018, 'Ребенок', false, pg_temp.k(1)),
  (pg_temp.k(19), 9478019, 'Родитель чужого клуба', false, pg_temp.k(2));
insert into groups (id, club_id, name, location) values (pg_temp.k(25), pg_temp.k(1), 'U9 0478', 'Isani');
insert into players (id, club_id, full_name, status, group_id, birth_date) values
  (pg_temp.k(31), pg_temp.k(1), 'Аня', 'active', pg_temp.k(25), '2017-05-01'), (pg_temp.k(32), pg_temp.k(1), 'Боря', 'active', pg_temp.k(25), null),
  (pg_temp.k(33), pg_temp.k(1), 'Вова', 'active', null, null), (pg_temp.k(34), pg_temp.k(1), 'Ушедший', 'inactive', null, null),
  (pg_temp.k(35), pg_temp.k(1), 'Без родителя', 'active', pg_temp.k(25), null), (pg_temp.k(36), pg_temp.k(2), 'Чужой', 'active', null, null);
insert into child_links (player_id, user_id) values (pg_temp.k(31), pg_temp.k(18));
insert into coach_groups (user_id, group_id) values (pg_temp.k(17), pg_temp.k(25));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (pg_temp.k(31), pg_temp.k(13), 'parent', 'v1', now(), null), (pg_temp.k(32), pg_temp.k(13), 'parent', 'v1', now(), null),
  (pg_temp.k(31), pg_temp.k(14), 'parent', 'v1', now(), null), (pg_temp.k(33), pg_temp.k(15), 'parent', 'v1', now(), null),
  (pg_temp.k(31), pg_temp.k(16), 'parent', 'v1', now(), now()), (pg_temp.k(36), pg_temp.k(19), 'parent', 'v1', now(), null);
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values
  (pg_temp.k(41), pg_temp.k(1), 'U9', 'festival', 'Фестиваль', 70, pg_temp.d(30)), (pg_temp.k(42), pg_temp.k(2), 'U9', 'cup', 'Чужой кубок', 10, pg_temp.d(30)),
  (pg_temp.k(43), pg_temp.k(1), 'U9', 'cup', 'На удаление', 0, pg_temp.d(30));
insert into tournament_fees (tournament_id, player_id, amount) values (pg_temp.k(41), pg_temp.k(31), 70);
create temp table side as select (select count(*) from notifications) n, (select count(*) from match_invitations) mi, (select count(*) from club_event_participants) ce,
  (select md5(jsonb_agg(to_jsonb(f) order by f.player_id)::text) from tournament_fees f where f.tournament_id = pg_temp.k(41)) tf;

create temp table r (k text primary key, v jsonb); grant all on r to authenticated;
create function pg_temp.g(n int) returns jsonb language sql as $$ select public.competition_get(pg_temp.k(n)) $$;
create function pg_temp.rv(n int) returns int language sql as $$ select (public.competition_get(pg_temp.k(n)) ->> 'revision')::int $$;
create function pg_temp.tk(n int) returns text language sql as $$ select public.competition_get(pg_temp.k(n)) ->> 'terms_token' $$;
create function pg_temp.inv(n int, p int) returns jsonb language sql as $$ select x from jsonb_array_elements(public.competition_get(pg_temp.k(n)) -> 'invites') x where x ->> 'player_id' = pg_temp.k(p)::text $$;
create function pg_temp.mine(n int, p int) returns jsonb language sql as $$ select to_jsonb(m) from public.my_competition_invitations() m where m.competition_id = pg_temp.k(n) and m.player_id = pg_temp.k(p) $$;
create function pg_temp.say(n int, p int, a text) returns jsonb language sql as $$
  select public.competition_answer(pg_temp.k(n), pg_temp.k(p), a, pg_temp.mine(n, p) ->> 'terms_token', (pg_temp.mine(n, p) ->> 'rev')::int) $$;

-- ===== С1: таблицы и права =====
select is((select count(*)::int from unnest(array['competitions', 'competition_invites', 'competition_log']) t, unnest(array['anon', 'authenticated', 'service_role']) ro,
  unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p where has_table_privilege(ro, 'public.' || t, p)), 0, 'С1: клиентские роли не имеют прав на таблицы');
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.competitions'::regclass, 'public.competition_invites'::regclass, 'public.competition_log'::regclass)), 'С1: RLS включен');
select is((select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '%competition%' and has_function_privilege('authenticated', p.oid, 'execute')),
  'competition_answer,competition_cancel,competition_candidates,competition_delete_draft,competition_get,competition_history,competition_invites_set,competition_list,competition_publish,competition_save,my_competition_invitations',
  'С1: authenticated вызывает только 11 функций контракта');
select is((select count(*)::int from pg_proc p, unnest(array['anon', 'service_role']) ro where p.pronamespace = 'public'::regnamespace and p.proname like '%competition%' and has_function_privilege(ro, p.oid, 'execute')), 0, 'С1: anon и service_role не вызывают ничего');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '%competition%' and p.proconfig is distinct from array['search_path=""']), 0, 'С1: search_path пустой');
create temp table admin_calls (label text, q text); grant all on admin_calls to authenticated;
insert into admin_calls values
  ('candidates', 'select * from public.competition_candidates()'), ('list', 'select * from public.competition_list()'),
  ('get', format('select public.competition_get(%L)', pg_temp.k(51))), ('history', format('select * from public.competition_history(%L)', pg_temp.k(51))),
  ('save', format('select public.competition_save(%L, null, %L)', pg_temp.k(59), pg_temp.det())),
  ('invites', format('select public.competition_invites_set(%L, 1, array[%L]::uuid[])', pg_temp.k(51), pg_temp.k(31))),
  ('publish', format('select public.competition_publish(%L, 1, %L)', pg_temp.k(51), 'x')),
  ('cancel', format('select public.competition_cancel(%L, 1, %L)', pg_temp.k(51), 'x')), ('delete', format('select public.competition_delete_draft(%L)', pg_temp.k(51)));

-- ===== С3: создание =====
select pg_temp.as_user(11);
insert into r values ('new', competition_save(pg_temp.k(51), null, pg_temp.det()));
select is((select v - 'terms_token' from r where k = 'new'), '{"changed": true, "revision": 1, "reset": 0}'::jsonb, '[public.competition_save(uuid,integer,jsonb,boolean)] direct');
select is(competition_save(pg_temp.k(51), null, pg_temp.det()) - 'terms_token', '{"changed": false, "revision": 1, "reset": 0}'::jsonb, 'С3: повтор создания ничего не меняет');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(51), pg_temp.det('{"name":"Другой"}')), '40001', 'conflict', 'С3: тот же ID с другими данными без версии отклонен');
select throws_ok(format('select public.competition_save(%L, 1, %L)', pg_temp.k(58), pg_temp.det()), 'P0002', 'competition not found', 'С3: правка несуществующего');
select is((select count(*)::int from competition_list()), 1, '[public.competition_list()] direct');
select is(pg_temp.g(51) ->> 'state', 'draft', '[public.competition_get(uuid)] direct');
select is(pg_temp.g(51) ->> 'deadline', to_jsonb((pg_temp.d(20) + time '10:00') at time zone 'America/New_York') #>> '{}', 'С6: срок по умолчанию это начало по часам клуба');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(58), pg_temp.det() - 'fee'), '22023', 'bad details', 'пропущенный ключ отклонен, а не стерт');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(58), pg_temp.det(x::jsonb)), '22023', 'bad details', 'плохие данные: ' || x)
  from unnest(array['{"extra":1}', '{"kind":"party"}', '{"kind":null}', '{"name":"  "}', '{"name":null}', '{"name":5}', '{"fee":-1}', '{"fee":"50"}', '{"fee":1.005}', '{"fee":100000000}', '{"starts_on":"завтра"}', '{"starts_on":"infinity"}',
    '{"starts_on":null}', '{"ends_on":"2020-01-01"}', '{"starts_time":"25:99"}', '{"answer_until":"x"}', '{"answer_until":"2027-01-01T10:00Z"}', '{"starts_on":"tomorrow"}', '{"tournament_id":"x"}', '{"starts_on":"1999-01-01","ends_on":null}']) x;
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(58), pg_temp.det(jsonb_build_object('name', repeat('я', 201)))), '22023', 'bad details', 'длинное название');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(58), pg_temp.det(jsonb_build_object('terms', repeat('я', 2001)))), '22023', 'bad details', 'длинные условия');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(58), 'null'), '22023', 'bad details', 'json null вместо данных');
select throws_ok(format('select public.competition_save(null, null, %L)', pg_temp.det()), '22023', 'bad details', 'без ID');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(58), pg_temp.det(jsonb_build_object('answer_until', pg_temp.d(20) + time '10:01'))), '22023', 'bad deadline', 'С6: срок позже начала');

-- ===== С4: ручной список =====
select is((select string_agg(full_name || ':' || has_family, ',' order by full_name) from competition_candidates()), 'Аня:true,Без родителя:false,Боря:true,Вова:true', '[public.competition_candidates()] direct');
select is((select birth_year from competition_candidates() where full_name = 'Аня'), 2017, 'кандидат: год рождения');
select throws_ok(format('select public.competition_publish(%L, 1, %L)', pg_temp.k(51), pg_temp.tk(51)), '22023', 'incomplete details', 'С4: без детей не публикуется');
select throws_ok(format('select public.competition_invites_set(%L, 1, %L::uuid[])', pg_temp.k(51), a), '22023', 'bad players', 'С4: ' || l)
  from (values ('ушедший', array[pg_temp.k(34)]), ('чужой клуб', array[pg_temp.k(36)]), ('повтор', array[pg_temp.k(31), pg_temp.k(31)]), ('null внутри', array[pg_temp.k(31), null]), ('null', null::uuid[])) v(l, a);
select is(competition_invites_set(pg_temp.k(51), 1, array[pg_temp.k(31), pg_temp.k(32), pg_temp.k(33)]), '{"changed": true, "revision": 2, "added": 3, "removed": 0}'::jsonb, '[public.competition_invites_set(uuid,integer,uuid[])] direct');
select is(competition_invites_set(pg_temp.k(51), 1, array[pg_temp.k(33), pg_temp.k(32), pg_temp.k(31)]), '{"changed": false, "revision": 2, "added": 0, "removed": 0}'::jsonb, 'С4: повтор того же списка безопасен');
select throws_ok(format('select public.competition_invites_set(%L, 1, array[%L]::uuid[])', pg_temp.k(51), pg_temp.k(31)), '40001', 'conflict', 'С4: список со старой версией');
select is(jsonb_array_length(pg_temp.g(51) -> 'invites'), 3, 'С4: группа не подставляется, только выбранные');
select pg_temp.as_user(13);
select is((select count(*)::int from my_competition_invitations()), 0, 'С5: черновик семье не виден');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 1)', pg_temp.k(51), pg_temp.k(31), 'yes', 'x'), 'P0002', 'invitation not found', 'С5: на черновик ответить нельзя');
select pg_temp.as_user(11);
select throws_ok(format('select public.competition_publish(%L, 1, %L)', pg_temp.k(51), pg_temp.tk(51)), '40001', 'conflict', 'С4: публикация непроверенного списка');
select throws_ok(format('select public.competition_publish(%L, 2, %L)', pg_temp.k(51), 'old'), '40001', 'conflict', 'С4: публикация других условий');
select is(competition_publish(pg_temp.k(51), 2, pg_temp.tk(51)), '{"changed": true, "revision": 3}'::jsonb, '[public.competition_publish(uuid,integer,text)] direct');
select is(competition_publish(pg_temp.k(51), 2, pg_temp.tk(51)), '{"changed": false, "revision": 3}'::jsonb, 'С4: повтор публикации');

-- ===== С5: семья =====
select pg_temp.as_user(13);
select is((select string_agg(player_name || ':' || answer_state || ':' || can_answer, ',' order by player_name) from my_competition_invitations()), 'Аня:waiting:true,Боря:waiting:true', '[public.my_competition_invitations()] direct');
insert into r values ('m1', pg_temp.mine(51, 31));
select is(competition_answer(pg_temp.k(51), pg_temp.k(31), 'yes', (select v ->> 'terms_token' from r where k = 'm1'), (select (v ->> 'rev')::int from r where k = 'm1')) - 'answered_at', '{"changed": true, "answer": "yes", "rev": 2}'::jsonb, '[public.competition_answer(uuid,uuid,text,text,integer)] direct');
select is(competition_answer(pg_temp.k(51), pg_temp.k(31), 'yes', (select v ->> 'terms_token' from r where k = 'm1'), 1) ->> 'changed', 'false', 'С9: повтор своего ответа со старой версией безопасен');
select is(pg_temp.say(51, 32, 'no') ->> 'answer', 'no', 'С5: за второго ребенка ответ отдельный');
select is(pg_temp.mine(51, 31) ->> 'answer_state', 'yes', 'С5: ответ за Борю не тронул Аню');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 1)', pg_temp.k(51), pg_temp.k(33), 'yes', 'x'), '42501', 'forbidden', 'С5: за чужого ребенка нельзя');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 1)', pg_temp.k(51), pg_temp.k(31), x, 'x'), '22023', 'bad answer', 'плохой ответ') from unnest(array['maybe', null]) x;
select pg_temp.as_user(14);
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 1)', pg_temp.k(51), pg_temp.k(31), 'no', (select v ->> 'terms_token' from r where k = 'm1')), '40001', 'conflict', 'С9: второй родитель со старой версией');
select is(pg_temp.mine(51, 31) ->> 'answered_by_me', 'false', 'С9: видно, что ответил другой родитель');
select is(pg_temp.say(51, 31, 'no') ->> 'answer', 'no', 'С9: после обновления второй родитель меняет ответ');
select pg_temp.as_user(16);
select is((select count(*)::int from my_competition_invitations()), 0, 'С5: после отзыва согласия не видно');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 1)', pg_temp.k(51), pg_temp.k(31), 'yes', 'x'), '42501', 'forbidden', 'С5: после отзыва согласия не отвечает');
select pg_temp.as_user(11);
select is((select array[invited, waiting, reconfirm, confirmed, declined] from competition_list() where competition_id = pg_temp.k(51)), array[3, 1, 0, 0, 2], 'сводка: ждем 1, отказались 2');
select is(pg_temp.inv(51, 31) ->> 'answered_by_name', 'Папа Ани', 'администратор видит, кто ответил');
select is(pg_temp.rv(51), 3, 'ответы не меняют версию администратора');
select is((select string_agg(details ->> 'answer', ',' order by at) from competition_history(pg_temp.k(51), pg_temp.k(31)) where action = 'answered'), 'yes,no', '[public.competition_history(uuid,uuid)] direct');
select is((select details #>> '{terms,place}' from competition_history(pg_temp.k(51), pg_temp.k(31)) where action = 'answered' limit 1), 'Парк', 'С7: в истории условия, на которые ответили');

-- ===== С7: правка опубликованного =====
insert into r values ('tok', to_jsonb(pg_temp.tk(51)));
select is(competition_save(pg_temp.k(51), 3, pg_temp.det('{"name":"Кубок города"}')) - 'terms_token', '{"changed": true, "revision": 4, "reset": 0}'::jsonb, 'С7: название не существенное');
select is(to_jsonb(pg_temp.tk(51)), (select v from r where k = 'tok'), 'С7: отпечаток условий прежний');
select is(competition_save(pg_temp.k(51), 4, pg_temp.det(jsonb_build_object('name', 'Кубок города', 'answer_until', pg_temp.d(10) + time '18:00'))) ->> 'reset', '0', 'С7: срок ответа не существенный');
select throws_ok(format('select public.competition_save(%L, 5, %L)', pg_temp.k(51), pg_temp.det('{"place":"Стадион"}')), '55000', 'reconfirm required', 'С7: существенная правка без подтверждения');
select is(pg_temp.g(51) ->> 'place', 'Парк', 'С7: без подтверждения ничего не изменилось');
select is(competition_save(pg_temp.k(51), 5, pg_temp.det('{"place":"Стадион","fee":60}'), true) - 'terms_token', '{"changed": true, "revision": 6, "reset": 2}'::jsonb, 'С7: с подтверждением два ответа ждут повтора');
select is((select array[waiting, reconfirm, declined] from competition_list() where competition_id = pg_temp.k(51)), array[3, 2, 0], 'С7: сводка после правки');
select is(competition_save(pg_temp.k(51), 5, pg_temp.det('{"place":"Стадион","fee":60}'), true) ->> 'changed', 'false', 'С7: повтор правки после потерянного ответа');
select throws_ok(format('select public.competition_save(%L, 6, %L, true)', pg_temp.k(51), pg_temp.det('{"place":null}')), '22023', 'incomplete details', 'С7: у опубликованного нельзя стереть место');
select throws_ok(format('select public.competition_save(%L, 6, %L, true)', pg_temp.k(51), pg_temp.det('{"place":"Стадион","fee":60,"answer_until":"2026-01-01T10:00"}')), '55000', 'deadline passed', 'С6: срок в прошлом');
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 31) ->> 'answer_state', 'reconfirm', 'С7: семья видит просьбу подтвердить');
select is(pg_temp.mine(51, 31) ->> 'last_answer', 'no', 'С7: прошлый ответ виден');
select is(pg_temp.mine(51, 31) -> 'changed_fields', '["fee", "place"]'::jsonb, 'С7: что изменилось');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 3)', pg_temp.k(51), pg_temp.k(31), 'yes', (select v #>> '{}' from r where k = 'tok')), '40001', 'conditions changed', 'С7: согласие на старые условия отклонено');
select is(pg_temp.say(51, 31, 'no') ->> 'changed', 'true', 'С7: тот же ответ на новые условия это новый ответ');
select is(pg_temp.say(51, 32, 'yes') ->> 'changed', 'true', 'С7: Боря подтвержден');
select pg_temp.as_user(11);
select is((select string_agg(details ->> 'answer', ',' order by at) from competition_history(pg_temp.k(51), pg_temp.k(31)) where action = 'answered'), 'yes,no,no', 'С7: прежние ответы в истории');
select is((select details ->> 'reset' from competition_history(pg_temp.k(51)) where action = 'updated' order by at desc limit 1), '2', 'С7: правка в истории со счетом ответов');

-- Условия вернули ровно к прежним: прежние ответы не оживают
insert into r values ('tok6', to_jsonb(pg_temp.tk(51)));
select is(competition_save(pg_temp.k(51), 6, pg_temp.det('{"place":"Зал","fee":60}'), true) ->> 'reset', '2', 'С7: новая существенная правка');
select is(competition_save(pg_temp.k(51), 7, pg_temp.det('{"place":"Стадион","fee":60}')) - 'terms_token', '{"changed": true, "revision": 8, "reset": 0}'::jsonb, 'С7: место вернули');
select isnt(to_jsonb(pg_temp.tk(51)), (select v from r where k = 'tok6'), 'С7: после возврата условий отпечаток новый');
select is((select array[waiting, reconfirm, confirmed, declined] from competition_list() where competition_id = pg_temp.k(51)), array[3, 2, 0, 0], 'С7: место вернули к прежнему, старые ответы не действуют');
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 31) ->> 'answer_state', 'reconfirm', 'С7: семья видит статус повторного подтверждения');
select is(pg_temp.say(51, 31, 'no') ->> 'changed', 'true', 'С7: Аня ответила заново');
select is(pg_temp.say(51, 32, 'yes') ->> 'changed', 'true', 'С7: Боря ответил заново');
select pg_temp.as_user(11);
select is((select string_agg(details ->> 'answer', ',' order by at) from competition_history(pg_temp.k(51), pg_temp.k(31)) where action = 'answered'), 'yes,no,no,no', 'С7: вся история ответов сохранена');

-- ===== С8: отзыв и повторное приглашение =====
select is(competition_invites_set(pg_temp.k(51), 8, array[pg_temp.k(31), pg_temp.k(33)]), '{"changed": true, "revision": 9, "added": 0, "removed": 1}'::jsonb, 'С8: Боря отозван');
select is(pg_temp.inv(51, 32) ->> 'status', 'revoked', 'С8: у администратора остался отозванным');
select is(pg_temp.inv(51, 32) ->> 'answer_state', null, 'С8: у отозванного нет состояния ответа');
select is((select invited from competition_list() where competition_id = pg_temp.k(51)), 2, 'С8: отозванный не в сводке');
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 32), null, 'С8: семья отозванное не видит');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 9)', pg_temp.k(51), pg_temp.k(32), 'yes', 'x'), 'P0002', 'invitation not found', 'С8: на отозванное ответить нельзя');
select pg_temp.as_user(11);
select is(competition_invites_set(pg_temp.k(51), 9, array[pg_temp.k(31), pg_temp.k(32), pg_temp.k(33)]) ->> 'added', '1', 'С8: повторное приглашение');
select is(pg_temp.inv(51, 32) ->> 'last_answer', null, 'С8: повторное приглашение без старого ответа');
select is((select string_agg(action, ',' order by at) from competition_history(pg_temp.k(51), pg_temp.k(32))), 'invited,answered,answered,answered,revoked,invited', 'С8: полная история ребенка');

-- ===== С6: срок =====
select pg_temp.as_pg();
update competitions set answer_until = date_trunc('second', now() at time zone 'America/New_York') where id = pg_temp.k(51);
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 31) ->> 'can_answer', 'false', 'С6: в момент срока ответ закрыт');
select throws_ok(format('select pg_temp.say(51, 31, %L)', 'yes'), '55000', 'deadline passed', 'С6: после срока сервер отказывает');
select is(pg_temp.say(51, 31, 'no') ->> 'changed', 'false', 'С6: повтор уже принятого ответа после срока безопасен');
select is(pg_temp.mine(51, 32) ->> 'answer_state', 'waiting', 'С6: молчание остается ожиданием');
select pg_temp.as_user(11);
select throws_ok(format('select public.competition_invites_set(%L, 10, array[%L, %L, %L, %L]::uuid[])', pg_temp.k(51), pg_temp.k(31), pg_temp.k(32), pg_temp.k(33), pg_temp.k(35)), '55000', 'deadline passed', 'С6: после срока новых не пригласить');
select throws_ok(format('select public.competition_save(%L, 10, %L, true)', pg_temp.k(51), (pg_temp.det('{"place":"Зал","fee":60}') || jsonb_build_object('answer_until', pg_temp.g(51) ->> 'answer_until'))), '55000', 'deadline passed', 'С6: существенная правка требует открытого срока');
select is(competition_save(pg_temp.k(51), 10, pg_temp.det(jsonb_build_object('place', 'Стадион', 'fee', 60, 'answer_until', pg_temp.d(5) + time '12:00'))) ->> 'changed', 'true', 'С6: продление срока');
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 31) ->> 'can_answer', 'true', 'С6: после продления ответ снова открыт');
select pg_temp.as_pg();
update competitions set answer_until = (now() at time zone 'America/New_York') + interval '30 minutes' where id = pg_temp.k(51);
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 31) ->> 'can_answer', 'true', 'С6: за полчаса до срока по часам клуба (не Тбилиси) открыто');

-- ===== С2: другой клуб =====
select pg_temp.as_user(12);
select is((select count(*)::int from competition_list()), 0, '[public.competition_list()] cross-club');
select is((select string_agg(full_name, ',') from competition_candidates()), 'Чужой', '[public.competition_candidates()] cross-club');
select throws_ok(format('select public.competition_get(%L)', pg_temp.k(51)), 'P0002', 'competition not found', '[public.competition_get(uuid)] cross-club');
select throws_ok(format('select * from public.competition_history(%L)', pg_temp.k(51)), 'P0002', 'competition not found', '[public.competition_history(uuid,uuid)] cross-club');
select throws_ok(format('select public.competition_save(%L, 9, %L, true)', pg_temp.k(51), pg_temp.det()), 'P0002', 'competition not found', '[public.competition_save(uuid,integer,jsonb,boolean)] cross-club');
select throws_ok(format('select public.competition_save(%L, null, %L, true)', pg_temp.k(51), pg_temp.det()), 'P0002', 'competition not found', 'С2: ID чужого клуба при создании');
select throws_ok(format('select public.competition_invites_set(%L, 9, array[%L]::uuid[])', pg_temp.k(51), pg_temp.k(36)), 'P0002', 'competition not found', '[public.competition_invites_set(uuid,integer,uuid[])] cross-club');
select throws_ok(format('select public.competition_publish(%L, 9, %L)', pg_temp.k(51), 'x'), 'P0002', 'competition not found', '[public.competition_publish(uuid,integer,text)] cross-club');
select throws_ok(format('select public.competition_cancel(%L, 9, %L)', pg_temp.k(51), 'x'), 'P0002', 'competition not found', '[public.competition_cancel(uuid,integer,text)] cross-club');
select is(competition_delete_draft(pg_temp.k(51)), false, '[public.competition_delete_draft(uuid)] cross-club');
select pg_temp.as_user(19);
select is((select count(*)::int from my_competition_invitations()), 0, '[public.my_competition_invitations()] cross-club');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 1)', pg_temp.k(51), pg_temp.k(36), 'yes', 'x'), 'P0002', 'invitation not found', '[public.competition_answer(uuid,uuid,text,text,integer)] cross-club');
-- Роли
create function pg_temp.role_checks(n int, who text) returns setof text language plpgsql as $$
declare c record;
begin
  perform pg_temp.as_user(n);
  for c in select * from admin_calls loop return next throws_ok(c.q, '42501', 'forbidden', 'С1: ' || who || ' не вызывает ' || c.label); end loop;
end $$;
select pg_temp.role_checks(17, 'тренер');
select pg_temp.role_checks(13, 'родитель');
select pg_temp.role_checks(18, 'ребенок');
select is((select count(*)::int from my_competition_invitations()), 0, 'С1: ребенок приглашений не получает');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, 1)', pg_temp.k(51), pg_temp.k(31), 'yes', 'x'), '42501', 'forbidden', 'С1: ребенок не отвечает');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok('select * from public.my_competition_invitations()', '42501', 'forbidden', 'С1: без пользователя отказ');
select throws_ok('select * from public.competition_list()', '42501', 'forbidden', 'С1: администратор без пользователя отказ');

-- ===== Турнир: связь, смена условий, отмена, удаление =====
select pg_temp.as_user(11);
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(52), pg_temp.det(jsonb_build_object('tournament_id', pg_temp.k(42), 'kind', null, 'starts_on', null, 'ends_on', null, 'fee', null))), 'P0002', 'tournament not found', 'С2: турнир чужого клуба');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(52), pg_temp.det(jsonb_build_object('tournament_id', pg_temp.k(41), 'ends_on', null) || x)), '22023', 'tournament mismatch', 'С3: расходится с турниром: ' || x::text)
  from unnest(array[jsonb_build_object('kind', 'cup', 'starts_on', null, 'fee', null), jsonb_build_object('kind', null, 'starts_on', null, 'fee', 71), jsonb_build_object('kind', null, 'starts_on', pg_temp.d(31), 'fee', null)]) x;
insert into r values ('t', pg_temp.det(jsonb_build_object('tournament_id', pg_temp.k(41), 'kind', null, 'name', null, 'starts_on', null, 'ends_on', null, 'fee', null)));
select is(competition_save(pg_temp.k(52), null, (select v from r where k = 't')) ->> 'changed', 'true', 'С3: приглашение по турниру');
select is(pg_temp.g(52) - array['invites', 'deadline', 'terms_token', 'terms', 'place', 'starts_time', 'competition_id', 'tournament_id', 'revision', 'state', 'answer_until', 'published_at', 'cancel_reason'],
  jsonb_build_object('kind', 'festival', 'name', 'Фестиваль', 'starts_on', pg_temp.d(30), 'ends_on', pg_temp.d(30), 'fee', 70.00), 'С3: вид, название, дата и взнос из турнира');
select throws_ok(format('select public.competition_save(%L, null, %L)', pg_temp.k(53), (select v from r where k = 't')), '23505', 'already exists', 'С3: второе приглашение на тот же турнир');
select throws_ok(format('select public.competition_save(%L, 1, %L)', pg_temp.k(52), pg_temp.det()), '22023', 'tournament mismatch', 'С3: связь с турниром не меняется');
select competition_invites_set(pg_temp.k(52), 1, array[pg_temp.k(31), pg_temp.k(33)]);
select competition_publish(pg_temp.k(52), 2, pg_temp.tk(52));
select pg_temp.as_user(13);
select is(pg_temp.say(52, 31, 'yes') ->> 'answer', 'yes', 'согласие по турниру');
insert into r values ('old', pg_temp.mine(52, 31));
select pg_temp.as_user(11);
select lives_ok(format('select public.event_set_fee(%L, 90)', pg_temp.k(41)), 'взнос турнира меняется как раньше');
select is((select array[waiting, reconfirm, confirmed] from competition_list() where competition_id = pg_temp.k(52)), array[2, 1, 0], 'С7: смена взноса турнира требует повторного ответа');
select pg_temp.as_user(13);
select is(pg_temp.mine(52, 31) -> 'changed_fields', '["fee"]'::jsonb, 'С7: семья видит, что изменилась стоимость');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, %s)', pg_temp.k(52), pg_temp.k(31), 'yes', (select v ->> 'terms_token' from r where k = 'old'), (select v ->> 'rev' from r where k = 'old')), '40001', 'conditions changed', 'С7: повтор согласия на старую цену не проходит');
select pg_temp.as_user(11);
select event_set_fee(pg_temp.k(41), 70);
select is((select array[waiting, reconfirm, confirmed] from competition_list() where competition_id = pg_temp.k(52)), array[2, 1, 0], 'С7: взнос турнира вернули к прежнему, старое согласие не действует');
select is((select string_agg(concat_ws('>', details #>> '{before,fee}', details #>> '{after,fee}') || ':' || (details ->> 'reset'), ',' order by at) from competition_history(pg_temp.k(52)) where action = 'updated'), '70.00>90.00:1,90.00>70.00:0', 'С7: смена взноса в турнире видна в истории');
select event_set_fee(pg_temp.k(41), 70);
select is((select count(*)::int from competition_history(pg_temp.k(52)) where action = 'updated'), 2, 'С7: сохранение того же взноса ничего не меняет');
select pg_temp.as_user(13);
select is(pg_temp.mine(52, 31) - array['state', 'kind'] @> '{"answer_state": "reconfirm", "last_answer": "yes", "changed_fields": []}', true, 'С7: семья видит просьбу подтвердить, хотя условия те же');
select throws_ok(format('select public.competition_answer(%L, %L, %L, %L, %s)', pg_temp.k(52), pg_temp.k(31), 'yes', (select v ->> 'terms_token' from r where k = 'old'), (select v ->> 'rev' from r where k = 'old')), '40001', 'conditions changed', 'С7: ответ с экрана, открытого до изменений, отклонен и после возврата условий');
select is(pg_temp.say(52, 31, 'yes') ->> 'changed', 'true', 'С7: повторное согласие это новый ответ');
select pg_temp.as_user(11);
select is((select string_agg(details ->> 'answer', ',' order by at) from competition_history(pg_temp.k(52), pg_temp.k(31)) where action = 'answered'), 'yes,yes', 'С7: оба согласия в истории');
select is((select confirmed from competition_list() where competition_id = pg_temp.k(52)), 1, 'С7: новое согласие действует');
select pg_temp.as_pg();
update tournaments set starts_on = pg_temp.d(31) where id = pg_temp.k(41);
update tournaments set starts_on = pg_temp.d(30) where id = pg_temp.k(41);
select pg_temp.as_user(11);
select is((select reconfirm from competition_list() where competition_id = pg_temp.k(52)), 1, 'С7: дату турнира перенесли и вернули, нужен новый ответ');
select event_cancel(pg_temp.k(41), 'Дождь');
select is(pg_temp.g(52) ->> 'state', 'cancelled', 'С8: отмена турнира закрывает приглашение');
select throws_ok(format('select public.competition_save(%L, 3, %L, true)', pg_temp.k(52), jsonb_set((select v from r where k = 't'), '{place}', '"Зал"')), '55000', 'closed', 'С8: отмененное не правится');
select pg_temp.as_user(13);
select is(pg_temp.mine(52, 31) ->> 'cancel_reason', 'Дождь', 'С8: семья видит причину');
select throws_ok(format('select pg_temp.say(52, 31, %L)', 'no'), '55000', 'closed', 'С8: на отмененное не отвечают');
select pg_temp.as_user(11);
select event_restore(pg_temp.k(41));
select is(pg_temp.g(52) ->> 'state', 'open', 'С8: турнир вернули, приглашение открыто');
select throws_ok(format('select public.event_delete(%L)', pg_temp.k(41)), 'P0001', 'event not empty', 'С11: турнир с приглашением не удаляется');
select throws_ok(format('select public.competition_cancel(%L, 3, %L)', pg_temp.k(52), x), '22023', 'bad reason', 'С8: причина обязательна') from unnest(array[' ', null, repeat('я', 201)]) x;
select throws_ok(format('select public.competition_cancel(%L, 2, %L)', pg_temp.k(52), 'Мало команд'), '40001', 'conflict', 'С8: отмена со старой версией');
select is(competition_cancel(pg_temp.k(52), 3, ' Мало команд '), '{"changed": true, "revision": 4}'::jsonb, '[public.competition_cancel(uuid,integer,text)] direct');
select is(competition_cancel(pg_temp.k(52), 3, 'Мало команд'), '{"changed": false, "revision": 4}'::jsonb, 'С8: повтор отмены');
select is((select status from tournaments where id = pg_temp.k(41)), 'active', 'С8: турнир не отменяется');
select is(competition_save(pg_temp.k(53), null, (select v from r where k = 't')) ->> 'changed', 'true', 'С3: после отмены можно создать новое');
select throws_ok(format('select public.competition_cancel(%L, 1, %L)', pg_temp.k(53), 'x'), '55000', 'closed', 'С8: черновик не отменяют, а удаляют');
select throws_ok(format('select public.competition_delete_draft(%L)', pg_temp.k(52)), '55000', 'closed', 'С8: опубликованное не удаляется');
select is(array[competition_delete_draft(pg_temp.k(53)), competition_delete_draft(pg_temp.k(53))], array[true, false], '[public.competition_delete_draft(uuid)] direct');
select competition_save(pg_temp.k(54), null, (select v from r where k = 't') || jsonb_build_object('tournament_id', pg_temp.k(43)));
select lives_ok(format('select public.event_delete(%L)', pg_temp.k(43)), 'С11: турнир с черновиком удаляется');
select throws_ok(format('select public.competition_get(%L)', pg_temp.k(54)), 'P0002', 'competition not found', 'С11: черновик удален вместе с турниром');

-- Завершение
select pg_temp.as_pg();
update competitions set starts_on = pg_temp.d(-2), ends_on = pg_temp.d(0), answer_until = null where id = pg_temp.k(51);
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 31) ->> 'state', 'open', 'последний день: еще не завершено');
select is(pg_temp.mine(51, 31) ->> 'can_answer', 'false', 'С6: после начала ответы закрыты и без срока');
select pg_temp.as_pg();
update competitions set ends_on = pg_temp.d(-1) where id = pg_temp.k(51);
select pg_temp.as_user(13);
select is(pg_temp.mine(51, 31) ->> 'state', 'finished', 'прошедшее завершено');
select throws_ok(format('select pg_temp.say(51, 31, %L)', 'yes'), '55000', 'closed', 'на завершенное не отвечают');
select pg_temp.as_user(11);
select throws_ok(format('select public.competition_invites_set(%L, 11, array[%L]::uuid[])', pg_temp.k(51), pg_temp.k(31)), '55000', 'closed', 'список завершенного не меняется');

-- ===== Таблицы: закрыты и защищены ограничениями =====
select throws_ok('select * from public.' || t, '42501', null, '[public.' || t || '] rls') from unnest(array['competitions', 'competition_invites', 'competition_log']) t;
select pg_temp.as_user(13);
select is((select count(*)::int from tournaments where id = pg_temp.k(41)), 0, '[public.tournaments] rls');
select pg_temp.as_pg();
select throws_ok(format('insert into public.competitions (id, club_id, tournament_id, kind, name) values (gen_random_uuid(), %L, %L, %L, %L)', pg_temp.k(1), pg_temp.k(42), 'cup', 'x'), '23503', null, '[public.competitions] constraint');
select throws_ok(format('insert into public.competition_invites (competition_id, club_id, player_id) values (%L, %L, %L)', pg_temp.k(51), pg_temp.k(1), pg_temp.k(36)), '23503', null, '[public.competition_invites] constraint');
select throws_ok(format('insert into public.competition_log (competition_id, action) values (%L, %L)', pg_temp.k(51), 'x'), '23514', null, '[public.competition_log] constraint');
select throws_ok(format('delete from public.tournaments where id = %L', pg_temp.k(41)), 'P0001', 'event not empty', '[public.tournaments] constraint');

-- ===== С10, С12 =====
select is((select row(s.n, s.mi, s.ce, s.tf)::text from side s), (select row((select count(*) from notifications), (select count(*) from match_invitations), (select count(*) from club_event_participants),
  (select md5(jsonb_agg(to_jsonb(f) order by f.player_id)::text) from tournament_fees f where f.tournament_id = pg_temp.k(41)))::text), 'С10: уведомления, RSVP, мероприятия и взносы не изменились');
select ok((select prosrc like '%club_tz()%' and prosrc not like '%competition%' from pg_proc where oid = 'public.parent_calendar_additions(uuid,date,date)'::regprocedure), 'С12: календарь родителя с поясом клуба, без изменений');
create temp table own as select p.oid::regprocedure::text as sig, md5(pg_get_functiondef(p.oid)) as h from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '%competition%';
\i db/migrations/0429_club_time_zone.sql
select is((select count(*)::int from own o where o.h is distinct from (select md5(pg_get_functiondef(to_regprocedure(o.sig))))), 0, 'С12: повтор 0429 функции 0478 не меняет');
select * from finish();
rollback;
