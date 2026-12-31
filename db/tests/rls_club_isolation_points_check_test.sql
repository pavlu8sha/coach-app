-- pgTAP: «Проверка баллов» и оплата доп. тренировки по клубам (#1236 этап 3л, docs/CLUB_ISOLATION_POINTS_CHECK_ACCEPTANCE.md, Л1–Л3).
-- Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13830000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role','postgres',true);
  perform set_config('request.jwt.claims','',true);
end $$;

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б), 17 (без клуба).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1383011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1383012,pg_temp.uid(2),true,'Админ Б');
insert into users(id,telegram_id,is_admin,display_name) values (pg_temp.uid(17),1383017,true,'Админ без клуба');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10 А'), (pg_temp.uid(22),pg_temp.uid(2),'U10 Б');
insert into players(id,club_id,full_name,group_id) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21)), (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б',pg_temp.uid(22));
-- Матчи без счёта с игравшими: исключение match_without_score в каждом клубе.
insert into matches(id,club_id,played_on,team) values
  (pg_temp.uid(71),pg_temp.uid(1),'2099-12-01','U10'), (pg_temp.uid(72),pg_temp.uid(2),'2099-12-01','U10');
insert into match_players(match_id,player_id,played) values (pg_temp.uid(71),pg_temp.uid(31),true), (pg_temp.uid(72),pg_temp.uid(32),true);
-- Правила баллов в обоих клубах с 2090-01-01 (иначе отчёт не ищет исключения).
create temp table base_params as select jsonb_build_object(
  'training', jsonb_build_object('group', 1, 'individual', 2, 'goalkeeper', 2, 'extra', 2, 'moved_group', 1),
  'match', jsonb_build_object('played', 1, 'draw', 1, 'win', 2, 'goal', 1, 'best', 2, 'cap', 5, 'technical', 0),
  'manual', jsonb_build_object('values', jsonb_build_array(1, 2, 3), 'limits', jsonb_build_object('1', 3, '2', 2, '3', 1), 'month_cap', 10),
  'series', jsonb_build_object('thresholds', jsonb_build_array(
    jsonb_build_object('count', 6, 'bonus', 1), jsonb_build_object('count', 12, 'bonus', 2),
    jsonb_build_object('count', 24, 'bonus', 4), jsonb_build_object('count', 48, 'bonus', 8))),
  'group_benchmark', jsonb_build_object('min_size', 5),
  'enabled', jsonb_build_object('training', true, 'match', true, 'series', true, 'manual', true, 'benchmark', true)
) as p;
insert into points_rule_versions(club_id, effective_from, params) select c, '2090-01-01', p from base_params, (values (pg_temp.uid(1)), (pg_temp.uid(2))) v(c);
-- Доп. тренировка клуба А с записью игрока А.
insert into extra_sessions(id,club_id,starts_on,amount,place) values (pg_temp.uid(42),pg_temp.uid(1),'2099-03-03',25,'Исани');
insert into extra_bookings(session_id,player_id) values (pg_temp.uid(42),pg_temp.uid(31));

-- Л1: админ Б видит в отчёте только свой клуб.
select pg_temp.login(12);
create temp table rep_b as select public.points_consistency(false) as r;
select ok(position(pg_temp.uid(72)::text in (select r::text from rep_b)) > 0, 'Л1: в отчёте админа Б есть матч клуба Б');
select is(position(pg_temp.uid(71)::text in (select r::text from rep_b)), 0, 'Л1: в отчёте админа Б нет матча клуба А');
select is(position(pg_temp.uid(31)::text in (select r::text from rep_b)), 0, 'Л1: в отчёте админа Б нет игрока клуба А');
select lives_ok($$select public.points_consistency(true)$$, 'Л1: админ Б исправляет свой клуб');
select pg_temp.logout();
select pg_temp.login(11);
select ok(position(pg_temp.uid(71)::text in public.points_consistency(false)::text) > 0, 'Л1: в отчёте админа А есть матч клуба А');
select is(position(pg_temp.uid(72)::text in public.points_consistency(false)::text), 0, 'Л1: в отчёте админа А нет матча клуба Б');
select pg_temp.logout();
select pg_temp.login(17);
select throws_ok($$select public.points_consistency(false)$$, '42501', 'forbidden', 'Л1: админ без клуба при нескольких клубах получает отказ');
select pg_temp.logout();
-- Л1: служебный вызов без пользователя (ключ службы) видит оба клуба.
do $$ begin perform set_config('request.jwt.claims', '{"role":"service_role"}', true); end $$;
select ok(position(pg_temp.uid(71)::text in public.points_consistency_run(false)::text) > 0
      and position(pg_temp.uid(72)::text in public.points_consistency_run(false)::text) > 0, 'Л1: служебный вызов проходит по всем клубам');

-- Л2: оплата доп. тренировки чужого клуба запрещена.
select pg_temp.login(12);
select throws_ok($$select public.extra_set_paid(pg_temp.uid(42), pg_temp.uid(31), true, 'Наличные', 25, '2099-03-03')$$, '42501', 'forbidden',
  'Л2: админ Б не отмечает оплату доп. тренировки клуба А');
select pg_temp.logout();
select is((select paid from extra_bookings where session_id = pg_temp.uid(42) and player_id = pg_temp.uid(31)), false, 'Л2: запись клуба А не оплачена');
select pg_temp.login(11);
select lives_ok($$select public.extra_set_paid(pg_temp.uid(42), pg_temp.uid(31), true, 'Наличные', 25, '2099-03-03')$$, 'Л2: админ А отмечает оплату своей доп. тренировки');
select throws_ok($$select public.extra_set_paid(pg_temp.uid(42), pg_temp.uid(32), true, 'Наличные', 25, '2099-03-03')$$, 'P0002', 'booking not found',
  'Л2: несуществующая запись по-прежнему booking not found');
select pg_temp.logout();
select is((select paid from extra_bookings where session_id = pg_temp.uid(42) and player_id = pg_temp.uid(31)), true, 'Л2: запись клуба А оплачена своим админом');

-- Л3: сигнатуры прежние.
select ok(to_regprocedure('public.points_consistency_run(boolean)') is not null and to_regprocedure('public.points_consistency(boolean)') is not null
  and to_regprocedure('public.extra_set_paid(uuid,uuid,boolean,text,numeric,date)') is not null, 'Л3: сигнатуры не изменились');

select * from finish();
rollback;
