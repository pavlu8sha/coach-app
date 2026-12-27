-- pgTAP: перенос из устаревшего окна (#1444, 0436). Условия: docs/acceptance/session-moved-unscheduled-1020.md, П35-П38. Фикстуры вымышленные.
\set migration `cat db/migrations/0436_session_move_expected.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
\set rollback `cat db/ops/rollback-0436-session-move-expected.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
begin;
create extension if not exists pgtap;
select plan(27);

create function u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create temp table dd as select tbilisi_day(now()) as t;
grant select on dd to public;
create function pg_temp.t(n int) returns date language sql stable as $$ select t + n from dd $$;
grant execute on function pg_temp.t(int), u(int) to public;
insert into clubs (id, name) values (u(1), 'Клуб П'), (u(2), 'Другой клуб П');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (u(21), 944401, 'Админ П', true, u(1)), (u(22), 944402, 'Тренер П', false, u(1)), (u(23), 944403, 'Родитель П', false, u(1)), (u(24), 944404, 'Админ другого клуба П', true, u(2));
insert into groups (id, club_id, name) values (u(11), u(1), 'G1П'), (u(12), u(1), 'G2П'), (u(13), u(2), 'X1П');
insert into coach_groups (user_id, group_id) values (u(22), u(11));
insert into weekly_schedule (group_id, weekday, starts_at, kind) values
  (u(11), extract(isodow from pg_temp.t(5))::int, '17:00', 'Групповая'), (u(12), extract(isodow from pg_temp.t(5))::int, '17:00', 'Групповая');
insert into players (id, club_id, group_id, full_name, status, external_id) values (u(31), u(1), u(11), 'Аня П', 'active', 'KS-1444');
update player_group_history set valid_from = date '1970-01-01' where player_id = u(31);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (u(31), u(23), 'test', now());
insert into club_settings (club_id, key, value, scope) values (u(1), 'schedule.notify', 'on', '');

create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;
-- перенос T+5 → T+6 18:00; окно открыли с ключом k0
select as_user(u(21));
create temp table mv as select (session_move_plan(u(11), pg_temp.t(6), '18:00', pg_temp.t(5), false) ->> 'id')::uuid as id;
grant select on mv to public;
reset role;
create temp table k0 as select source_key as k from sessions where id = (select id from mv);
grant select on k0 to public;
create function pg_temp.key() returns text language sql stable as $$ select source_key from public.sessions where id = (select id from mv) $$;

-- П35. Другой человек привязал перенос к T+12: действия старого окна отклоняются, ничего не меняется и сообщений нет
select as_user(u(22));
select is((session_move_relink((select id from mv), pg_temp.t(12), false, u(11), (select k from k0)) ->> 'changed')::boolean, true, 'П35: свежее окно привязывает к другому дню');
select as_user(u(21));
select throws_ok($$select session_special_delete((select id from mv), true, u(11), (select k from k0))$$, '22023', 'session changed', 'П35: удаление из старого окна отклонено');
select throws_ok($$select session_move_relink((select id from mv), pg_temp.t(19), true, u(11), (select k from k0))$$, '22023', 'session changed', 'П35: перепривязка из старого окна отклонена');
reset role;
select is((select moved_from from sessions where id = (select id from mv)), pg_temp.t(12), 'П35: перенос остался у нового исходного дня');
select is((select count(*)::int from notifications where kind = 'schedule_change'), 0, 'П35: сообщений родителям нет');
select is((select count(*)::int from session_move_log where session_id = (select id from mv)), 2, 'П35: в журнале только создание и одна перепривязка');
-- прежний исходный день, уже открытый заново, старое окно не удаляет
insert into sessions (id, group_id, starts_at, kind, source_key, class) values (u(51), u(11), (pg_temp.t(19) + time '17:00') at time zone 'Asia/Tbilisi', 'training', 'ATT|' || pg_temp.t(19), 'regular');
select as_user(u(21));
select throws_ok($$select session_move_relink((select id from mv), pg_temp.t(19), false, u(11), (select k from k0))$$, '22023', 'session changed', 'П35: отказ до изменений');
reset role;
select is((select count(*)::int from sessions where id = u(51)), 1, 'П35: занятие выбранного дня не тронуто');
delete from sessions where id = u(51);

-- П36. Актуальное окно: удаление с сообщением работает, повтор и действие по удаленному занятию отклоняются
select as_user(u(21));
select is((session_special_delete((select id from mv), true, u(11), pg_temp.key()) ->> 'queued')::int, 1, 'П36: удаление с актуальным ключом, сообщение одной семье');
select throws_ok($$select session_special_delete((select id from mv), true, u(11), (select k from k0))$$, '22023', 'session changed', 'П36: занятие уже удалено');
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 1, 'П36: повтор второго сообщения не ставит');

-- П37. Чужая группа, пустой ключ
select as_user(u(21));
create temp table mv2 as select (session_move_plan(u(11), pg_temp.t(6), '18:00', pg_temp.t(5), false) ->> 'id')::uuid as id;
grant select on mv2 to public;
select throws_ok($$select session_special_delete((select id from mv2), false, u(12), (select k from k0))$$, '22023', 'session changed', 'П37: занятие другой группы');
select throws_ok($$select session_special_delete((select id from mv2), false, u(11), null)$$, '22023', 'expected session required', 'П37: без ключа отказ');
-- Контракты БД (docs/DB_CONTRACTS.md)
select as_user(u(23));
select throws_ok($$select session_special_delete((select id from mv2), false, u(11), (select k from k0))$$, '42501', null, '[public.session_special_delete(uuid,boolean,uuid,text)] direct');
select throws_ok($$select session_move_relink((select id from mv2), pg_temp.t(12), false, u(11), (select k from k0))$$, '42501', null, '[public.session_move_relink(uuid,date,boolean,uuid,text)] direct');
select throws_ok($$select smv_expect((select id from mv2), u(11), (select k from k0), null)$$, '42501', null, 'служебная smv_expect закрыта');
reset role;
create temp table foreign_try (k text, state text);
grant all on foreign_try to authenticated;
create function pg_temp.try(k text, q text) returns void language plpgsql as $$ begin execute q; insert into foreign_try values (k, 'ok'); exception when others then insert into foreign_try values (k, sqlstate); end $$;
select as_user(u(24));
select pg_temp.try('delete', $$select session_special_delete((select id from mv2), true, u(11), (select k from k0))$$);
select pg_temp.try('relink', $$select session_move_relink((select id from mv2), pg_temp.t(12), true, u(11), (select k from k0))$$);
select pg_temp.try('own', $$select session_special_delete((select id from mv2), true, u(13), (select k from k0))$$);
reset role;
create temp view same as select exists (select 1 from sessions where id = (select id from mv2) and moved_from = pg_temp.t(5)) as ok;
select ok((select state from foreign_try where k = 'delete') = '42501' and (select ok from same), '[public.session_special_delete(uuid,boolean,uuid,text)] cross-club');
select ok((select state from foreign_try where k = 'relink') = '42501' and (select ok from same), '[public.session_move_relink(uuid,date,boolean,uuid,text)] cross-club');
select is((select state from foreign_try where k = 'own'), '22023', 'П37: своя группа другого клуба: занятие не найдено, данные не раскрываются');

-- П38. Старое приложение: прежние функции работают без ключа
select as_user(u(21));
select is((session_move_relink((select id from mv2), pg_temp.t(12), false) ->> 'changed')::boolean, true, 'П38: прежняя перепривязка');
select is((session_special_delete((select id from mv2), false) ->> 'deleted')::boolean, true, 'П38: прежнее удаление');
reset role;
select ok(not has_function_privilege('anon', 'public.session_special_delete(uuid,boolean,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.session_move_relink(uuid,date,boolean,uuid,text)', 'execute'), 'anon не вызывает');

-- Повторное применение и откат
select lives_ok(:'migration', 'повторное применение проходит');
select lives_ok(:'rollback', 'откат проходит');
select ok(to_regprocedure('public.session_special_delete(uuid,boolean,uuid,text)') is null and to_regprocedure('public.smv_expect(uuid,uuid,text,date)') is null, 'откат убрал новые функции');
select ok(to_regprocedure('public.session_special_delete(uuid,boolean)') is not null and to_regprocedure('public.session_move_relink(uuid,date,boolean)') is not null, 'функции 0422 на месте');
select lives_ok(:'migration', 'применение после отката');

select * from finish();
rollback;
