-- pgTAP: контракты дистанционного тренера (0423, docs/DB_CONTRACTS.md): прямой вызов, чужой клуб, прежний клиент, RLS и ограничения.
-- Поведение подробно проверяет rls_remote_coach_test.sql. Данные вымышленные.
begin;
create extension if not exists pgtap;
select no_plan();

create function pg_temp.id(t text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0425-' || lpad(t, 12, '0'))::uuid $$;
-- два одинаковых клуба: a админ, b тренер, d внешний родитель, e родитель игрока клуба, f игрок клуба
insert into clubs (id, name) select pg_temp.id('c' || n), 'Клуб ' || n from generate_series(1, 2) n;
insert into users (id, telegram_id, display_name, is_admin, club_id) select pg_temp.id(k || n), 425000 + ascii(k) * 10 + n, 'Имя ' || k, k = 'a', pg_temp.id('c' || n)
  from generate_series(1, 2) n, unnest(array['a', 'b', 'd', 'e']) k;
insert into groups (id, club_id, name) select pg_temp.id('9' || n), pg_temp.id('c' || n), 'U9' from generate_series(1, 2) n;
insert into coach_groups (user_id, group_id) select pg_temp.id('b' || n), pg_temp.id('9' || n) from generate_series(1, 2) n;
insert into players (id, club_id, group_id, full_name) select pg_temp.id('f' || n), pg_temp.id('c' || n), pg_temp.id('9' || n), 'Клубный Игрок' from generate_series(1, 2) n;
insert into consent_versions (version, coach_contacts, active) values ('rc-contract', true, true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) select pg_temp.id('f' || n), pg_temp.id('e' || n), 'rc-contract', now() from generate_series(1, 2) n;
insert into points_rule_versions (club_id, effective_from, params) select pg_temp.id('c' || n), date '2020-01-01', '{}' from generate_series(1, 2) n;
insert into homework_tasks (id, club_id, skill, level, title, points, status) select pg_temp.id('1' || n || g), pg_temp.id('c' || n), 'passing', 1, 'Задание ' || g, 2, 'published'
  from generate_series(1, 2) n, generate_series(1, 5) g;
insert into club_settings (club_id, key, scope, value, updated_at) select pg_temp.id('c' || n), 'homework.enabled', '', 'on', current_date from generate_series(1, 2) n;

create function pg_temp.act(t text) returns void language plpgsql as $$
begin
  perform set_config('role', case when t = 'server' then 'service_role' else 'authenticated' end, true);
  perform set_config('request.jwt.claims', case when t = 'server' then '{"role":"service_role"}' else json_build_object('sub', pg_temp.id(t), 'role', 'authenticated')::text end, true);
end $$;
create function pg_temp.pl(n int) returns uuid language sql security definer as $$ select player_id from public.remote_members where club_id = pg_temp.id('c' || n) order by created_at, id limit 1 $$;
create function pg_temp.mem(n int) returns uuid language sql security definer as $$ select id from public.remote_members where club_id = pg_temp.id('c' || n) order by created_at, id limit 1 $$;
create function pg_temp.per(n int) returns uuid language sql security definer as $$ select id from public.remote_periods where member_id = pg_temp.mem(n) order by starts_at desc limit 1 $$;
create function pg_temp.sub(p uuid) returns uuid language sql security definer as $$ select id from public.homework_submissions where player_id = p order by created_at desc, id limit 1 $$;
-- все данные подписки, заданий и денег клуба n: попытка из другого клуба не меняет ни одной строки
create function pg_temp.snap(n int) returns text language sql security definer as $$
  select md5(concat_ws('|',
    (select string_agg(x::text, ',') from public.remote_settings x where x.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.remote_members x where x.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.remote_periods x join public.remote_members m on m.id = x.member_id where m.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.players x where x.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.users x where x.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.service_payments x join public.players p on p.id = x.player_id where p.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.homework_submissions x where x.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.homework_assignments x join public.homework_tasks k on k.id = x.task_id where k.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.player_id, x.parent_id) from public.homework_video_consents x join public.players p on p.id = x.player_id where p.club_id = pg_temp.id('c' || n)),
    (select string_agg(x::text, ',' order by x.id) from public.points_ledger x where x.club_id = pg_temp.id('c' || n)))) $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- ===== Прямые вызовы от настоящих ролей; клуб 2 проходит тот же путь =====
select pg_temp.act('a2'); select remote_settings_save(true, 50, 4, 24);
select pg_temp.act('a1');
select lives_ok($$select remote_settings_save(true, 60, 4, 24)$$, '[public.remote_settings_save(boolean,numeric,integer,integer)] direct');
select pg_temp.act('d2'); select remote_apply(pg_temp.id('201'), 'Внешний Ученик', extract(year from now())::int - 9, '', 'rc-contract');
select pg_temp.act('d1');
select isnt(remote_apply(pg_temp.id('201'), 'Внешний Ученик', extract(year from now())::int - 9, '', 'rc-contract'), null, '[public.remote_apply(uuid,text,integer,text,text)] direct');
select is(remote_state() #>> '{offer,price}', '60.00', '[public.remote_state()] direct');
select pg_temp.act('a2'); select remote_set_coach(pg_temp.mem(2), pg_temp.id('b2'));
select remote_confirm_payment(pg_temp.mem(2), 50, null, 'Перевод', tbilisi_day(now()), pg_temp.id('301'));
select pg_temp.act('a1');
select is(jsonb_array_length(remote_admin() -> 'members'), 1, '[public.remote_admin()] direct');
select lives_ok($$select remote_set_coach(pg_temp.mem(1), pg_temp.id('b1'))$$, '[public.remote_set_coach(uuid,uuid)] direct');
select is(remote_confirm_payment(pg_temp.mem(1), 60, null, 'Наличные', tbilisi_day(now()), pg_temp.id('301')) ->> 'duplicate', 'false',
  '[public.remote_confirm_payment(uuid,numeric,timestamp with time zone,text,date,uuid)] direct');
select pg_temp.act('b1');
select is(remote_students() #>> '{0,player_id}', pg_temp.pl(1)::text, '[public.remote_students()] direct');
select is(jsonb_array_length(remote_students()), 1, '[public.remote_students()] cross-club');

-- ===== Чужой клуб =====
reset role;
create temp table before2 as select pg_temp.snap(2) as h;
grant select on before2 to authenticated, service_role;
select pg_temp.act('a1');
select is((select count(*)::int from jsonb_array_elements(remote_admin() -> 'members') x where x ->> 'member_id' = pg_temp.mem(2)::text), 0, '[public.remote_admin()] cross-club');
select throws_ok($$select remote_set_coach(pg_temp.mem(2), null)$$, '42501', 'forbidden', '[public.remote_set_coach(uuid,uuid)] cross-club');
select throws_ok($$select remote_set_coach(pg_temp.mem(1), pg_temp.id('b2'))$$, '22023', 'bad coach', 'тренера чужого клуба своему ученику не назначить');
select throws_ok($$select remote_confirm_payment(pg_temp.mem(2), 50, null, 'Перевод', tbilisi_day(now()), pg_temp.id('302'))$$, '42501', 'forbidden',
  '[public.remote_confirm_payment(uuid,numeric,timestamp with time zone,text,date,uuid)] cross-club');
select throws_ok($$select remote_void_payment(pg_temp.per(2), 'Чужая')$$, '42501', 'forbidden', '[public.remote_void_payment(uuid,text)] cross-club');
select throws_ok($$select remote_leave(pg_temp.mem(2))$$, '42501', 'forbidden', '[public.remote_leave(uuid)] cross-club');
select remote_settings_save(true, 61, 4, 24);
select is(pg_temp.snap(2), (select h from before2), '[public.remote_settings_save(boolean,numeric,integer,integer)] cross-club');
select pg_temp.act('d1');
select is(remote_state() #>> '{offer,price}', '61.00', '[public.remote_state()] cross-club');
select throws_ok($$select homework_player(pg_temp.pl(2))$$, '42501', 'forbidden', 'ученик другого клуба родителю закрыт');
select remote_apply(pg_temp.id('202'), 'Второй Ученик', extract(year from now())::int - 9, '', 'rc-contract');
select is(pg_temp.snap(2), (select h from before2), '[public.remote_apply(uuid,text,integer,text,text)] cross-club');

-- ===== Прежний клиент: игрок клуба и его семья работают как раньше, внешний ученик рядом ничего не меняет =====
select pg_temp.act('e2'); select homework_consent_set(pg_temp.id('f2'), true, 'v1');
select pg_temp.act('e1');
select lives_ok($$select homework_consent_set(pg_temp.id('f1'), true, 'v1')$$, 'прежний клиент дает разрешение с версией v1');
reset role;
select is((select text_version from homework_video_consents where player_id = pg_temp.id('f1')), 'v1', '[public.homework_consent_set(uuid,boolean,text)] legacy');
select pg_temp.act('b1');
select is(homework_assign(pg_temp.id('111'), array[pg_temp.id('91')], pg_temp.id('f1'), null), 2, '[public.homework_assign(uuid,uuid[],uuid,date)] legacy');
select is((select jsonb_agg(a ->> 'name' order by a ->> 'name') from jsonb_array_elements(homework_library()) x, jsonb_array_elements(x -> 'assignments') a where x ->> 'id' = pg_temp.id('111')::text),
  '["U9", "Клубный Игрок"]'::jsonb, '[public.homework_library()] legacy');
select homework_unassign((a ->> 'id')::uuid) from jsonb_array_elements(homework_library()) x, jsonb_array_elements(x -> 'assignments') a where a ->> 'player_id' = pg_temp.id('f1')::text;
select is((select jsonb_agg(a ->> 'name') from jsonb_array_elements(homework_library()) x, jsonb_array_elements(x -> 'assignments') a where x ->> 'id' = pg_temp.id('111')::text),
  '["U9"]'::jsonb, '[public.homework_unassign(uuid)] legacy');
select pg_temp.act('e1');
select is((select (v ->> 'enabled') || (v ->> 'active') || (v ->> 'can_submit') || (v #>> '{tasks,0,points}') || coalesce(v ->> 'remote', '-') from homework_player(pg_temp.id('f1')) v), 'truetruetrue2-', '[public.homework_player(uuid)] legacy');
select is(homework_submit_begin(pg_temp.id('f1'), pg_temp.id('111'), 100, 'video/mp4') ->> 'path' like pg_temp.id('f1') || '/%', true, '[public.homework_submit_begin(uuid,uuid,bigint,text)] legacy');
select pg_temp.act('server');
select is(homework_submit_finish(pg_temp.sub(pg_temp.id('f1')), true, 100), 'pending', 'видео игрока клуба принято');
reset role;
select is((select string_agg(user_id::text, ',') from notifications where kind = 'homework_submitted' and text like '%Клубный Игрок%' and user_id in (select id from users where club_id = pg_temp.id('c1'))),
  pg_temp.id('b1')::text, '[public.homework_submit_finish(uuid,boolean,bigint)] legacy');
select pg_temp.act('b1');
select is((select (x ->> 'points') || (x ->> 'group_name') || coalesce(x ->> 'due_at', '-') || (x ->> 'attempt') from jsonb_array_elements(homework_queue() -> 'items') x), '2U9-1', '[public.homework_queue(integer)] legacy');
select is(homework_review(pg_temp.sub(pg_temp.id('f1')), true, 3, null) ->> 'points', '2', '[public.homework_review(uuid,boolean,integer,text)] legacy');
-- уборка: у семьи клуба без действующего доступа разрешение снимается, у внешнего родителя остается
select pg_temp.act('d1'); select homework_consent_set(pg_temp.pl(1), true, 'remote-v1');
reset role;
delete from player_guardians where player_id = pg_temp.id('f1');
select pg_temp.act('server');
select is((select array_agg(l.id) from homework_purge_list(100) l where l.path like pg_temp.id('f1') || '/%'), array[pg_temp.sub(pg_temp.id('f1'))], 'видео игрока без разрешения идет на удаление');
reset role;
select is((select array_agg(player_id) from homework_video_consents where player_id in (pg_temp.id('f1'), pg_temp.pl(1))), array[pg_temp.pl(1)], '[public.homework_purge_list(integer)] legacy');

-- ===== Домашние задания: прямой вызов и чужой клуб для измененных функций =====
select pg_temp.act('d1');
select is(homework_player(pg_temp.pl(1)) #>> '{remote,state}', 'active', '[public.homework_player(uuid)] direct');
select throws_ok($$select homework_player(pg_temp.pl(2))$$, '42501', 'forbidden', '[public.homework_player(uuid)] cross-club');
select throws_ok($$select homework_consent_set(pg_temp.pl(2), true, 'remote-v1')$$, '42501', 'forbidden', '[public.homework_consent_set(uuid,boolean,text)] cross-club');
select lives_ok($$select homework_consent_set(pg_temp.pl(1), true, 'remote-v1')$$, '[public.homework_consent_set(uuid,boolean,text)] direct');
select throws_ok($$select homework_submit_begin(pg_temp.pl(2), pg_temp.id('121'), 100, 'video/mp4')$$, '42501', 'forbidden', '[public.homework_submit_begin(uuid,uuid,bigint,text)] cross-club');
select isnt(homework_submit_begin(pg_temp.pl(1), pg_temp.id('112'), 100, 'video/mp4') ->> 'path', null, '[public.homework_submit_begin(uuid,uuid,bigint,text)] direct');
reset role;
create temp table before3 as select pg_temp.snap(2) as h;
grant select on before3 to authenticated, service_role;
select pg_temp.act('server');
select is(homework_submit_finish(pg_temp.sub(pg_temp.pl(1)), true, 100), 'pending', '[public.homework_submit_finish(uuid,boolean,bigint)] direct');
select is(pg_temp.snap(2), (select h from before3), '[public.homework_submit_finish(uuid,boolean,bigint)] cross-club');
select pg_temp.act('b2');
select is(homework_queue() ->> 'total', '0', '[public.homework_queue(integer)] cross-club');
select throws_ok($$select homework_review(pg_temp.sub(pg_temp.pl(1)), true, 3, null)$$, '42501', 'forbidden', '[public.homework_review(uuid,boolean,integer,text)] cross-club');
select throws_ok($$select homework_assign(pg_temp.id('122'), null, pg_temp.pl(1), null)$$, '42501', 'forbidden', '[public.homework_assign(uuid,uuid[],uuid,date)] cross-club');
select pg_temp.act('b1');
select is(homework_assign(pg_temp.id('113'), null, pg_temp.pl(1), null), 1, '[public.homework_assign(uuid,uuid[],uuid,date)] direct');
select pg_temp.act('b2');
select is((select count(*)::int from jsonb_array_elements(homework_library()) x, jsonb_array_elements(x -> 'assignments') a), 0, '[public.homework_library()] cross-club');
reset role;
create temp table asg as select id from homework_assignments where player_id = pg_temp.pl(1);
grant select on asg to authenticated;
select pg_temp.act('b2');
select throws_ok($$select homework_unassign((select id from asg))$$, '42501', 'forbidden', '[public.homework_unassign(uuid)] cross-club');
select pg_temp.act('b1');
select is((select count(*)::int from jsonb_array_elements(homework_library()) x, jsonb_array_elements(x -> 'assignments') a where a ->> 'player_id' = pg_temp.pl(1)::text), 1, '[public.homework_library()] direct');
select lives_ok($$select homework_unassign((select id from asg))$$, '[public.homework_unassign(uuid)] direct');
select is(homework_queue() #>> '{items,0,remote}', 'true', '[public.homework_queue(integer)] direct');
select is(homework_review(pg_temp.sub(pg_temp.pl(1)), true, 3, null) ->> 'points', '0', '[public.homework_review(uuid,boolean,integer,text)] direct');
reset role;
update homework_submissions set purge_after = now() - interval '1 minute' where player_id = pg_temp.pl(1);
select pg_temp.act('server');
select is((select array_agg(l.id) from homework_purge_list(100) l where l.path like pg_temp.pl(1) || '/%'), array[pg_temp.sub(pg_temp.pl(1))], '[public.homework_purge_list(integer)] direct');
select is(pg_temp.snap(2), (select h from before3), '[public.homework_purge_list(integer)] cross-club');

-- ===== Касса: внешний ученик не находится, платеж назван своим видом, прежние строки те же =====
reset role;
insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op) values ('extra', gen_random_uuid(), pg_temp.id('f1'), 15, tbilisi_day(now()), 'Перевод', 'payment');
select pg_temp.act('a1');
select is((select count(*)::int from cash_find_players('Ученик')), 0, '[public.cash_find_players(text)] direct');
select is((select array_agg(id) from cash_find_players('Клубный')), array[pg_temp.id('f1')], '[public.cash_find_players(text)] cross-club');
select is((select string_agg(full_name || status || group_name, ',') from cash_find_players('клубный')), 'Клубный ИгрокactiveU9', '[public.cash_find_players(text)] legacy');
select is((select count(*)::int from jsonb_array_elements(cash_day_service(tbilisi_day(now()))) x where x ->> 'what' = 'Дистанционный тренер' and (x ->> 'amount')::numeric = 60), 1, '[public.cash_day_service(date)] direct');
select is((select count(*)::int from jsonb_array_elements(cash_day_service(tbilisi_day(now()))) x where (x ->> 'amount')::numeric = 50), 0, '[public.cash_day_service(date)] cross-club');
select is((select (x ->> 'what') || (x ->> 'full_name') || (x ->> 'method') from jsonb_array_elements(cash_day_service(tbilisi_day(now()))) x where (x ->> 'amount')::numeric = 15), 'Доп. занятиеКлубный ИгрокПеревод', '[public.cash_day_service(date)] legacy');
create temp table rep as select cash_report(tbilisi_day(now()), tbilisi_day(now())) as j;
select is((select count(*)::int from rep, jsonb_array_elements(j -> 'rows') x where x ->> 'kind' = 'Дистанционный тренер' and (x ->> 'amount')::numeric = 60), 1, '[public.cash_report(date,date,text,uuid,text)] direct');
select is((select (j ->> 'total')::numeric from rep), 75::numeric, '[public.cash_report(date,date,text,uuid,text)] cross-club');
select is((select x ->> 'kind' from rep, jsonb_array_elements(j -> 'rows') x where (x ->> 'amount')::numeric = 15), 'Доп. занятие', '[public.cash_report(date,date,text,uuid,text)] legacy');

-- ===== Напоминание, отмена, уход =====
reset role;
update remote_periods set ends_at = now() + interval '2 days' where id = pg_temp.per(1);
create temp table before4 as select pg_temp.snap(2) as h;
grant select on before4 to authenticated, service_role;
select pg_temp.act('server');
select is(remote_remind_ending(), 1, '[public.remote_remind_ending()] direct');
select is(pg_temp.snap(2), (select h from before4), '[public.remote_remind_ending()] cross-club');
select pg_temp.act('a1');
select lives_ok($$select remote_void_payment(pg_temp.per(1), 'Ошибка')$$, '[public.remote_void_payment(uuid,text)] direct');
select pg_temp.act('d1');
select lives_ok($$select remote_leave(pg_temp.mem(1))$$, '[public.remote_leave(uuid)] direct');

-- ===== Удаление данных родителя =====
reset role;
insert into data_requests (id, user_id, kind, status) values (pg_temp.id('51'), pg_temp.id('d1'), 'delete', 'open'), (pg_temp.id('52'), pg_temp.id('d2'), 'delete', 'open'), (pg_temp.id('53'), pg_temp.id('e1'), 'delete', 'open');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('f1'), pg_temp.id('e1'), 'rc-contract', now());
select pg_temp.act('a1');
select throws_ok($$select erase_parent(pg_temp.id('52'))$$, '42501', null, '[public.erase_parent(uuid)] cross-club');
select lives_ok($$select erase_parent(pg_temp.id('51'))$$, 'удаление данных внешнего родителя проходит');
select erase_parent(pg_temp.id('53'));
reset role;
select is((select count(*)::int from players p join remote_members m on m.player_id = p.id where m.parent_id = pg_temp.id('d1') and (p.full_name <> 'Удаленный ученик' or m.birth_year is not null or m.closed_at is null)), 0,
  '[public.erase_parent(uuid)] direct');
select is((select (u.display_name is null)::text || (select count(*) from player_guardians where user_id = u.id) || (select full_name from players where id = pg_temp.id('f1')) from users u where u.id = pg_temp.id('e1')),
  'true0Клубный Игрок', '[public.erase_parent(uuid)] legacy');

-- ===== Таблицы =====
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
select ok(pg_temp.closed('remote_settings'), '[public.remote_settings] rls');
select ok(pg_temp.closed('remote_members'), '[public.remote_members] rls');
select ok(pg_temp.closed('remote_periods'), '[public.remote_periods] rls');
select pg_temp.act('a1');
select is((select array_agg(id) from players), array[pg_temp.id('f1')], '[public.players] rls'); -- ни чужого клуба, ни внешних учеников
select throws_ok($$insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op) values ('remote', gen_random_uuid(), pg_temp.id('f1'), 1, current_date, 'Перевод', 'payment')$$, '42501', null, '[public.service_payments] rls');
reset role;
select throws_ok($$insert into players (club_id, full_name, status) values (pg_temp.id('c1'), 'X', 'other')$$, '23514', null, '[public.players] constraint');
select throws_ok($$insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op) values ('other', gen_random_uuid(), pg_temp.id('f1'), 1, current_date, 'Перевод', 'payment')$$, '23514', null, '[public.service_payments] constraint');
select throws_ok($$update remote_settings set price = null where club_id = pg_temp.id('c1')$$, '23514', null, '[public.remote_settings] constraint');
select throws_ok($$insert into remote_members (club_id, player_id, parent_id, consent_version, request_id) values (pg_temp.id('c1'), pg_temp.id('f2'), pg_temp.id('d1'), 'rc-contract', gen_random_uuid())$$, '23503', null, '[public.remote_members] constraint');
select throws_ok($$update remote_periods set ends_at = starts_at where id = pg_temp.per(2)$$, '23514', null, '[public.remote_periods] constraint');

-- Подмена через временную таблицу: новые функции читают только public
create temp table remote_settings (club_id uuid, enabled boolean, price numeric, video_limit int, reply_hours int);
insert into pg_temp.remote_settings values (pg_temp.id('c1'), true, 1, 1, 1);
grant select on pg_temp.remote_settings to authenticated;
select pg_temp.act('a1');
select is(remote_admin() #>> '{settings,price}', '61.00', 'временная таблица не подменяет условия подписки');
reset role;

select * from finish();
rollback;
