-- pgTAP (0262, #703): серверный агрегат матчей и голов родителя.
-- Условия приёмки: docs/acceptance/parent-home-match-totals-703-2026-12-08.md.
begin;
create extension if not exists pgtap;
select plan(20);

create function tx(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid
$$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U10-A');
insert into users (id, telegram_id, display_name, is_admin) values
  (tx(21), 7031, 'Родитель A', false),
  (tx(22), 7032, 'Родитель B', false);
insert into players (id, club_id, group_id, full_name, status) values
  (tx(31), tx(1), tx(2), 'Ребёнок A1', 'active'),
  (tx(32), tx(1), tx(2), 'Ребёнок A2', 'active'),
  (tx(33), tx(1), tx(2), 'Ребёнок A3 без матчей', 'active'),
  (tx(34), tx(1), tx(2), 'Ребёнок B', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (tx(31), tx(21), 'test', now()),
  (tx(32), tx(21), 'test', now()),
  (tx(33), tx(21), 'test', now()),
  (tx(34), tx(22), 'test', now());

-- 1001 строка одного ребёнка: проверяем отсутствие усечения на лимите PostgREST.
-- played=true у всех, кроме каждого пятого; goals = g mod 4, включая строки played=false.
insert into matches (id, club_id, played_on, team)
select tx(100000 + g), tx(1), date '2026-01-01' + (g % 365), 'U10'
from generate_series(1, 1001) g;
insert into match_players (match_id, player_id, played, goals)
select tx(100000 + g), tx(31), (g % 5 <> 0), (g % 4)
from generate_series(1, 1001) g;

-- Второй ребёнок: 2 матча, голы считаются и у строки played=false.
insert into matches (id, club_id, played_on, team) values
  (tx(200001), tx(1), '2026-02-01', 'U10'),
  (tx(200002), tx(1), '2026-02-02', 'U10'),
  (tx(200003), tx(1), '2026-02-03', 'U10');
insert into match_players (match_id, player_id, played, goals) values
  (tx(200001), tx(32), true, 2),
  (tx(200002), tx(32), true, 3),
  (tx(200003), tx(32), false, 5);

-- Чужой ребёнок другого родителя.
insert into matches (id, club_id, played_on, team) values (tx(300001), tx(1), '2026-03-01', 'U10');
insert into match_players (match_id, player_id, played, goals) values (tx(300001), tx(34), true, 9);

select as_user(tx(21));
select is((select played from parent_match_totals() where player_id = tx(31)), 801, 'A1: 801 сыгранный матч из 1001 строки');
select is((select goals from parent_match_totals() where player_id = tx(31)), 1501, 'A1: голы по всем строкам, без усечения');
select is((select played from parent_match_totals() where player_id = tx(32)), 2, 'A2: только played=true');
select is((select goals from parent_match_totals() where player_id = tx(32)), 10, 'A2: голы включают строку played=false');
select is((select played from parent_match_totals() where player_id = tx(33)), 0, 'A3: ребёнок без матчей — 0 матчей');
select is((select goals from parent_match_totals() where player_id = tx(33)), 0, 'A3: ребёнок без матчей — 0 голов');
select is((select count(*)::int from parent_match_totals() where player_id = tx(34)), 0, 'A: чужой ребёнок не попадает в агрегат');
select is((select count(*)::int from parent_match_totals()), 3, 'A: по одной строке на каждого своего ребёнка');

select as_user(tx(22));
select is((select played from parent_match_totals() where player_id = tx(34)), 1, 'B: видит матч своего ребёнка');
select is((select goals from parent_match_totals() where player_id = tx(34)), 9, 'B: видит голы своего ребёнка');
select is((select count(*)::int from parent_match_totals()), 1, 'B: чужие дети не смешиваются');

reset role;
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select * from parent_match_totals()$$, '42501', 'forbidden', 'без JWT агрегат отказывает');

select ok(has_function_privilege('authenticated', 'public.parent_match_totals()', 'execute'), 'authenticated может вызывать агрегат');
select ok(not has_function_privilege('anon', 'public.parent_match_totals()', 'execute'), 'anon не может вызывать агрегат');
select ok(not has_function_privilege('public', 'public.parent_match_totals()', 'execute'), 'PUBLIC не может вызывать агрегат');
select is((select prosecdef from pg_proc where oid = to_regprocedure('public.parent_match_totals()')), false, 'агрегат — SECURITY INVOKER');
select ok((select proconfig @> array['search_path=public'] from pg_proc where oid = to_regprocedure('public.parent_match_totals()')), 'search_path закреплён');
select is((select provolatile from pg_proc where oid = to_regprocedure('public.parent_match_totals()')), 's'::"char", 'агрегат — STABLE');
select is(to_regclass('public.match_players_player_id_idx') is not null, true, 'индекс match_players(player_id) существует');

select as_user(tx(21));
select is((select count(*)::int from match_players where player_id = tx(34)), 0, 'RLS: чужие строки матчей не видны');

select * from finish();
rollback;
