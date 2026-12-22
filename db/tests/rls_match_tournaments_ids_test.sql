begin;
create extension if not exists pgtap;
select plan(30);

insert into clubs (id, name) values
  ('00000000-0000-0000-0000-00000000c001', 'Клуб A'),
  ('00000000-0000-0000-0000-00000000c002', 'Клуб B');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 7401, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 7402, 'Тренер A', false),
  ('00000000-0000-0000-0000-0000000000b1', 7403, 'Родитель A', false),
  ('00000000-0000-0000-0000-0000000000b2', 7404, 'Родитель B', false);
-- 0363: один аккаунт = один клуб (users.club_id); пользователи фикстуры в клубе c001.
update users set club_id = '00000000-0000-0000-0000-00000000c001' where club_id is null;
update users set club_id = '00000000-0000-0000-0000-00000000c002' where id = '00000000-0000-0000-0000-0000000000b2'; -- родитель B в клубе B
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'U11'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c002', 'U9');
insert into coach_groups (user_id, group_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
insert into players (id, club_id, group_id, full_name) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок A'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000e3', 'Игрок B');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'test', now());
insert into tournaments (id, club_id, team, kind, name, fee) values
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000c001', 'U9', 'championship', 'Чемпионат A', 50),
  ('00000000-0000-0000-0000-0000000000ab', '00000000-0000-0000-0000-00000000c002', 'U9', 'cup', 'Кубок B', 0);
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against, tournament_id, kind, lifecycle_status, starts_at) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', '2026-10-10', 'U9', 'A1', 1, 0, '00000000-0000-0000-0000-0000000000aa', 'game', 'published', '2026-10-10 10:00+04'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c001', '2026-10-11', 'U11', 'A2', 2, 0, '00000000-0000-0000-0000-0000000000aa', 'game', 'published', '2026-10-11 10:00+04'),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c001', '2026-10-12', 'U11', 'A3', 0, 0, null, 'friendly', 'published', '2026-10-12 10:00+04'),
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-00000000c001', '2026-10-13', 'U9', 'A4', null, null, '00000000-0000-0000-0000-0000000000aa', 'game', 'draft', '2026-10-13 10:00+04'),
  ('00000000-0000-0000-0000-0000000000f5', '00000000-0000-0000-0000-00000000c002', '2026-10-14', 'U9', 'B1', 3, 1, '00000000-0000-0000-0000-0000000000ab', 'game', 'published', '2026-10-14 10:00+04');
insert into match_invitations (match_id, club_id, player_id) values
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000d001');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from match_tournaments()), 2, 'родитель A: без фильтра — только свои два матча');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f1,00000000-0000-0000-0000-0000000000f3}'::uuid[])), 2, 'родитель A: выбранные свои матчи');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f2}'::uuid[])), 0, 'родитель A: чужой матч U11 не раскрывается');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f4}'::uuid[])), 0, 'родитель A: черновик не раскрывается');
select is((select count(*)::int from match_tournaments('{}'::uuid[])), 0, 'пустой список — ноль строк');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000ff}'::uuid[])), 0, 'чужой UUID — ноль строк');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f1,00000000-0000-0000-0000-0000000000f5}'::uuid[])), 1, 'смешанный список: только доступный матч');
select is((select tournament_name from match_tournaments('{00000000-0000-0000-0000-0000000000f1}'::uuid[])), 'Чемпионат A', 'название турнира выбранного матча');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f1,00000000-0000-0000-0000-0000000000f2,00000000-0000-0000-0000-0000000000f4}'::uuid[])), 1, 'в выборку родителя попадает только видимый матч');
select is((select count(*)::int from match_tournaments()), (select count(*)::int from match_tournaments(null::uuid[])), 'нулевой аргумент и обёртка дают одинаковый результат');
select is((select match_kind from match_tournaments('{00000000-0000-0000-0000-0000000000f3}'::uuid[])), 'friendly', 'вид товарищеского матча доступен');
select throws_ok($$select fee from tournament_label('00000000-0000-0000-0000-0000000000aa')$$, '42703', null, 'взнос через функцию не отдаётся');

select as_user('00000000-0000-0000-0000-0000000000c1');
select is((select count(*)::int from match_tournaments()), 4, 'тренер A: все матчи клуба, включая черновик');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f4}'::uuid[])), 1, 'тренер A: выбранный черновик доступен');
select is((select tournament_name from match_tournaments('{00000000-0000-0000-0000-0000000000f4}'::uuid[])), 'Чемпионат A', 'тренер A видит турнир черновика');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f1,00000000-0000-0000-0000-0000000000f2,00000000-0000-0000-0000-0000000000f4}'::uuid[])), 3, 'тренер A: три матча одного турнира');
select lives_ok($$select * from match_stats('2026-10-01', '2026-10-31')$$, 'match_stats продолжает работать');

select as_user('00000000-0000-0000-0000-0000000000a1');
-- 0363 (#1236 этап 3а): администратор видит только матчи своего клуба; матч и турнир клуба B ему не видны.
select is((select count(*)::int from match_tournaments()), 4, 'администратор видит все матчи своего клуба');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f5}'::uuid[])), 0, 'администратор не выбирает матч другого клуба');
select is((select tournament_name from match_tournaments('{00000000-0000-0000-0000-0000000000f5}'::uuid[])), null, 'администратор не видит турнир другого клуба');

select as_user('00000000-0000-0000-0000-0000000000b2');
select is((select count(*)::int from match_tournaments()), 1, 'родитель B видит только матч своего клуба');
select is((select count(*)::int from match_tournaments('{00000000-0000-0000-0000-0000000000f1}'::uuid[])), 0, 'родитель B не видит матч клуба A');
select is((select tournament_name from match_tournaments('{00000000-0000-0000-0000-0000000000f5}'::uuid[])), 'Кубок B', 'родитель B видит турнир своего матча');

select is((select prosecdef from pg_proc where oid = to_regprocedure('public.match_tournaments(uuid[])')), false, 'uuid-версия — security invoker');
select is((select prosecdef from pg_proc where oid = to_regprocedure('public.match_tournaments()')), false, 'обёртка без аргументов — security invoker');
select ok(has_function_privilege('authenticated', 'public.match_tournaments(uuid[])', 'execute'), 'authenticated выполняет uuid-версию');
select ok(has_function_privilege('authenticated', 'public.match_tournaments()', 'execute'), 'authenticated выполняет обёртку');
select ok(not has_function_privilege('anon', 'public.match_tournaments(uuid[])', 'execute'), 'anon не выполняет uuid-версию');
select ok(not has_function_privilege('anon', 'public.match_tournaments()', 'execute'), 'anon не выполняет обёртку');
select ok(not has_function_privilege('public', 'public.match_tournaments(uuid[])', 'execute') and not has_function_privilege('public', 'public.match_tournaments()', 'execute'), 'public не выполняет обе версии');

select * from finish();
rollback;
