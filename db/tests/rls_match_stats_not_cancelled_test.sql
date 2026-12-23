-- pgTAP 0369 (#893): сводка матчей не считает отмененные матчи, даже со счетом; технический результат и ничья входят.
begin;
create extension if not exists pgtap;
select plan(9);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 8931, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 8932, 'Тренер U10', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U10-A');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
-- Пример из решения Павла: две победы, ничья, поражение и техпобеда (5 матчей, 3 победы), плюс отмененный со счетом и матч без счета.
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against, technical) values
  ('00000000-0000-0000-0000-0000000008b1', '00000000-0000-0000-0000-00000000c001', '2026-10-10', 'U10', 'А', 3, 1, false),
  ('00000000-0000-0000-0000-0000000008b2', '00000000-0000-0000-0000-00000000c001', '2026-10-11', 'U10', 'Б', 2, 0, false),
  ('00000000-0000-0000-0000-0000000008b3', '00000000-0000-0000-0000-00000000c001', '2026-10-12', 'U10', 'В', 1, 1, false),
  ('00000000-0000-0000-0000-0000000008b4', '00000000-0000-0000-0000-00000000c001', '2026-10-13', 'U10', 'Г', 0, 2, false),
  ('00000000-0000-0000-0000-0000000008b5', '00000000-0000-0000-0000-00000000c001', '2026-10-14', 'U10', 'Д', 3, 0, true),
  ('00000000-0000-0000-0000-0000000008b7', '00000000-0000-0000-0000-00000000c001', '2026-10-16', 'U10', 'Ж', null, null, false);
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against, lifecycle_status, starts_at) values
  ('00000000-0000-0000-0000-0000000008b6', '00000000-0000-0000-0000-00000000c001', '2026-10-15', 'U10', 'Е', 5, 0, 'cancelled', '2026-10-15 10:00+04');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

select as_user('00000000-0000-0000-0000-0000000000c1');
select is((select games from match_stats('2026-10-01', '2026-10-31') where kind = 'team'), 5, 'тренер: отмененный и матч без счета не считаются, остается 5');
select is((select wins from match_stats('2026-10-01', '2026-10-31') where kind = 'team'), 3, 'тренер: 3 победы, техпобеда входит');
select is((select draws from match_stats('2026-10-01', '2026-10-31') where kind = 'team'), 1, 'тренер: ничья входит в число матчей');
select is((select losses from match_stats('2026-10-01', '2026-10-31') where kind = 'team'), 1, 'тренер: одно поражение');
select is((select goals_for from match_stats('2026-10-01', '2026-10-31') where kind = 'team'), 9, 'тренер: голы отмененного матча не считаются');
select is((select games from match_stats('2026-10-01', '2026-10-31', 'friendly') where kind = 'team'), 5, 'тренер: фильтр вида матчей работает как в 0082');

select as_user('00000000-0000-0000-0000-0000000000a1');
select is((select games from match_stats('2026-10-01', '2026-10-31') where kind = 'team'), 5, 'администратор: тот же расчет');
reset role;

select ok((select not prosecdef from pg_proc where oid = to_regprocedure('public.match_stats(date,date,text)')), 'security invoker, как в 0082');
select ok(not has_function_privilege('anon', 'public.match_stats(date,date,text)', 'execute'), 'anon не может вызвать');

select * from finish();
rollback;
