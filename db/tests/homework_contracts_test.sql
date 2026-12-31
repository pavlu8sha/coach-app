-- pgTAP: контракты домашних заданий (0398, docs/DB_CONTRACTS.md): прямой вызов каждой функции, чужой клуб, RLS и ограничения таблиц.
-- Поведение подробно проверяет rls_homework_test.sql. Данные вымышленные.
begin;
create extension if not exists pgtap;
select no_plan();

create function pg_temp.id(t text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0399-' || lpad(t, 12, '0'))::uuid $$;
-- два одинаковых клуба: 1 и 2; одинаковые имена групп и игроков
insert into clubs (id, name) select pg_temp.id('c' || n), 'Клуб ' || n from generate_series(1, 2) n;
insert into users (id, telegram_id, display_name, is_admin, club_id) select pg_temp.id(k || n), 399000 + ascii(k) * 10 + n, 'Имя ' || k, k = 'a', pg_temp.id('c' || n)
  from generate_series(1, 2) n, unnest(array['a', 'b', 'd']) k;
insert into groups (id, club_id, name) select pg_temp.id('9' || n), pg_temp.id('c' || n), 'U9' from generate_series(1, 2) n;
insert into coach_groups (user_id, group_id) select pg_temp.id('b' || n), pg_temp.id('9' || n) from generate_series(1, 2) n;
insert into players (id, club_id, group_id, full_name) select pg_temp.id('f' || n), pg_temp.id('c' || n), pg_temp.id('9' || n), 'Игрок' from generate_series(1, 2) n;
insert into consent_versions (version, coach_contacts) values ('hw-contract', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) select pg_temp.id('f' || n), pg_temp.id('d' || n), 'hw-contract', now() from generate_series(1, 2) n;
insert into points_rule_versions (club_id, effective_from, params) select pg_temp.id('c' || n), date '2020-01-01', '{}' from generate_series(1, 2) n;
insert into homework_tasks (id, club_id, skill, level, title, points, status) select pg_temp.id('1' || n || g), pg_temp.id('c' || n), 'passing', 1, 'Клуб ' || n || ' задание ' || g, 2, 'published'
  from generate_series(1, 2) n, generate_series(1, 5) g;

create function pg_temp.act(t text) returns void language plpgsql as $$
begin
  perform set_config('role', case when t = 'server' then 'service_role' else 'authenticated' end, true);
  perform set_config('request.jwt.claims', case when t = 'server' then '{"role":"service_role"}' else json_build_object('sub', pg_temp.id(t), 'role', 'authenticated')::text end, true);
end $$;
-- все данные заданий одного клуба: попытка из другого клуба не должна изменить ни одной строки
create function pg_temp.snap(n int) returns text language sql security definer as $$
  select md5(concat_ws('|',
    (select string_agg(x::text, ',' order by x.id) from public.homework_tasks x where x.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.homework_assignments x join public.homework_tasks k on k.id = x.task_id where k.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.homework_submissions x where x.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.parent_id) from public.homework_video_consents x where x.player_id = pg_temp.id('f' || n)),
    (select string_agg(x::text, ',' order by x.key) from public.club_settings x where x.club_id = pg_temp.id('c' || n) and x.key = 'homework.enabled'),
    (select string_agg(x::text, ',' order by x.id) from public.points_ledger x where x.player_id = pg_temp.id('f' || n)))) $$;
create function pg_temp.sub(n int, task int) returns uuid language sql security definer as $$
  select id from public.homework_submissions where player_id = pg_temp.id('f' || n) and task_id = pg_temp.id('1' || n || task) order by created_at desc, id limit 1 $$;
create function pg_temp.asg(n int, task int) returns uuid language sql security definer as $$
  select id from public.homework_assignments where task_id = pg_temp.id('1' || n || task) and cancelled_at is null limit 1 $$;
create function pg_temp.st(x uuid) returns text language sql security definer as $$ select status from public.homework_submissions where id = x $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- ===== Прямые вызовы от настоящих ролей, клуб 1; клуб 2 получает свой набор тем же путём =====
select pg_temp.act('a2');
select homework_set_enabled(true);
select pg_temp.act('a1');
select lives_ok($$select homework_set_enabled(true)$$, '[public.homework_set_enabled(boolean)] direct');
select is(homework_state() ->> 'enabled', 'true', '[public.homework_state()] direct');
select is(jsonb_array_length(homework_library()), 5, '[public.homework_library()] direct');
select pg_temp.act('b1');
select isnt(homework_task_save(null, '{"title":"Новое","skill":"passing","level":2,"points":1,"difficulty":1}'), null, '[public.homework_task_save(uuid,jsonb)] direct');
select pg_temp.act('a1');
select lives_ok($$select homework_task_status(pg_temp.id('115'), 'archived')$$, '[public.homework_task_status(uuid,text)] direct');
select pg_temp.act('b1');
select is(homework_assign(pg_temp.id('111'), array[pg_temp.id('91')], pg_temp.id('f1'), null), 2, '[public.homework_assign(uuid,uuid[],uuid,date)] direct');
select pg_temp.act('b2');
select homework_assign(pg_temp.id('121'), array[pg_temp.id('92')], null, null);
select pg_temp.act('b1');
select lives_ok($$select homework_unassign(pg_temp.asg(1, 1))$$, '[public.homework_unassign(uuid)] direct');

select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f2'), true, 'v1');
select pg_temp.act('d1');
select lives_ok($$select homework_consent_set(pg_temp.id('f1'), true, 'v1')$$, '[public.homework_consent_set(uuid,boolean,text)] direct');
select isnt(homework_submit_begin(pg_temp.id('f1'), pg_temp.id('111'), 100, 'video/mp4') ->> 'path', null, '[public.homework_submit_begin(uuid,uuid,bigint,text)] direct');
select homework_submit_begin(pg_temp.id('f1'), pg_temp.id('112'), 100, 'video/mp4');
select alike(homework_upload_path(pg_temp.sub(1, 1)), pg_temp.id('f1') || '/%', '[public.homework_upload_path(uuid)] direct');
select lives_ok($$select homework_withdraw(pg_temp.sub(1, 2))$$, '[public.homework_withdraw(uuid)] direct');
select pg_temp.act('d2');
select homework_submit_begin(pg_temp.id('f2'), pg_temp.id('12' || g), 100, 'video/mp4') from generate_series(1, 3) g;
select pg_temp.act('server');
select is(homework_submit_finish(pg_temp.sub(1, 1), true, 100), 'pending', '[public.homework_submit_finish(uuid,boolean,bigint)] direct');
select homework_submit_finish(pg_temp.sub(2, 1), true, 100), homework_submit_finish(pg_temp.sub(2, 2), true, 100);
select pg_temp.act('b2'); select homework_review(pg_temp.sub(2, 2), true, 2, null);
select pg_temp.act('d1');
select alike(homework_video_path(pg_temp.sub(1, 1)), pg_temp.id('f1') || '/%', '[public.homework_video_path(uuid)] direct');
select is(homework_player(pg_temp.id('f1')) ->> 'name', 'Игрок', '[public.homework_player(uuid)] direct');
select pg_temp.act('b1');
select is(homework_queue() ->> 'total', '1', '[public.homework_queue(integer)] direct');

-- ===== Чужой клуб: администратор, тренер и родитель клуба 1 против данных клуба 2 =====
reset role;
create temp table before2 as select pg_temp.snap(2) as h;
grant select on before2 to authenticated, service_role;
select pg_temp.act('a1');
select is((select count(*)::int from jsonb_array_elements(homework_library()) x where x ->> 'title' like 'Клуб 2%'), 0, '[public.homework_library()] cross-club');
select is(homework_state() ->> 'pending', '1', '[public.homework_state()] cross-club');
select is((select count(*)::int from jsonb_array_elements(homework_queue(200) -> 'items') x where x ->> 'player_id' <> pg_temp.id('f1')::text), 0, '[public.homework_queue(integer)] cross-club');
select throws_ok($$select homework_task_save(pg_temp.id('121'), '{"title":"X","skill":"passing","level":1,"points":1,"difficulty":1}')$$, '42501', 'forbidden', '[public.homework_task_save(uuid,jsonb)] cross-club');
select throws_ok($$select homework_task_status(pg_temp.id('121'), 'archived')$$, '42501', 'forbidden', '[public.homework_task_status(uuid,text)] cross-club');
select throws_ok($$select homework_assign(pg_temp.id('121'), array[pg_temp.id('92')], null, null)$$, '42501', 'forbidden', '[public.homework_assign(uuid,uuid[],uuid,date)] cross-club');
select throws_ok($$select homework_assign(pg_temp.id('112'), array[pg_temp.id('92')], null, null)$$, '42501', 'forbidden', 'своё задание чужой группе не назначить');
select throws_ok($$select homework_assign(pg_temp.id('112'), null, pg_temp.id('f2'), null)$$, '42501', 'forbidden', 'своё задание чужому игроку не назначить');
select throws_ok($$select homework_unassign(pg_temp.asg(2, 1))$$, '42501', 'forbidden', '[public.homework_unassign(uuid)] cross-club');
select throws_ok($$select homework_review(pg_temp.sub(2, 1), true, 3, null)$$, '42501', 'forbidden', '[public.homework_review(uuid,boolean,integer,text)] cross-club');
select throws_ok($$select homework_review_cancel(pg_temp.sub(2, 2))$$, '42501', 'forbidden', '[public.homework_review_cancel(uuid)] cross-club');
select throws_ok($$select homework_player(pg_temp.id('f2'))$$, '42501', 'forbidden', '[public.homework_player(uuid)] cross-club');
select throws_ok($$select homework_video_path(pg_temp.sub(2, 1))$$, '42501', 'forbidden', '[public.homework_video_path(uuid)] cross-club');
select homework_set_enabled(false);
select is(pg_temp.snap(2), (select h from before2), '[public.homework_set_enabled(boolean)] cross-club');
select homework_set_enabled(true);
select pg_temp.act('d1');
select throws_ok($$select homework_consent_set(pg_temp.id('f2'), false, 'v1')$$, '42501', 'forbidden', '[public.homework_consent_set(uuid,boolean,text)] cross-club');
select throws_ok($$select homework_submit_begin(pg_temp.id('f2'), pg_temp.id('124'), 100, 'video/mp4')$$, '42501', 'forbidden', '[public.homework_submit_begin(uuid,uuid,bigint,text)] cross-club');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.id('124'), 100, 'video/mp4')$$, '22023', 'task is locked', 'задание чужого клуба своему ребёнку недоступно');
select throws_ok($$select homework_upload_path(pg_temp.sub(2, 3))$$, '42501', 'forbidden', '[public.homework_upload_path(uuid)] cross-club');
select throws_ok($$select homework_withdraw(pg_temp.sub(2, 1))$$, '42501', 'forbidden', '[public.homework_withdraw(uuid)] cross-club');
select is(pg_temp.snap(2), (select h from before2), 'после всех попыток данные клуба 2 не изменились');

-- ===== Решение и отмена, затем серверная уборка =====
select pg_temp.act('b1');
select is(homework_review(pg_temp.sub(1, 1), true, 3, 'Отлично') ->> 'points', '2', '[public.homework_review(uuid,boolean,integer,text)] direct');
select lives_ok($$select homework_review_cancel(pg_temp.sub(1, 1))$$, '[public.homework_review_cancel(uuid)] direct');
reset role;
update homework_submissions set purge_after = now() - interval '1 minute' where id = pg_temp.sub(1, 1);
select pg_temp.act('server');
select is((select array_agg(l.id) from homework_purge_list(100) l where l.path like pg_temp.id('f1') || '/%' and l.id = pg_temp.sub(1, 1)), array[pg_temp.sub(1, 1)], '[public.homework_purge_list(integer)] direct');
select is(pg_temp.snap(2), (select h from before2), '[public.homework_purge_list(integer)] cross-club');
select is(homework_purge_done(array[pg_temp.sub(1, 1), pg_temp.sub(2, 1)]), 1, '[public.homework_purge_done(uuid[])] direct');
select is(pg_temp.snap(2), (select h from before2), '[public.homework_purge_done(uuid[])] cross-club');
select pg_temp.act('d1'); select homework_submit_begin(pg_temp.id('f1'), pg_temp.id('113'), 100, 'video/mp4');
select pg_temp.act('server'); select homework_submit_finish(pg_temp.sub(1, 3), true, 100);
select is(pg_temp.snap(2), (select h from before2), '[public.homework_submit_finish(uuid,boolean,bigint)] cross-club');

-- ===== 0413: приложение прежней версии. Списка групп нет: ответы и записи такие же, как до пробного запуска =====
select pg_temp.act('d1');
select is((select array_agg(k order by k) from jsonb_object_keys(homework_state() - 'groups' - 'players' - 'audience') k), array['admin', 'enabled', 'keep', 'pending', 'staff'],
  '[public.homework_state()] legacy');
select pg_temp.act('a1'); select homework_set_enabled(false); select homework_set_enabled(true);
select is((homework_state() ->> 'enabled') || coalesce(homework_state() ->> 'groups', ' весь клуб'), 'true весь клуб', '[public.homework_set_enabled(boolean)] legacy');
select pg_temp.act('d1');
select ok((homework_player(pg_temp.id('f1')) ->> 'enabled')::boolean and jsonb_array_length(homework_player(pg_temp.id('f1')) -> 'tasks') = 4, '[public.homework_player(uuid)] legacy');
select is(homework_submit_begin(pg_temp.id('f1'), pg_temp.id('114'), 100, 'video/mp4') ->> 'id', pg_temp.sub(1, 4)::text, '[public.homework_submit_begin(uuid,uuid,bigint,text)] legacy');
select pg_temp.act('server');
select is(homework_submit_finish(pg_temp.sub(1, 4), true, 100), 'pending', '[public.homework_submit_finish(uuid,boolean,bigint)] legacy');
reset role;
delete from notifications where user_id in (pg_temp.id('d1'), pg_temp.id('d2'));
select pg_temp.act('b1');
select homework_review(pg_temp.sub(1, 4), true, 1, null);
select homework_assign(pg_temp.id('113'), array[pg_temp.id('91')], null, null);
reset role;
select is((select count(*)::int from notifications where user_id = pg_temp.id('d1') and kind = 'homework_reviewed'), 1, '[public.homework_review(uuid,boolean,integer,text)] legacy');
select is((select count(*)::int from notifications where user_id = pg_temp.id('d1') and kind = 'homework_assigned'), 1, '[public.homework_assign(uuid,uuid[],uuid,date)] legacy');
select is((select count(*)::int from notifications where user_id = pg_temp.id('d2')), 0, 'семье другого клуба сообщений нет');
select is(pg_temp.snap(2), (select h from before2), 'данные клуба 2 не изменились');

-- ===== Таблицы: прямой доступ закрыт даже администратору, связи только внутри клуба =====
create function pg_temp.closed(tab text) returns boolean language plpgsql as $$
declare r text;
begin
  foreach r in array array['a1', 'd1', 'server'] loop
    perform pg_temp.act(r);
    begin execute format('select 1 from public.%I', tab); return false; exception when insufficient_privilege then null; end;
    begin execute format('delete from public.%I', tab); return false; exception when insufficient_privilege then null; end;
  end loop;
  return true;
end $$;
select ok(pg_temp.closed('homework_tasks'), '[public.homework_tasks] rls');
select ok(pg_temp.closed('homework_assignments'), '[public.homework_assignments] rls');
select ok(pg_temp.closed('homework_video_consents'), '[public.homework_video_consents] rls');
select ok(pg_temp.closed('homework_submissions'), '[public.homework_submissions] rls');
reset role;
select throws_ok($$insert into homework_tasks (club_id, skill, level, title, status) values (pg_temp.id('c1'), 'passing', 1, 'X', 'other')$$, '23514', null, '[public.homework_tasks] constraint');
select throws_ok($$insert into homework_assignments (task_id, group_id) values (pg_temp.id('111'), pg_temp.id('92'))$$, '23514', 'assignment club mismatch', '[public.homework_assignments] constraint');
select throws_ok($$insert into homework_assignments (task_id, player_id) values (pg_temp.id('111'), pg_temp.id('f2'))$$, '23514', 'assignment club mismatch', 'назначение игроку чужого клуба отклоняет база');
select throws_ok($$insert into homework_video_consents (player_id, parent_id, granted, text_version) values (pg_temp.id('f1'), pg_temp.id('d1'), false, 'v1')$$, '23505', null, '[public.homework_video_consents] constraint');
select throws_ok($$insert into homework_submissions (club_id, task_id, player_id, storage_path, mime, size_bytes) values (pg_temp.id('c1'), pg_temp.id('124'), pg_temp.id('f1'), 'x1', 'video/mp4', 1)$$, '23503', null, '[public.homework_submissions] constraint');
select throws_ok($$insert into homework_submissions (club_id, task_id, player_id, storage_path, mime, size_bytes) values (pg_temp.id('c1'), pg_temp.id('114'), pg_temp.id('f2'), 'x2', 'video/mp4', 1)$$, '23503', null, 'отправка игрока чужого клуба отклоняет база');

-- Подмена через временную таблицу: функции читают только public
create temp table homework_tasks (id uuid, club_id uuid, title text);
insert into pg_temp.homework_tasks values (pg_temp.id('999'), pg_temp.id('c1'), 'Подмена');
grant select on pg_temp.homework_tasks to authenticated;
select pg_temp.act('a1');
select is((select count(*)::int from jsonb_array_elements(homework_library()) x where x ->> 'title' = 'Подмена'), 0, 'временная таблица не подменяет библиотеку');
reset role;

-- Другие таблицы 0398 не ослаблены: прежние источники журнала баллов приняты, неизвестный отклонён
select throws_ok($$insert into points_ledger (club_id, player_id, event_date, source_type, source_id, reason_code, points, components, status)
  values (pg_temp.id('c1'), pg_temp.id('f1'), current_date, 'unknown', gen_random_uuid(), 'x', 1, '{}', 'active')$$, '23514', null, '[public.points_ledger] constraint');
select pg_temp.act('d1');
select throws_ok($$insert into points_ledger (club_id) values (null)$$, '42501', null, '[public.points_ledger] rls');
reset role;

-- ===== Триггеры на связях и согласиях: отзыв в клубе 1 не трогает клуб 2 =====
reset role;
insert into consent_doc_versions (id, consent_type, version, effective_from) values (pg_temp.id('71'), 'data_processing', 'hw-contract', now() - interval '1 day');
select pg_temp.act('d1'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('71'));
select pg_temp.act('d2'); select accept_consent(pg_temp.id('f2'), 'data_processing', pg_temp.id('71'));
select pg_temp.act('d1');
select is((select array_agg(player_id) from player_guardians), array[pg_temp.id('f1')], '[public.player_guardians] rls'); -- родитель видит только свою связь
select is((select array_agg(player_id) from parental_consents), array[pg_temp.id('f1')], '[public.parental_consents] rls'); -- родитель видит только своё согласие
reset role;
select throws_ok($$insert into parental_consents (parent_user_id, player_id, consent_type, status) values (pg_temp.id('d1'), pg_temp.id('f1'), 'media_publication', 'granted')$$, '23514', null, '[public.parental_consents] constraint'); -- согласие без версии и события невозможно
create temp table before3 as select pg_temp.snap(2) as h;
delete from player_guardians where player_id = pg_temp.id('f1');
select is((select count(*)::int from homework_video_consents where player_id = pg_temp.id('f1')), 0, '[public.player_guardians] constraint'); -- удаление связи снимает разрешение на видео
select is(pg_temp.snap(2), (select h from before3), 'отзыв в клубе 1 данные клуба 2 не меняет');

select * from finish();
rollback;
