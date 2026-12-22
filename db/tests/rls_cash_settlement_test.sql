-- pgTAP: #719, этап 2б, погашение обязательства Дима и клуб (0326). Условия: docs/acceptance/cash-handover-719-stage2b-2026-12-17.md (Б1-Б11).
begin;
create extension if not exists pgtap;
select plan(34);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0325_cash_refund_issue.sql
\i db/migrations/0326_cash_settlement.sql

create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('c719s:' || k)::uuid $$;

set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.id('clubA'), 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('a1'), 973901, 'Админ 1', true, pg_temp.id('clubA')),
  (pg_temp.id('coach'), 973904, 'Тренер', false, pg_temp.id('clubA')),
  (pg_temp.id('parent'), 973905, 'Родитель', false, pg_temp.id('clubA')),
  (pg_temp.id('owner'), 973906, 'Дима', false, pg_temp.id('clubA')),
  (pg_temp.id('owner2'), 973907, 'Второй владелец', false, pg_temp.id('clubA'));
insert into owner_private.grants (id, user_id, role, club_id, note) values
  (pg_temp.id('g1'), pg_temp.id('owner'), 'owner', pg_temp.id('clubA'), 'тест'),
  (pg_temp.id('g2'), pg_temp.id('owner2'), 'owner', pg_temp.id('clubA'), 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values (pg_temp.id('clubA'), pg_temp.id('owner'));
-- две части Димы: обязательство 70 (50 + 20); записи созданы как их создает cash_refund_issue
insert into owner_private.cash_refund_fundings (id, club_id, refund_type, refund_id, holder_kind, holder_id, amount, registered_by, request_id, fingerprint) values
  (pg_temp.id('f1'), pg_temp.id('clubA'), 'payments', pg_temp.id('r1'), 'receiver', pg_temp.id('owner'), 50, pg_temp.id('owner'), pg_temp.id('rk1'), 'x1'),
  (pg_temp.id('f2'), pg_temp.id('clubA'), 'payments', pg_temp.id('r2'), 'receiver', pg_temp.id('owner'), 20, pg_temp.id('owner'), pg_temp.id('rk2'), 'x2');
insert into owner_private.cash_settlement_entries (club_id, kind, funding_id, amount, recorded_by) values
  (pg_temp.id('clubA'), 'obligation', pg_temp.id('f1'), 50, pg_temp.id('owner')),
  (pg_temp.id('clubA'), 'obligation', pg_temp.id('f2'), 20, pg_temp.id('owner'));
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- Б1: формула
select is(owner_private.cash_settlement_open(pg_temp.id('clubA')), 70::numeric, 'Б1: open = обязательства 70');

-- Б6: права
select as_user(pg_temp.id('a1'));
select throws_ok($$select public.cash_settlement_repay(10, null, gen_random_uuid())$$, '42501', null, 'Б6: администратор не погашает');
select throws_ok($$select public.cash_settlement_overview()$$, '42501', null, 'Б6: администратор не видит обзор');
select as_user(pg_temp.id('owner2'));
select throws_ok($$select public.cash_settlement_repay(10, null, gen_random_uuid())$$, '42501', null, 'Б6: другой Owner не погашает');
select as_user(pg_temp.id('coach'));
select throws_ok($$select public.cash_settlement_overview()$$, '42501', null, 'Б6: тренер отклонен');
select as_user(pg_temp.id('parent'));
select throws_ok($$select public.cash_settlement_void(gen_random_uuid(), 'x', gen_random_uuid())$$, '42501', null, 'Б6: родитель отклонен');
reset role;
set local role anon;
select throws_ok($$select public.cash_settlement_overview()$$, '42501', null, 'Б6: anon отклонен');
reset role;

-- Б2: погашение
select as_user(pg_temp.id('owner'));
select throws_ok($$select public.cash_settlement_repay(10, null, null)$$, '22023', 'request id required', 'Б7: ключ обязателен');
select throws_ok($$select public.cash_settlement_repay(0, null, gen_random_uuid())$$, '22023', 'bad amount', 'Б2: ноль не принимается');
select throws_ok($$select public.cash_settlement_repay(-5, null, gen_random_uuid())$$, '22023', 'bad amount', 'Б2: минус не принимается');
select throws_ok($$select public.cash_settlement_repay(70.01, null, gen_random_uuid())$$, '22023', 'amount exceeds open', 'Б2: больше обязательства нельзя');
create temp table r1 on commit drop as select public.cash_settlement_repay(30, 'часть долга', pg_temp.id('k1')) j;
grant select on r1 to authenticated;
select is((select (j ->> 'open')::numeric from r1), 40::numeric, 'Б2: после погашения 30 осталось 40');
select is((public.cash_settlement_overview() ->> 'open')::numeric, 40::numeric, 'Б1: open пересчитан');
-- Б7: идемпотентность
select is((public.cash_settlement_repay(30, 'часть долга', pg_temp.id('k1')) ->> 'id'), (select j ->> 'id' from r1), 'Б7: тот же ключ и payload возвращает прежнюю запись');
select is((select count(*)::int from jsonb_array_elements(public.cash_settlement_overview() -> 'entries') e where e ->> 'kind' = 'repayment'), 1, 'Б7: вторая запись не создана');
reset role;
select is((select count(*)::int from public.audit_log where action = 'cash_settlement.repay'), 1, 'Б7: аудит один');
select as_user(pg_temp.id('owner'));
select throws_ok($$select public.cash_settlement_repay(31, 'часть долга', pg_temp.id('k1'))$$, '22023', 'request id reused', 'Б7: тот же ключ и другая сумма');
select throws_ok(format($$select public.cash_settlement_void(%L, 'x', %L)$$, (select j ->> 'id' from r1), pg_temp.id('k1')), '22023', 'request id reused', 'Б7: ключ другой операции');
select is((public.cash_settlement_overview() ->> 'open')::numeric, 40::numeric, 'Б5: обзор: open 40');
select is((public.cash_settlement_overview() ->> 'repaid')::numeric, 30::numeric, 'Б5: обзор: погашено 30');
select is((public.cash_settlement_overview() ->> 'obligations')::numeric, 70::numeric, 'Б5: обзор: обязательств 70');
select is(jsonb_array_length(public.cash_settlement_overview() -> 'entries'), 3, 'Б5: в списке три записи');

-- Б3: отмена погашения
select throws_ok(format($$select public.cash_settlement_void(%L, null, gen_random_uuid())$$, (select j ->> 'id' from r1)), '22023', 'reason required', 'Б3: причина обязательна');
select throws_ok(format($$select public.cash_settlement_void(%L, 'обязательство', gen_random_uuid())$$, (select (e ->> 'id') from jsonb_array_elements(public.cash_settlement_overview() -> 'entries') e where e ->> 'kind' = 'obligation' limit 1)), '22023', 'not a repayment', 'Б3: обязательство этой функцией не отменяется');
select throws_ok($$select public.cash_settlement_void(gen_random_uuid(), 'нет', gen_random_uuid())$$, '22023', 'not found', 'Б3: несуществующая запись');
create temp table v1 on commit drop as select public.cash_settlement_void((select j ->> 'id' from r1)::uuid, 'ошибся суммой', pg_temp.id('kv1')) j;
select is((select (j ->> 'open')::numeric from v1), 70::numeric, 'Б3: после отмены погашения open снова 70');
select is(public.cash_settlement_void((select j ->> 'id' from r1)::uuid, 'ошибся суммой', pg_temp.id('kv1')) ->> 'id', (select j ->> 'id' from v1), 'Б7: повтор отмены с тем же ключом идемпотентен');
select throws_ok(format($$select public.cash_settlement_void(%L, 'снова', gen_random_uuid())$$, (select j ->> 'id' from r1)), '22023', 'already voided', 'Б3: повторная отмена другим ключом отклонена');
select is((public.cash_settlement_overview() ->> 'repaid')::numeric, 0::numeric, 'Б5: погашено 0 после отмены');
reset role;

-- Б8: статический порядок блокировок: L2s раньше FOR UPDATE и после L1 в refund_void
select ok(position('cash_settle:' in lower(p.prosrc)) > position('cash_req:' in lower(p.prosrc)) and position('cash_settle:' in lower(p.prosrc)) < position('for update' in lower(p.prosrc)),
  'Б8: в cash_refund_void блокировка обязательства стоит после ключа и до FOR UPDATE')
  from pg_proc p where p.proname = 'cash_refund_void' and p.pronamespace = 'public'::regnamespace;

-- Б6: журнал неизменяем и закрыт
select as_user(pg_temp.id('owner'));
select throws_ok($$insert into owner_private.cash_settlement_entries (club_id, kind, amount, recorded_by) values (gen_random_uuid(), 'repayment', 1, gen_random_uuid())$$, '42501', null, 'Б6: прямой INSERT закрыт');
select throws_ok($$delete from owner_private.cash_settlement_entries$$, '42501', null, 'Б6: прямой DELETE закрыт');
reset role;
select throws_ok($$update owner_private.cash_settlement_entries set amount = 1$$, '42501', 'history record is immutable', 'Б6: UPDATE суперпользователя тоже отклонен guard');
select throws_ok($$insert into owner_private.cash_settlement_entries (club_id, kind, amount, recorded_by) values ((select id from clubs limit 1), 'repayment_void', 5, (select id from users limit 1))$$, '23514', null, 'Б1: repayment_void без ссылки не вставляется');

select * from finish();
rollback;
