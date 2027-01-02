-- pgTAP: способ оплаты в свободном возврате за сбор (миграция 0331, docs/acceptance/camp-refund-method-2026-12-13.md).
-- Условия 1-11 и 13 проверяются здесь; строка preflight на базе без 0331 проверяется шагом preflight_partial в scripts/run-db-tests.sh.
-- Права проверяются на базе с привилегиями по умолчанию Supabase: функция пересоздаётся после alter default privileges.
\set pf `cat db/ops/preflight.sql`
begin;
create extension if not exists pgtap;
select plan(63);
create temp view pf as :pf;

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists camp_refund(uuid, numeric, date, text, uuid, text);
\i db/migrations/0331_camp_refund_method.sql

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 7281, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000b1', 7283, 'Родитель', false),
  ('00000000-0000-0000-0000-0000000000c1', 7284, 'Тренер', false),
  ('00000000-0000-0000-0000-0000000000d1', 7285, 'Локальный админ', false);
insert into players (id, club_id, full_name, status) values ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', 'Аня', 'active');
insert into location_admins (user_id, location) values ('00000000-0000-0000-0000-0000000000d1', 'Исани');
insert into camps (id, club_id, name, location, starts_on, ends_on) values
  ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-00000000c001', 'Сбор', 'Исани', '2099-01-03', '2099-01-10');
insert into camp_tariffs (id, camp_id, name, price, active) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000ca', 'Тариф', 1000, true);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create temp table ids (k text primary key, id uuid);
grant all on ids to public;
create function paid(k text) returns numeric language sql as $$ select coalesce(sum(amount), 0) from camp_payments where participant_id = (select id from ids where k = $1) $$;
create function refunds(k text) returns int language sql as $$ select count(*)::int from camp_payments where kind = 'refund' and participant_id = (select id from ids where k = $1) $$;
create function rmethod(rq uuid) returns text language sql as $$ select method from camp_payments where request_id = rq $$;

select as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'g' || i, camp_register_guest('00000000-0000-0000-0000-0000000000ca', 'Гость ' || i, null, '00000000-0000-0000-0000-0000000000e1', null, null, null) from generate_series(1, 3) i;
select camp_pay((select id from ids where k = 'g' || i), 1000, 'payment', current_date, 'Наличные', null) from generate_series(1, 3) i;

insert into ids select 'p1', camp_register('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000e1', null, null, null);
select camp_pay((select id from ids where k = 'p1'), 1000, 'payment', current_date, 'Наличные', null);
reset role;
select is((select count(*)::int from owner_private.cash_sources('00000000-0000-0000-0000-00000000c001') where stype = 'camp_payments' and player_id is not null and not disputed), 1, '11: до возврата платёж игрока наличными есть в источниках и не спорный');
select as_user('00000000-0000-0000-0000-0000000000a1');

-- 9. объект: одна функция, права на базе с привилегиями Supabase по умолчанию
select is((select count(*)::int from pg_proc where proname = 'camp_refund' and pronamespace = 'public'::regnamespace), 1, '9: перегрузка одна (пятиаргументная 0231 удалена)');
select ok(has_function_privilege('authenticated', 'camp_refund(uuid,numeric,date,text,uuid,text)', 'execute'), '9: authenticated выполняет camp_refund');
select ok(not has_function_privilege('anon', 'camp_refund(uuid,numeric,date,text,uuid,text)', 'execute'), '9: anon не выполняет camp_refund при привилегиях Supabase по умолчанию');
select ok(not has_function_privilege('public', 'camp_refund(uuid,numeric,date,text,uuid,text)', 'execute'), '9: public не выполняет camp_refund');
select ok((select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] from pg_proc p where p.oid = to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)')), '9: security definer, search_path = public, pg_temp');

-- 1. наличные
select is((camp_refund((select id from ids where k = 'g1'), 100, current_date, 'Нал', '00000000-0000-0000-0000-000000000001', 'Наличные')->>'duplicate')::boolean, false, '1: возврат наличными записан, duplicate = false');
select results_eq($$select amount, kind, method, comment from camp_payments where request_id = '00000000-0000-0000-0000-000000000001'$$,
  $$values (-100.00::numeric, 'refund'::text, 'Наличные'::text, 'Нал'::text)$$, '1: сумма с минусом, method = Наличные');
select is(paid('g1'), 900.00::numeric, '1: оплачено уменьшилось на 100');
-- 2. перевод
select camp_refund((select id from ids where k = 'g1'), 50, current_date, null, '00000000-0000-0000-0000-000000000002', 'Перевод');
select is(rmethod('00000000-0000-0000-0000-000000000002'), 'Перевод', '2: method = Перевод');
-- 3. пробелы
select camp_refund((select id from ids where k = 'g1'), 10, current_date, null, '00000000-0000-0000-0000-000000000003', '  Наличные  ');
select is(rmethod('00000000-0000-0000-0000-000000000003'), 'Наличные', '3: пробелы обрезаются');
-- 4. способ не указан
select camp_refund((select id from ids where k = 'g1'), 10, current_date, null, '00000000-0000-0000-0000-000000000004');
select is(rmethod('00000000-0000-0000-0000-000000000004'), null, '4: вызов по пятиаргументной форме (старый интерфейс): method = null');
select camp_refund((select id from ids where k = 'g1'), 10, current_date, null, '00000000-0000-0000-0000-000000000005', null);
select is(rmethod('00000000-0000-0000-0000-000000000005'), null, '4: mth = null: method = null');
select camp_refund((select id from ids where k = 'g1'), 10, current_date, null, '00000000-0000-0000-0000-000000000006', '   ');
select is(rmethod('00000000-0000-0000-0000-000000000006'), null, '4: пустая строка и пробелы: method = null');
select lives_ok($$select camp_refund((select id from ids where k = 'g1'), 10, current_date, null)$$, '4: вызов только с четырьмя аргументами (без ключа и способа) работает');
select is((select method from camp_payments where kind = 'refund' and request_id is null and participant_id = (select id from ids where k = 'g1')), null, '4: без ключа и способа: method = null');
select is(refunds('g1'), 7, '4: возвратов по g1 семь');

-- 5. недопустимый способ
select throws_ok($$select camp_refund((select id from ids where k = 'g2'), 100, current_date, null, '00000000-0000-0000-0000-000000000011', 'Карта')$$, '22023', 'bad method', '5: «Карта» отклонена');
select throws_ok($$select camp_refund((select id from ids where k = 'g2'), 100, current_date, null, '00000000-0000-0000-0000-000000000012', 'cash')$$, '22023', 'bad method', '5: «cash» отклонён');
select throws_ok($$select camp_refund((select id from ids where k = 'g2'), 100, current_date, null, '00000000-0000-0000-0000-000000000013', 'наличные')$$, '22023', 'bad method', '5: другой регистр отклонён');
select is(refunds('g2'), 0, '5: отклонённые вызовы не оставили строк');
select is((select count(*)::int from camp_payments where request_id in ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000013')), 0, '5: ключи не заняты');
select is(paid('g2'), 1000.00::numeric, '5: оплачено не менялось');

-- 6. идемпотентность со способом
select is((camp_refund((select id from ids where k = 'g1'), 100, current_date, 'Нал', '00000000-0000-0000-0000-000000000001', 'Наличные')->>'duplicate')::boolean, true, '6: повтор с тем же способом: duplicate = true');
select is((camp_refund((select id from ids where k = 'g1'), 100, null, 'Нал', '00000000-0000-0000-0000-000000000001', ' Наличные ')->>'duplicate')::boolean, true, '6: повтор без даты и с пробелами в способе: duplicate = true');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 100, current_date, 'Нал', '00000000-0000-0000-0000-000000000001', 'Перевод')$$, '22023', 'request id reused', '6: тот же ключ с другим способом');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 100, current_date, 'Нал', '00000000-0000-0000-0000-000000000001')$$, '22023', 'request id reused', '6: тот же ключ, способ «Наличные» заменён на null');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 10, current_date, null, '00000000-0000-0000-0000-000000000004', 'Наличные')$$, '22023', 'request id reused', '6: ключ без способа, повтор со способом');
select is((camp_refund((select id from ids where k = 'g1'), 10, current_date, null, '00000000-0000-0000-0000-000000000004')->>'duplicate')::boolean, true, '6: ключ без способа, повтор без способа: duplicate = true');
select is(refunds('g1'), 7, '6: после повторов возвратов по-прежнему семь');
select is(paid('g1'), 800.00::numeric, '6: оплачено уменьшилось один раз за каждый возврат (1000 - 100 - 50 - 10*5 = 800)');
-- 7. повтор после возврата всего остатка
select is((camp_refund((select id from ids where k = 'g3'), 1000, current_date, null, '00000000-0000-0000-0000-000000000021', 'Наличные')->>'duplicate')::boolean, false, '7: возврат всего остатка наличными');
select is((camp_refund((select id from ids where k = 'g3'), 1000, current_date, null, '00000000-0000-0000-0000-000000000021', 'Наличные')->>'duplicate')::boolean, true, '7: повтор: duplicate = true, а не refund above paid');
select throws_ok($$select camp_refund((select id from ids where k = 'g3'), 1, current_date, null, '00000000-0000-0000-0000-000000000022', 'Наличные')$$, '22023', 'refund above paid', '7: другой ключ при нулевом остатке: старое правило');

-- 8. старые правила и права; способ проверяется после прав
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 0, current_date, null, '00000000-0000-0000-0000-000000000031', 'Наличные')$$, '22023', 'bad amount', '8: нулевая сумма');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 1, current_date + 400, null, '00000000-0000-0000-0000-000000000032', 'Наличные')$$, '22023', 'bad date', '8: дата в будущем');
select throws_ok($$select camp_refund('00000000-0000-0000-0000-000000000000', 1, current_date, null, '00000000-0000-0000-0000-000000000033', 'Наличные')$$, 'P0002', 'participant not found', '8: несуществующий участник');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 5000, current_date, null, '00000000-0000-0000-0000-000000000034', 'Наличные')$$, '22023', 'refund above paid', '8: больше оплаченного');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 1, current_date, null, '00000000-0000-0000-0000-000000000035', 'Наличные')$$, '42501', 'forbidden', '8: родитель возврат не делает');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 1, current_date, null, '00000000-0000-0000-0000-000000000035', 'Карта')$$, '42501', 'forbidden', '8: родитель с недопустимым способом получает forbidden, а не bad method');
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 1, current_date, null, '00000000-0000-0000-0000-000000000035', 'Наличные')$$, '42501', 'forbidden', '8: тренер возврат не делает');
select as_user('00000000-0000-0000-0000-0000000000d1');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 1, current_date, null, '00000000-0000-0000-0000-000000000035', 'Наличные')$$, '42501', 'forbidden', '8: локальный администратор возврат не делает');
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 100, current_date, 'Нал', '00000000-0000-0000-0000-000000000001', 'Наличные')$$, '42501', 'forbidden', '8: повтор чужого ключа не обходит проверку прав');
select is((select count(*)::int from camp_payments where request_id = '00000000-0000-0000-0000-000000000035'), 0, '8: отклонённые вызовы не оставили строк');

-- 9. прямая запись закрыта
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method) select camp_id, id, null, -1, current_date, 'refund', 'Наличные' from camp_participants limit 1$$, '42501', null, '9: прямой INSERT в camp_payments отклонён');
select throws_ok($$update camp_payments set method = 'Наличные' where kind = 'refund'$$, '42501', null, '9: прямой UPDATE camp_payments отклонён');

-- 10. подмена через pg_temp
discard plans;
create temp table camp_payments (participant_id uuid, amount numeric, kind text);
insert into pg_temp.camp_payments select id, 1000000, 'payment' from ids where k = 'g1';
select throws_ok($$select camp_refund((select id from ids where k = 'g1'), 900, current_date, null, '00000000-0000-0000-0000-000000000051', 'Наличные')$$, '22023', 'refund above paid', '10: временная таблица camp_payments не подменяет настоящую');
drop table pg_temp.camp_payments;
select is((select count(*)::int from public.camp_payments where request_id = '00000000-0000-0000-0000-000000000051'), 0, '10: подменённый вызов не записал возврат');

-- 11. касса 0284: возврат не попадает в источники наличных, но помечает платежи участника спорными
reset role;
select camp_refund((select id from ids where k = 'p1'), 200, current_date, 'Нал', '00000000-0000-0000-0000-000000000061', 'Наличные');
reset role;
select is((select count(*)::int from owner_private.cash_sources('00000000-0000-0000-0000-00000000c001') where stype = 'camp_payments' and player_id is not null and amount < 0), 0, '11: возврат наличными не входит в наличные источники (только положительные суммы)');
select is((select count(*)::int from owner_private.cash_sources('00000000-0000-0000-0000-00000000c001') where stype = 'camp_payments' and player_id is not null), 1, '11: число строк источника не изменилось от самого возврата');
select is((select disputed from owner_private.cash_sources('00000000-0000-0000-0000-00000000c001') where stype = 'camp_payments' and player_id is not null), true, '11: платёж участника с возвратом помечен спорным');
select is((select count(*)::int from camp_payments where kind = 'refund' and method = 'Наличные'), 4, '11: возвратов наличными четыре (g1: 100 и 10 с пробелами, g3: 1000, p1: 200)');

-- 13. откат 0331 и повторное применение
\i db/ops/rollback-0331-camp-refund-method.sql
select ok(to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid)') is not null and to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)') is null, '13: после отката сигнатура 0231');
select is((select count(*)::int from pg_proc where proname = 'camp_refund' and pronamespace = 'public'::regnamespace), 1, '13: после отката одна функция');
select is((select status from pf where migration = '0231_camp_refund_idempotency'), 'APPLIED', '13: после отката 0231 снова APPLIED');
select is((select status from pf where migration = '0331_camp_refund_method'), 'NOT_APPLIED', '13: после отката 0331 NOT_APPLIED');
select is((select count(*)::int from camp_payments where kind = 'refund' and method = 'Наличные'), 4, '13: записанные способы остались в журнале');
\i db/migrations/0331_camp_refund_method.sql
select is((select status from pf where migration = '0331_camp_refund_method'), 'APPLIED', '13: после повторного применения 0331 APPLIED');
select is((select status from pf where migration = '0231_camp_refund_idempotency'), 'APPLIED', '12: на базе с 0331 строка 0231 остаётся APPLIED');
-- 12. preflight различает безопасную и небезопасную установку
alter function camp_refund(uuid, numeric, date, text, uuid, text) set search_path = public;
select isnt((select status from pf where migration = '0331_camp_refund_method'), 'APPLIED', '12: search_path без pg_temp не считается установленным');
alter function camp_refund(uuid, numeric, date, text, uuid, text) set search_path = public, pg_temp;
alter function camp_refund(uuid, numeric, date, text, uuid, text) security invoker;
select isnt((select status from pf where migration = '0331_camp_refund_method'), 'APPLIED', '12: security invoker не считается установленным');
alter function camp_refund(uuid, numeric, date, text, uuid, text) security definer;
grant execute on function camp_refund(uuid, numeric, date, text, uuid, text) to anon;
select isnt((select status from pf where migration = '0331_camp_refund_method'), 'APPLIED', '12: EXECUTE у anon не считается установленным');
revoke execute on function camp_refund(uuid, numeric, date, text, uuid, text) from anon;
select is((select status from pf where migration = '0331_camp_refund_method'), 'APPLIED', '12: после исправления снова APPLIED');

select * from finish();
rollback;
