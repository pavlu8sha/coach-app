-- 0358 (#887): время сервера для решения «матч начался» на экране.
begin;
create extension if not exists pgtap;
select plan(8);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: функция пересоздается после alter default privileges.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists public.server_now();
\i db/migrations/0358_server_now.sql

select ok(to_regprocedure('public.server_now()') is not null, 'server_now() есть');
select ok((select not prosecdef from pg_proc where oid = to_regprocedure('public.server_now()')), 'security invoker');
select ok((select proconfig = array['search_path=""'] from pg_proc where oid = to_regprocedure('public.server_now()')), 'пустой search_path');
select ok((select provolatile = 'v' from pg_proc where oid = to_regprocedure('public.server_now()')), 'volatile: каждый вызов дает текущее время');
select ok(has_function_privilege('authenticated', 'public.server_now()', 'execute'), 'authenticated может вызвать');
select ok(not has_function_privilege('anon', 'public.server_now()', 'execute'), 'anon не может вызвать');

set local role authenticated;
select ok(abs(extract(epoch from (public.server_now() - clock_timestamp()))) < 5, 'authenticated получает текущее время базы');
reset role;

set local role anon;
select throws_ok('select public.server_now()', '42501', null, 'anon получает отказ');
reset role;

select * from finish();
rollback;
