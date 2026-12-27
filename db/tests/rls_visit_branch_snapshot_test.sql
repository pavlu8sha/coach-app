-- pgTAP: #1308 часть 2ж (0473). Разовое посещение: филиал и группа дохода = группа ребенка в день тренировки.
-- Условия: docs/acceptance/visit-branch-snapshot-1308.md (П1–П8).
begin;
create extension if not exists pgtap;
select plan(30);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0473_visit_branch_snapshot.sql
\i db/migrations/0473_visit_branch_snapshot.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid in (to_regprocedure('owner_private.income_dims(uuid[],date,date)'), to_regprocedure('public.visit_branch_snap()'))
    and has_function_privilege(r, p.oid, 'execute')), 'П8: при привилегиях по умолчанию Supabase и повторном запуске функции закрыты для клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname in ('session_guests_branch_snap', 'own_visits_branch_snap') and not tgisinternal), 2, 'П8: по одному триггеру снимка после повторного запуска');

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('14730000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role','postgres',true);
  perform set_config('request.jwt.claims','{}',true);
end $$;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1473011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1473012,pg_temp.uid(1),false,'Владелец А');
insert into owner_private.grants(id,user_id,role,club_id,note) values (pg_temp.uid(15),pg_temp.uid(12),'owner',pg_temp.uid(1),'тест');
insert into groups(id,club_id,name,location) values
  (pg_temp.uid(21),pg_temp.uid(1),'U9','Isani'), (pg_temp.uid(22),pg_temp.uid(1),'U11','Red Garden'), (pg_temp.uid(23),pg_temp.uid(1),'U13','Ortachala');
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Гость новый',pg_temp.uid(21),'active'),
  (pg_temp.uid(32),pg_temp.uid(1),'Переведен после тренировки',pg_temp.uid(21),'active'),
  (pg_temp.uid(33),pg_temp.uid(1),'Старые записи',pg_temp.uid(21),'active'),
  (pg_temp.uid(34),pg_temp.uid(1),'Без группы',null,'active'),
  (pg_temp.uid(35),pg_temp.uid(1),'Визит задним числом',pg_temp.uid(22),'active');
-- П2: 32 и 35 до 15.11 были в других группах: 32 в U11 (Red Garden), 35 в U9 (Isani)
update player_group_history set valid_from = '2026-11-15' where player_id in (pg_temp.uid(32), pg_temp.uid(35));
insert into player_group_history(player_id,group_id,valid_from,valid_to) values
  (pg_temp.uid(32),pg_temp.uid(22),'1970-01-01','2026-11-15'), (pg_temp.uid(35),pg_temp.uid(21),'1970-01-01','2026-11-15');
insert into sessions(id,group_id,starts_at,kind) values
  (pg_temp.uid(41),pg_temp.uid(23),'2026-11-10 18:00+04','training'),
  (pg_temp.uid(42),pg_temp.uid(21),'2026-11-11 18:00+04','training');
-- П4: записи до миграции
set local session_replication_role = replica;
insert into session_guests(session_id,player_id,amount) values (pg_temp.uid(41),pg_temp.uid(33),15);
insert into own_visits(session_id,player_id,amount) values (pg_temp.uid(42),pg_temp.uid(33),20);
set local session_replication_role = origin;

-- П1, П2, П5: новые посещения живой функцией
select pg_temp.login(11);
select lives_ok(format('select public.session_guest_add(%L, %L)', pg_temp.uid(41), pg_temp.uid(31)), 'П1: админ добавляет доп. посещение');
select lives_ok(format('select public.session_guest_add(%L, %L)', pg_temp.uid(41), pg_temp.uid(32)), 'П2: доп. посещение внесено после перевода');
select lives_ok(format('select public.session_guest_add(%L, %L)', pg_temp.uid(41), pg_temp.uid(34)), 'П5: доп. посещение ребенка без группы');
select pg_temp.logout();
-- П2: оплата за визит создается задним числом
set local session_replication_role = replica;
insert into attendance(session_id,player_id,status) values (pg_temp.uid(42),pg_temp.uid(35),'present');
update players set pay_mode = 'per_visit', pay_mode_from = '2026-11-01' where id = pg_temp.uid(35);
set local session_replication_role = origin;
select is(own_visits_backfill(pg_temp.uid(35)), 1, 'П2: визит за прошлую тренировку создан задним числом');

create function pg_temp.sg(p int) returns text language sql as $$
  select coalesce(g.name,'-')||'/'||coalesce(v.branch,'-')||'/'||(v.branch_snap_at is not null) from session_guests v left join groups g on g.id = v.branch_group_id
   where v.session_id = pg_temp.uid(41) and v.player_id = pg_temp.uid(p) $$;
create function pg_temp.ov(p int) returns text language sql as $$
  select coalesce(g.name,'-')||'/'||coalesce(v.branch,'-')||'/'||(v.branch_snap_at is not null) from own_visits v left join groups g on g.id = v.branch_group_id
   where v.session_id = pg_temp.uid(42) and v.player_id = pg_temp.uid(p) $$;
select is(pg_temp.sg(31), 'U9/Isani/true', 'П1: снимок = своя группа ребенка, а не посещенная U13');
select is(pg_temp.sg(32), 'U11/Red Garden/true', 'П2: снимок = группа на день тренировки, а не текущая U9');
select is(pg_temp.sg(34), '-/-/true', 'П5: снимок есть, группы и филиала нет');
select is(pg_temp.ov(35), 'U9/Isani/true', 'П2: визит задним числом: группа на день тренировки, а не текущая U11');
select is(pg_temp.sg(33) || ' ' || pg_temp.ov(33), '-/-/false -/-/false', 'П4: у старых посещений снимка нет');

-- П1: поданные значения игнорируются; П3: перевод, скидка и подмена снимок не меняют
insert into own_visits(session_id,player_id,amount,branch_group_id,branch,branch_snap_at) values (pg_temp.uid(42),pg_temp.uid(31),20,pg_temp.uid(23),'Подмена','2000-01-01');
select is(pg_temp.ov(31), 'U9/Isani/true', 'П1: поданные значения снимка игнорируются');
update players set group_id = pg_temp.uid(22) where id = pg_temp.uid(31);
update session_guests set amount = 10, branch = 'Подмена', branch_group_id = pg_temp.uid(23), branch_snap_at = null where player_id = pg_temp.uid(31);
select is(pg_temp.sg(31), 'U9/Isani/true', 'П3: перевод, скидка и подмена снимок не меняют');

set local session_replication_role = replica;
insert into service_payments(id,kind,ref_id,player_id,amount,paid_on,method,op) values
  (pg_temp.uid(91),'visit',pg_temp.uid(41),pg_temp.uid(31),10,'2026-11-12','Наличные','payment'),
  (pg_temp.uid(92),'visit',pg_temp.uid(41),pg_temp.uid(32),15,'2026-11-20','Перевод','payment'),
  (pg_temp.uid(93),'visit',pg_temp.uid(41),pg_temp.uid(33),15,'2026-11-12','Наличные','payment'),
  (pg_temp.uid(94),'visit',pg_temp.uid(41),pg_temp.uid(34),15,'2026-11-12','Наличные','payment'),
  (pg_temp.uid(95),'own_visit',pg_temp.uid(42),pg_temp.uid(35),20,'2026-11-20','Наличные','payment'),
  (pg_temp.uid(96),'own_visit',pg_temp.uid(42),pg_temp.uid(33),20,'2026-11-12','Наличные','payment');
insert into service_payments(id,kind,ref_id,player_id,amount,paid_on,method,op,cancels) values
  (pg_temp.uid(97),'visit',pg_temp.uid(41),pg_temp.uid(32),-15,'2026-11-21','Перевод','reversal',pg_temp.uid(92));
set local session_replication_role = origin;

create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;
select pg_temp.login(12);
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
select pg_temp.logout();

select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Isani'), 50::numeric, 'П1, П2, П4: Isani = гость 10, визит задним числом 20, старый визит 20 в своей группе');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 0::numeric, 'П6: оплата 15 и ее отмена -15 в одном филиале по снимку');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Ortachala'), 15::numeric, 'П4: старое доп. посещение как раньше: филиал посещенной группы');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 15::numeric, 'П5: ребенок без группы: филиал не определен');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 65::numeric, 'П3, П4: U9 = гость 10 и визит 20 по снимку, старые 15 и 20 по текущей группе');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 15::numeric, 'П5: группа не определена');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 80::numeric, 'П7: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 80::numeric, 'П7: итог периода не изменился');
select is((select count(*)::int from owner_private.income_dims(array[pg_temp.uid(1)], '2026-11-01', '2026-11-30')), 7, 'П7: строк столько же, сколько поступлений');

-- П4: посещение удалено, оплаты остались
set local session_replication_role = replica;
delete from session_guests where player_id = pg_temp.uid(32);
set local session_replication_role = origin;
select is((select string_agg(distinct coalesce(d.location,'-')||'/'||coalesce(d.group_name,'-'), ' ') from owner_private.income_dims(array[pg_temp.uid(1)], '2026-11-01', '2026-11-30') d
  where d.source_id in (pg_temp.uid(92), pg_temp.uid(97))), 'Ortachala/U9', 'П4: посещение удалено: как раньше');
-- П3: смена филиала у группы
update groups set location = 'Новая площадка' where id = pg_temp.uid(21);
select is(pg_temp.sg(31), 'U9/Isani/true', 'П3: смена филиала у группы снимок не меняет');

-- П9: клуб в другом поясе. Тренировка 10.11 в 22:00 по Нью-Йорку = 11.11 в 07:00 по Тбилиси; ребенка перевели 11.11.
insert into clubs(id,name) values (pg_temp.uid(2),'Клуб NY');
insert into club_profile(club_id,title,time_zone) values (pg_temp.uid(2),'Клуб NY','America/New_York') on conflict (club_id) do update set time_zone = excluded.time_zone;
insert into users(id,telegram_id,club_id,is_admin,display_name) values (pg_temp.uid(13),1473013,pg_temp.uid(2),true,'Админ NY');
insert into groups(id,club_id,name,location) values (pg_temp.uid(24),pg_temp.uid(2),'N9','Queens'), (pg_temp.uid(25),pg_temp.uid(2),'N11','Bronx'), (pg_temp.uid(26),pg_temp.uid(2),'N13','Harlem');
insert into players(id,club_id,full_name,group_id,status) values (pg_temp.uid(36),pg_temp.uid(2),'Перевод на границе дня',pg_temp.uid(25),'active');
update player_group_history set valid_from = '2026-11-11' where player_id = pg_temp.uid(36);
insert into player_group_history(player_id,group_id,valid_from,valid_to) values (pg_temp.uid(36),pg_temp.uid(24),'1970-01-01','2026-11-11');
insert into sessions(id,group_id,starts_at,kind) values (pg_temp.uid(43),pg_temp.uid(26),'2026-11-10 22:00-05','training');
select pg_temp.login(13);
select lives_ok(format('select public.session_guest_add(%L, %L)', pg_temp.uid(43), pg_temp.uid(36)), 'П9: доп. посещение в клубе с другим поясом');
select pg_temp.logout();
select is((select g.name||'/'||v.branch from session_guests v join groups g on g.id = v.branch_group_id where v.session_id = pg_temp.uid(43)), 'N9/Queens', 'П9: день тренировки по поясу клуба (10.11), а не по Тбилиси (11.11)');

-- Контракты таблиц (docs/DB_CONTRACTS.md): снимок виден только в своем клубе, ссылки на тренировку проверяются по-прежнему
select pg_temp.login(13);
select is((select count(*)::int || '/' || count(*) filter (where player_id = pg_temp.uid(36)) from session_guests), '1/1', '[public.session_guests] rls');
select is((select count(*)::int from own_visits), 0, '[public.own_visits] rls');
select pg_temp.logout();
select throws_ok(format('insert into session_guests(session_id,player_id,amount) values (%L,%L,15)', pg_temp.uid(99), pg_temp.uid(31)), '23503', null, '[public.session_guests] constraint');
select throws_ok(format('insert into own_visits(session_id,player_id,amount) values (%L,%L,20)', pg_temp.uid(99), pg_temp.uid(31)), '23503', null, '[public.own_visits] constraint');

select * from finish();
rollback;
