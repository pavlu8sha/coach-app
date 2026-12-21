-- 0350: весь клуб, даже если число обязательств выше лимита строк HTTP-ответа.
begin;
create extension if not exists pgtap;
select plan(9);

insert into clubs (id, name) values
  ('10000000-0000-0000-0000-000000000001', 'Фикстура А'),
  ('10000000-0000-0000-0000-000000000002', 'Фикстура Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('10000000-0000-0000-0000-000000000011', 341001, 'Админ А', true, '10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000012', 341002, 'Админ Б', true, '10000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000013', 341003, 'Родитель А', false, '10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000014', 341004, 'Админ без клуба', true, null);
insert into players (id, club_id, full_name, status, external_id)
  select md5('synthetic-attention-debt-player-' || n)::uuid,
    '10000000-0000-0000-0000-000000000001', 'Игрок ' || n, 'active', 'synthetic-attention-debt-player-' || n
  from generate_series(1, 1001) n;
insert into extra_sessions (id, club_id, starts_on, amount, place) values
  ('10000000-0000-0000-0000-000000000021', '10000000-0000-0000-0000-000000000001', public.tbilisi_day(now()) - 2, 1.25, 'Фикстура'),
  ('10000000-0000-0000-0000-000000000022', '10000000-0000-0000-0000-000000000001', public.tbilisi_day(now()) - 1, 2.35, 'Фикстура'),
  ('10000000-0000-0000-0000-000000000023', '10000000-0000-0000-0000-000000000001', public.tbilisi_day(now()) - 1, 90, 'Фикстура');
insert into extra_bookings (session_id, player_id, paid)
  select '10000000-0000-0000-0000-000000000021', md5('synthetic-attention-debt-player-' || n)::uuid, false
  from generate_series(1, 1001) n;
insert into extra_bookings (session_id, player_id, paid) values
  ('10000000-0000-0000-0000-000000000022', md5('synthetic-attention-debt-player-1')::uuid, false),
  ('10000000-0000-0000-0000-000000000023', md5('synthetic-attention-debt-player-1')::uuid, true);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

select as_user('10000000-0000-0000-0000-000000000011');
select is((select count(*) from public.club_dues()), 1002::bigint, 'канонический источник: 1002 неоплаченных обязательства');
select results_eq('select * from public.attention_debt_summary()', 'values (1001::bigint, 1253.60::numeric)',
  'больше 1000 обязательств: один итог, без удвоения игрока и потери копеек');
reset role;

select as_user('10000000-0000-0000-0000-000000000012');
select results_eq('select * from public.attention_debt_summary()', 'values (0::bigint, 0.00::numeric)',
  'клуб Б получает нулевой итог, не долги клуба А');
reset role;

select as_user('10000000-0000-0000-0000-000000000013');
select throws_ok('select * from public.attention_debt_summary()', '42501', 'forbidden', 'родитель не может получить сводку');
reset role;

select as_user('10000000-0000-0000-0000-000000000014');
select throws_ok('select * from public.attention_debt_summary()', '42501', 'forbidden', 'при двух клубах админ без клуба получает отказ');
reset role;

select ok(not has_function_privilege('anon', 'public.attention_debt_summary()', 'execute'), 'anon не может вызвать обертку');
select ok(has_function_privilege('authenticated', 'public.attention_debt_summary()', 'execute'), 'authenticated может вызвать обертку, права проверяет club_dues');
select ok((select not prosecdef from pg_proc where oid = 'public.attention_debt_summary()'::regprocedure), 'security invoker');
select ok((select proconfig = array['search_path=""'] from pg_proc where oid = 'public.attention_debt_summary()'::regprocedure), 'пустой search_path');

select * from finish();
rollback;
