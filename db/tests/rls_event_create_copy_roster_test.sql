-- pgTAP: создание турнира с копией состава (0470). Условия: docs/acceptance/event-create-copy-roster.md (К1–К8).
begin;
create extension if not exists pgtap;
select plan(23);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0470_event_create_copy_roster.sql
\i db/migrations/0470_event_create_copy_roster.sql
select ok(not has_function_privilege('anon', 'public.event_create(text,text,text,date,numeric,uuid)', 'execute'), 'К8: гость не вызывает event_create');
select ok(has_function_privilege('authenticated', 'public.event_create(text,text,text,date,numeric,uuid)', 'execute'), 'К8: вошедший пользователь вызывает event_create');

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('14700000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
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

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1470011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1470012,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(13),1470013,pg_temp.uid(1),false,'Тренер А');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Оплатил',pg_temp.uid(21),'active'),
  (pg_temp.uid(32),pg_temp.uid(1),'Со скидкой',pg_temp.uid(21),'active'),
  (pg_temp.uid(33),pg_temp.uid(1),'Должен',pg_temp.uid(21),'active'),
  (pg_temp.uid(34),pg_temp.uid(1),'Не в составе',pg_temp.uid(21),'active');
insert into tournaments(id,club_id,team,kind,name,fee,starts_on) values
  (pg_temp.uid(41),pg_temp.uid(1),'U10','championship','Ч1',100,'2026-12-20'),
  (pg_temp.uid(42),pg_temp.uid(1),'U10','cup','Пустой',100,'2026-12-20');

select pg_temp.login(11);
select public.event_roster_add(pg_temp.uid(41), array[pg_temp.uid(31), pg_temp.uid(32), pg_temp.uid(33)]);
select public.event_pay(pg_temp.uid(41), array[pg_temp.uid(31)], 100, '2026-12-21', 'Наличные', null);
select public.event_discount(pg_temp.uid(41), pg_temp.uid(32), 40, 'брат');
select pg_temp.logout();
create temp table src on commit drop as
  select f.player_id, f.amount, f.paid from tournament_fees f where f.tournament_id = pg_temp.uid(41);
select is((select string_agg(amount::int || '/' || paid, ' ' order by player_id) from src), '100/true 40/false 100/false', 'подготовка: оплата, скидка и долг в старом турнире');

select pg_temp.login(11);
select lives_ok(format('select public.event_create(%L, %L, %L, %L, 70, %L)', 'championship', 'U10', 'Ч2', '2027-02-01', pg_temp.uid(41)), 'К1: событие с копией состава создается');
select lives_ok(format('select public.event_create(%L, %L, %L, %L, null, %L)', 'cup', 'U10', 'Ч3', '2027-02-02', pg_temp.uid(41)), 'К2: копия без взноса создается');
select lives_ok(format('select public.event_create(%L, %L, %L, %L, 70, null)', 'festival', 'U10', 'Ч4', '2027-02-03'), 'К5: событие без копии создается');
select lives_ok(format('select public.event_create(%L, %L, %L, %L, 70, %L)', 'cup', 'U10', 'Ч5', '2027-02-04', pg_temp.uid(42)), 'К7: копия пустого состава создается');
select pg_temp.logout();

create function pg_temp.t(nm text) returns uuid language sql as $$ select id from tournaments where name = nm and club_id = pg_temp.uid(1) $$;
select is((select array_agg(player_id order by player_id) from tournament_fees where tournament_id = pg_temp.t('Ч2')),
  array[pg_temp.uid(31), pg_temp.uid(32), pg_temp.uid(33)], 'К1: игроки те же, лишних нет');
select is((select string_agg(distinct amount::int::text, ' ') from tournament_fees where tournament_id = pg_temp.t('Ч2')), '70', 'К2: взнос нового события у всех, старый взнос и скидка не перенесены');
select is((select fee::int from tournaments where id = pg_temp.t('Ч2')), 70, 'К2: взнос самого события');
select is((select count(*)::int || '/' || sum(amount)::int from tournament_fees where tournament_id = pg_temp.t('Ч3')), '3/0', 'К2: взнос не указан: 0 у каждого');
select is((select count(*)::int from tournament_fees where tournament_id in (pg_temp.t('Ч2'), pg_temp.t('Ч3')) and paid), 0, 'К3: отметок об оплате нет');
select is((select count(*)::int from tournament_payments where tournament_id in (pg_temp.t('Ч2'), pg_temp.t('Ч3'))), 0, 'К3: оплат нет');
select is((select count(*)::int from fee_discount_log where ref_id in (pg_temp.t('Ч2'), pg_temp.t('Ч3'))), 0, 'К3: записей о скидках нет');
select is((select count(*)::int from (table src except select player_id, amount, paid from tournament_fees where tournament_id = pg_temp.uid(41)) x), 0, 'К4: взносы старого события прежние');
select is((select count(*)::int || '/' || sum(amount)::int from tournament_payments where tournament_id = pg_temp.uid(41)), '1/100', 'К4: оплаты старого события прежние');
select is((select count(*)::int from tournament_fees where tournament_id in (pg_temp.t('Ч4'), pg_temp.t('Ч5'))), 0, 'К5, К7: состав пустой');

select pg_temp.login(11);
select is((select players from public.event_list() e where e.name = 'Ч2'), 3, 'К1: в списке событий видно 3 игроков');
select pg_temp.logout();

-- К6: отказ и отсутствие следов
select pg_temp.login(12);
select throws_ok(format('select public.event_create(%L, %L, %L, %L, 70, %L)', 'cup', 'U10', 'Чужой', '2027-02-01', pg_temp.uid(41)), '42501', null, 'К6: админ другого клуба не копирует состав');
select pg_temp.logout();
select pg_temp.login(13);
select throws_ok(format('select public.event_create(%L, %L, %L, %L, 70, %L)', 'cup', 'U10', 'Чужой', '2027-02-01', pg_temp.uid(41)), '42501', null, 'К6: тренер не создает событие');
select pg_temp.logout();
select set_config('role', 'anon', true);
select throws_ok(format('select public.event_create(%L, %L, %L, %L, 70, %L)', 'cup', 'U10', 'Чужой', '2027-02-01', '14700000-0000-0000-0000-000000000041'), '42501', null, 'К6: гость не создает событие');
select pg_temp.logout();
select is((select count(*)::int from tournaments where name = 'Чужой'), 0, 'К6: после отказа события нет');
select is((select count(*)::int from tournament_fees f join tournaments t on t.id = f.tournament_id where t.club_id = pg_temp.uid(2)), 0, 'К6: в чужой клуб ничего не попало');

select * from finish();
rollback;
