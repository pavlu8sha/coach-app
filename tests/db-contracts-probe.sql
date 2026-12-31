-- Disposable CI database only. No application data is accessed.
begin;
create function public.contract_probe_919() returns uuid
language sql volatile security definer set search_path = public
as $$ select id from public.clubs order by id limit 1 $$;
grant execute on function public.contract_probe_919() to public, anon, authenticated;
create table public.contract_table_919 (id int);
\ir ../scripts/contracts/catalog.sql
rollback;
