-- pgTAP: дата начала и правила баллов по клубам (#1236 этап 3к, docs/CLUB_ISOLATION_POINTS_ACCEPTANCE.md, Б1–Б6).
-- Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13750000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); админ без клуба (17).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1375011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1375012,pg_temp.uid(2),true,'Админ Б');
insert into users(id,telegram_id,is_admin,display_name) values (pg_temp.uid(17),1375017,true,'Админ без клуба');
-- Версия правил клуба А с 2090-01-01.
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
grant select on base_params to authenticated;
insert into points_rule_versions(club_id, effective_from, params) select pg_temp.uid(1), '2090-01-01', p from base_params;

-- Б4: каждый админ задаёт дату своего клуба.
select pg_temp.login(11);
select lives_ok($$select public.set_points_start('2095-01-01')$$, 'Б4: админ А задаёт дату начала');
select pg_temp.logout();
select pg_temp.login(12);
select lives_ok($$select public.set_points_start('2097-01-01')$$, 'Б4: админ Б задаёт дату начала');
select lives_ok($$select public.points_rules_save('2099-01-01', (select p from base_params), 'правила Б')$$, 'Б4: админ Б сохраняет правила');
-- Б2: каждый читает дату своего клуба.
select is(public.points_start(), '2097-01-01'::date, 'Б2: админ Б видит дату своего клуба');
-- Б5: список версий Б без версий А.
select is((select count(*)::int from public.points_rules_list() v where v.club_id = pg_temp.uid(1)), 0, 'Б5: админ Б не видит версии правил А');
select is((select count(*)::int from public.points_rules_list() v where v.club_id = pg_temp.uid(2)), 1, 'Б5: админ Б видит свою версию');
select pg_temp.logout();
select pg_temp.login(11);
select is(public.points_start(), '2095-01-01'::date, 'Б2: админ А видит дату своего клуба');
select pg_temp.logout();

select is((select value from club_settings where club_id = pg_temp.uid(1) and key = 'points_start'), '2095-01-01', 'Б4: дата А записана в клуб А');
select is((select value from club_settings where club_id = pg_temp.uid(2) and key = 'points_start'), '2097-01-01', 'Б4: дата Б записана в клуб Б');
select is((select club_id from points_rule_versions where comment = 'правила Б'), pg_temp.uid(2), 'Б4: правила Б записаны в клуб Б');
-- Б1, Б3, Б6: пересчёт берёт дату клуба своей строки.
select is(public.points_start_of(pg_temp.uid(1)), '2095-01-01'::date, 'Б1: дата клуба А');
select is(public.points_start_of(pg_temp.uid(2)), '2097-01-01'::date, 'Б1: дата клуба Б');
select ok((public.points_rules_for(pg_temp.uid(1), '2096-01-01')).id is not null, 'Б6: правила А действуют после даты А, дата Б не мешает');
select ok((public.points_rules_for(pg_temp.uid(1), '2094-12-31')).id is null, 'Б3: до даты А правила А не действуют');

-- Без клуба: запись закрыта.
select pg_temp.login(17);
select throws_ok($$select public.set_points_start('2098-01-01')$$, '42501', null, 'Б4: админ без клуба не задаёт дату');
select throws_ok($$select public.points_rules_save('2099-02-01', (select p from base_params), 'x')$$, '42501', null, 'Б4: админ без клуба не сохраняет правила');
select pg_temp.logout();

select * from finish();
rollback;
