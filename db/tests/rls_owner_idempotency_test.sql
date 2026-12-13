-- pgTAP: #1023, идемпотентность ручных расходов, начислений, выплат и прочих поступлений Owner (0278).
-- Условия: docs/acceptance/owner-finance-1023-idempotency-2026-12-11.md (Р1–Р10).
begin;
create extension if not exists pgtap;
select plan(77);

-- Худший случай: привилегии по умолчанию Supabase.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0278_owner_request_id.sql
\i db/migrations/0278_owner_request_id.sql

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-000010230c01', 'Клуб А'), ('00000000-0000-0000-0000-000010230c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-000010230a01', 102301, 'Владелец А',  false, '00000000-0000-0000-0000-000010230c01'),
  ('00000000-0000-0000-0000-000010230a02', 102302, 'Владелец А2', false, '00000000-0000-0000-0000-000010230c01'),
  ('00000000-0000-0000-0000-000010230a03', 102303, 'Владелец Б',  false, '00000000-0000-0000-0000-000010230c02'),
  ('00000000-0000-0000-0000-000010230a04', 102304, 'Админ',       true,  '00000000-0000-0000-0000-000010230c01'),
  ('00000000-0000-0000-0000-000010230a05', 102305, 'Тренер',      false, '00000000-0000-0000-0000-000010230c01'),
  ('00000000-0000-0000-0000-000010230a06', 102306, 'Родитель',    false, '00000000-0000-0000-0000-000010230c01');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-000010230b01', '00000000-0000-0000-0000-000010230a01', 'owner', '00000000-0000-0000-0000-000010230c01', 'тест'),
  ('00000000-0000-0000-0000-000010230b02', '00000000-0000-0000-0000-000010230a02', 'owner', '00000000-0000-0000-0000-000010230c01', 'тест'),
  ('00000000-0000-0000-0000-000010230b03', '00000000-0000-0000-0000-000010230a03', 'owner', '00000000-0000-0000-0000-000010230c02', 'тест');
insert into owner_private.expense_categories (id, club_id, name) values
  ('00000000-0000-0000-0000-000010230d01', '00000000-0000-0000-0000-000010230c01', 'Аренда'),
  ('00000000-0000-0000-0000-000010230d02', '00000000-0000-0000-0000-000010230c01', 'Инвентарь');
insert into owner_private.expense_templates (id, club_id, name, category_id, amount) values
  ('00000000-0000-0000-0000-000010230e01', '00000000-0000-0000-0000-000010230c01', 'Шаблон аренды', '00000000-0000-0000-0000-000010230d01', 100);
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- Ключи операций
-- k01 расход; k02 расход из шаблона; k03 расход «разные ключи» (два); k04 начисление; k05 выплата; k06 прочее поступление
create function pg_temp.k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00001023f0' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.audits(a text) returns int language sql stable as $$ select count(*)::int from public.audit_log where action = a and actor_id in ('00000000-0000-0000-0000-000010230a01', '00000000-0000-0000-0000-000010230a02') $$;

-- ── Расходы ──────────────────────────────────────────────────────────────
select as_user('00000000-0000-0000-0000-000010230a01');
create temp table e1 on commit drop as select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 50.5, 'Isani', 'Наличные', 'первый', pg_temp.k(1)) j;
grant select on e1 to authenticated;
select is((select (j ->> 'duplicate')::boolean from e1), false, 'Р1: первая запись по ключу: duplicate = false');
create temp table e1r on commit drop as select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 50.5, 'Isani', 'Наличные', 'первый', pg_temp.k(1)) j;
grant select on e1r to authenticated;
select is((select (j ->> 'duplicate')::boolean from e1r), true, 'Р1: повтор того же запроса: duplicate = true');
select is((select j ->> 'id' from e1r), (select j ->> 'id' from e1), 'Р1: повтор возвращает ту же запись');
reset role;
select is((select count(*)::int from owner_private.expenses where request_id = pg_temp.k(1)), 1, 'Р1: по ключу одна строка');
select as_user('00000000-0000-0000-0000-000010230a01');
reset role;
select is(pg_temp.audits('owner_expense.add'), 1, 'Р5: повтор не пишет второй audit_log');
select as_user('00000000-0000-0000-0000-000010230a01');
select is((select j ->> 'amount' from e1r), '50.50', 'Р1: ответ повтора содержит поля записи как раньше (сумма)');

select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 51, 'Isani', 'Наличные', 'первый', pg_temp.k(1))$$, '22023', 'request id reused', 'Р2: другая сумма при том же ключе отклонена');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d02', current_date, 50.5, 'Isani', 'Наличные', 'первый', pg_temp.k(1))$$, '22023', 'request id reused', 'Р2: другая категория при том же ключе отклонена');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date - 1, 50.5, 'Isani', 'Наличные', 'первый', pg_temp.k(1))$$, '22023', 'request id reused', 'Р2: другая дата при том же ключе отклонена');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 50.5, 'Ortachala', 'Наличные', 'первый', pg_temp.k(1))$$, '22023', 'request id reused', 'Р2: другой филиал при том же ключе отклонён');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 50.5, 'Isani', 'Перевод', 'первый', pg_temp.k(1))$$, '22023', 'request id reused', 'Р2: другой способ при том же ключе отклонён');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 50.5, 'Isani', 'Наличные', 'другой', pg_temp.k(1))$$, '22023', 'request id reused', 'Р2: другой комментарий при том же ключе отклонён');
reset role;
select is((select count(*)::int from owner_private.expenses where request_id = pg_temp.k(1)), 1, 'Р2: отклонённые повторы ничего не создали');
select as_user('00000000-0000-0000-0000-000010230a01');
reset role;
select is(pg_temp.audits('owner_expense.add'), 1, 'Р2: отклонённые повторы не пишут журнал');
select as_user('00000000-0000-0000-0000-000010230a01');
select lives_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 50.50, '  Isani ', 'Наличные', ' первый ', pg_temp.k(1))$$, 'Р2: те же значения с пробелами и 50.50 считаются тем же запросом');

-- Р3: без ключа и с разными ключами
select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 70, null, null, 'одинаковый');
select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 70, null, null, 'одинаковый');
reset role;
select is((select count(*)::int from owner_private.expenses where comment = 'одинаковый'), 2, 'Р3: два одинаковых расхода без ключа: две записи (прежнее поведение, переходный период)');
select as_user('00000000-0000-0000-0000-000010230a01');
select is((select (public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 71, null, null, 'без ключа') ->> 'duplicate')::boolean), false, 'Р1: вызов без ключа (старая схема из шести аргументов) работает, duplicate = false');
select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 72, null, null, 'два ключа', pg_temp.k(3));
select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 72, null, null, 'два ключа', pg_temp.k(13));
reset role;
select is((select count(*)::int from owner_private.expenses where comment = 'два ключа'), 2, 'Р3: два одинаковых расхода с разными ключами: две записи');
select as_user('00000000-0000-0000-0000-000010230a01');

-- Расход из шаблона и общий ключ с обычным расходом
create temp table t1 on commit drop as select public.owner_expense_add_from_template('00000000-0000-0000-0000-000010230e01', '00000000-0000-0000-0000-000010230d01', current_date, 100, null, null, 'шаблон', pg_temp.k(2)) j;
grant select on t1 to authenticated;
select is((select (j ->> 'duplicate')::boolean from t1), false, 'Р1: расход из шаблона: первая запись duplicate = false');
select is((select (public.owner_expense_add_from_template('00000000-0000-0000-0000-000010230e01', '00000000-0000-0000-0000-000010230d01', current_date, 100, null, null, 'шаблон', pg_temp.k(2)) ->> 'id')), (select j ->> 'id' from t1), 'Р1: повтор расхода из шаблона возвращает ту же запись');
reset role;
select is((select count(*)::int from owner_private.expenses where request_id = pg_temp.k(2)), 1, 'Р4: по ключу шаблонного расхода одна строка');
select as_user('00000000-0000-0000-0000-000010230a01');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 100, null, null, 'шаблон', pg_temp.k(2))$$, '22023', 'request id reused', 'Р2: ключ шаблонного расхода нельзя использовать для расхода без шаблона');
select throws_ok($$select public.owner_expense_add_from_template('00000000-0000-0000-0000-000010230e01', '00000000-0000-0000-0000-000010230d01', current_date, 101, null, null, 'шаблон', pg_temp.k(2))$$, '22023', 'request id reused', 'Р2: другая сумма при том же ключе шаблонного расхода отклонена');
reset role;
select is(pg_temp.audits('owner_expense.add'), 7, 'Р5: журнал: 7 фактически созданных расходов (k01, без ключа ×2, без ключа 71, два ключа ×2, шаблон), повторы не считаются');
select as_user('00000000-0000-0000-0000-000010230a01');

-- Изоляция ключа по автору
reset role;
select as_user('00000000-0000-0000-0000-000010230a02');
select is((select (public.owner_expense_add('00000000-0000-0000-0000-000010230d02', current_date, 9, null, null, 'второй владелец', pg_temp.k(1)) ->> 'duplicate')::boolean), false, 'Р6: тот же ключ у другого владельца создаёт его собственную запись, чужая не возвращается');
reset role;

-- ── Начисления ───────────────────────────────────────────────────────────
select as_user('00000000-0000-0000-0000-000010230a01');
create temp table a1 on commit drop as select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'fixed', 500, 'оклад', pg_temp.k(4)) j;
grant select on a1 to authenticated;
select is((select (j ->> 'duplicate')::boolean from a1), false, 'Р1: начисление: первая запись duplicate = false');
select is((select (public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'fixed', 500, 'оклад', pg_temp.k(4)) ->> 'id')), (select j ->> 'id' from a1), 'Р1: повтор начисления возвращает ту же запись');
select is((select (public.owner_salary_accrual_add('  иван   иванов ', date_trunc('month', current_date)::date, 'fixed', 500.00, ' оклад ', pg_temp.k(4)) ->> 'duplicate')::boolean), true, 'Р2: то же имя в другом написании, пробелы и 500.00 — тот же запрос');
reset role;
select is((select count(*)::int from owner_private.salary_accruals where request_id = pg_temp.k(4)), 1, 'Р4: по ключу одно начисление');
select as_user('00000000-0000-0000-0000-000010230a01');
reset role;
select is(pg_temp.audits('owner_salary_accrual.add'), 1, 'Р5: одно начисление — один audit_log');
select as_user('00000000-0000-0000-0000-000010230a01');
select throws_ok($$select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'fixed', 501, 'оклад', pg_temp.k(4))$$, '22023', 'request id reused', 'Р2: другая сумма начисления отклонена');
select throws_ok($$select public.owner_salary_accrual_add('Пётр Петров', date_trunc('month', current_date)::date, 'fixed', 500, 'оклад', pg_temp.k(4))$$, '22023', 'request id reused', 'Р2: другой сотрудник отклонён');
select throws_ok($$select public.owner_salary_accrual_add('Иван Иванов', (date_trunc('month', current_date) - interval '1 month')::date, 'fixed', 500, 'оклад', pg_temp.k(4))$$, '22023', 'request id reused', 'Р2: другой период отклонён');
select throws_ok($$select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'bonus', 500, 'оклад', pg_temp.k(4))$$, '22023', 'request id reused', 'Р2: другой вид отклонён');
select throws_ok($$select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'fixed', 500, 'иное основание', pg_temp.k(4))$$, '22023', 'request id reused', 'Р2: другое основание отклонено');
select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'bonus', 80, 'премия');
select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'bonus', 80, 'премия');
reset role;
select is((select count(*)::int from owner_private.salary_accruals where basis = 'премия'), 2, 'Р3: два одинаковых начисления без ключа: две записи');
select as_user('00000000-0000-0000-0000-000010230a01');
select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'bonus', 81, 'два ключа', pg_temp.k(14));
select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'bonus', 81, 'два ключа', pg_temp.k(24));
reset role;
select is((select count(*)::int from owner_private.salary_accruals where basis = 'два ключа'), 2, 'Р3: два одинаковых начисления с разными ключами: две записи');
select as_user('00000000-0000-0000-0000-000010230a01');
reset role;
select is((select count(*)::int from owner_private.salary_accruals where request_id is null and basis <> 'премия'), 0, 'Р1: записи без ключа только те, что созданы без ключа');
select as_user('00000000-0000-0000-0000-000010230a01');

-- ── Выплаты ──────────────────────────────────────────────────────────────
create temp table p1 on commit drop as select public.owner_salary_payment_add('Иван Иванов', current_date, 300, 'Перевод', date_trunc('month', current_date)::date, 'аванс', pg_temp.k(5)) j;
grant select on p1 to authenticated;
select is((select (j ->> 'duplicate')::boolean from p1), false, 'Р1: выплата: первая запись duplicate = false');
select is((select (public.owner_salary_payment_add('Иван Иванов', current_date, 300, 'Перевод', date_trunc('month', current_date)::date, 'аванс', pg_temp.k(5)) ->> 'id')), (select j ->> 'id' from p1), 'Р1: повтор выплаты возвращает ту же запись');
reset role;
select is((select count(*)::int from owner_private.salary_payments where request_id = pg_temp.k(5)), 1, 'Р4: по ключу одна выплата');
select as_user('00000000-0000-0000-0000-000010230a01');
reset role;
select is(pg_temp.audits('owner_salary_payment.add'), 1, 'Р5: одна выплата — один audit_log');
select as_user('00000000-0000-0000-0000-000010230a01');
select throws_ok($$select public.owner_salary_payment_add('Иван Иванов', current_date, 301, 'Перевод', date_trunc('month', current_date)::date, 'аванс', pg_temp.k(5))$$, '22023', 'request id reused', 'Р2: другая сумма выплаты отклонена');
select throws_ok($$select public.owner_salary_payment_add('Иван Иванов', current_date, 300, 'Наличные', date_trunc('month', current_date)::date, 'аванс', pg_temp.k(5))$$, '22023', 'request id reused', 'Р2: другой способ выплаты отклонён');
select throws_ok($$select public.owner_salary_payment_add('Иван Иванов', current_date - 1, 300, 'Перевод', date_trunc('month', current_date)::date, 'аванс', pg_temp.k(5))$$, '22023', 'request id reused', 'Р2: другая дата выплаты отклонена');
select throws_ok($$select public.owner_salary_payment_add('Иван Иванов', current_date, 300, 'Перевод', null, 'аванс', pg_temp.k(5))$$, '22023', 'request id reused', 'Р2: другой период выплаты отклонён');
select throws_ok($$select public.owner_salary_payment_add('Иван Иванов', current_date, 300, 'Перевод', date_trunc('month', current_date)::date, 'иное', pg_temp.k(5))$$, '22023', 'request id reused', 'Р2: другой комментарий выплаты отклонён');
select public.owner_salary_payment_add('Иван Иванов', current_date, 40, 'Наличные', null, 'одинаковая');
select public.owner_salary_payment_add('Иван Иванов', current_date, 40, 'Наличные', null, 'одинаковая');
reset role;
select is((select count(*)::int from owner_private.salary_payments where comment = 'одинаковая'), 2, 'Р3: две одинаковые выплаты без ключа: две записи');
select as_user('00000000-0000-0000-0000-000010230a01');
select public.owner_salary_payment_add('Иван Иванов', current_date, 41, 'Наличные', null, 'два ключа', pg_temp.k(15));
select public.owner_salary_payment_add('Иван Иванов', current_date, 41, 'Наличные', null, 'два ключа', pg_temp.k(25));
reset role;
select is((select count(*)::int from owner_private.salary_payments where comment = 'два ключа'), 2, 'Р3: две одинаковые выплаты с разными ключами: две записи');
select as_user('00000000-0000-0000-0000-000010230a01');

-- ── Прочие поступления ───────────────────────────────────────────────────
create temp table o1 on commit drop as select public.owner_other_income_add(current_date, 1000, 'Спонсор', 'Перевод', 'взнос', null, null, null, pg_temp.k(6)) j;
grant select on o1 to authenticated;
select is((select (j ->> 'duplicate')::boolean from o1), false, 'Р1: прочее поступление: первая запись duplicate = false');
select is((select (public.owner_other_income_add(current_date, 1000, 'Спонсор', 'Перевод', 'взнос', null, null, null, pg_temp.k(6)) ->> 'id')), (select j ->> 'id' from o1), 'Р1: повтор прочего поступления возвращает ту же запись');
reset role;
select is((select count(*)::int from owner_private.other_income where request_id = pg_temp.k(6)), 1, 'Р4: по ключу одно поступление');
select as_user('00000000-0000-0000-0000-000010230a01');
reset role;
select is(pg_temp.audits('owner_other_income.add'), 1, 'Р5: одно поступление — один audit_log');
select as_user('00000000-0000-0000-0000-000010230a01');
select throws_ok($$select public.owner_other_income_add(current_date, 1001, 'Спонсор', 'Перевод', 'взнос', null, null, null, pg_temp.k(6))$$, '22023', 'request id reused', 'Р2: другая сумма поступления отклонена');
select throws_ok($$select public.owner_other_income_add(current_date, 1000, 'Другой', 'Перевод', 'взнос', null, null, null, pg_temp.k(6))$$, '22023', 'request id reused', 'Р2: другой источник отклонён');
select throws_ok($$select public.owner_other_income_add(current_date - 1, 1000, 'Спонсор', 'Перевод', 'взнос', null, null, null, pg_temp.k(6))$$, '22023', 'request id reused', 'Р2: другая дата поступления отклонена');
select public.owner_other_income_add(current_date, 5, 'Мелочь', null, null, null, null, null);
select public.owner_other_income_add(current_date, 5, 'Мелочь', null, null, null, null, null);
reset role;
select is((select count(*)::int from owner_private.other_income where source = 'Мелочь'), 2, 'Р3: два одинаковых поступления без ключа: две записи');
select as_user('00000000-0000-0000-0000-000010230a01');
reset role;

-- ── Права (Р6) ───────────────────────────────────────────────────────────
select as_user('00000000-0000-0000-0000-000010230a04');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 1, null, null, null, pg_temp.k(40))$$, '42501', 'forbidden', 'Р6: администратор (не Owner): расход закрыт');
select throws_ok($$select public.owner_salary_payment_add('Иван Иванов', current_date, 1, 'Перевод', null, null, pg_temp.k(41))$$, '42501', 'forbidden', 'Р6: администратор: выплата закрыта');
reset role;
select as_user('00000000-0000-0000-0000-000010230a05');
select throws_ok($$select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'fixed', 1, 'x', pg_temp.k(42))$$, '42501', 'forbidden', 'Р6: тренер: начисление закрыто');
reset role;
select as_user('00000000-0000-0000-0000-000010230a06');
select throws_ok($$select public.owner_other_income_add(current_date, 1, 'x', null, null, null, null, null, pg_temp.k(43))$$, '42501', 'forbidden', 'Р6: родитель: прочее поступление закрыто');
select throws_ok($$insert into owner_private.expenses (club_id, category_id, spent_on, amount, request_id) values ('00000000-0000-0000-0000-000010230c01', '00000000-0000-0000-0000-000010230d01', current_date, 1, '00000000-0000-0000-0000-00001023f099')$$, '42501', null, 'Р6: прямая запись в таблицу расходов закрыта');
reset role;
select is((select count(*)::int from owner_private.expenses where request_id in (pg_temp.k(40), pg_temp.k(99))), 0, 'Р6: отказы ничего не создали');
set local role anon;
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 1, null, null, null, null)$$, '42501', null, 'Р6: anon: расход закрыт');
reset role;

-- Р8: сигнатуры
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('owner_expense_add', 'owner_expense_add_from_template', 'owner_salary_accrual_add', 'owner_salary_payment_add', 'owner_other_income_add')), 5, 'Р8: по одной сигнатуре на функцию (старых без ключа нет, неоднозначности нет)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('owner_expense_add', 'owner_expense_add_from_template', 'owner_salary_accrual_add', 'owner_salary_payment_add', 'owner_other_income_add')
            and 'p_request' = any (p.proargnames)), 5, 'Р8: у каждой есть p_request');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'service_role']) r
            where n.nspname = 'public' and p.proname in ('owner_expense_add', 'owner_expense_add_from_template', 'owner_salary_accrual_add', 'owner_salary_payment_add', 'owner_other_income_add') and has_function_privilege(r, p.oid, 'execute')), 0, 'Р6: anon и service_role не исполняют новые функции при привилегиях по умолчанию Supabase');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where n.nspname = 'public' and p.proname in ('owner_expense_add', 'owner_expense_add_from_template', 'owner_salary_accrual_add', 'owner_salary_payment_add', 'owner_other_income_add') and a.grantee = 0), 0, 'Р6: PUBLIC не исполняет новые функции');
select is((select count(*)::int from pg_indexes where schemaname = 'owner_private' and indexname in ('expenses_request_uq', 'salary_accruals_request_uq', 'salary_payments_request_uq', 'other_income_request_uq')), 4, 'Р1: четыре уникальных индекса (автор, ключ)');

-- Р9: обязательный ключ включается настройкой клуба (переходный период закончен)
set local session_replication_role = replica;
insert into club_settings (club_id, key, scope, value) values ('00000000-0000-0000-0000-000010230c02', 'owner.require_request_id', '', 'on');
set local session_replication_role = origin;
select as_user('00000000-0000-0000-0000-000010230a01');
select lives_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 3, null, null, 'чужая настройка')$$, 'Р9: настройка другого клуба не требует ключ у клуба А');
reset role;
set local session_replication_role = replica;
insert into club_settings (club_id, key, scope, value) values ('00000000-0000-0000-0000-000010230c01', 'owner.require_request_id', '', 'on');
set local session_replication_role = origin;
select as_user('00000000-0000-0000-0000-000010230a01');
select throws_ok($$select public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 3, null, null, 'нет ключа Р9')$$, '22023', 'request id required', 'Р9: расход без ключа после включения: request id required');
select throws_ok($$select public.owner_expense_add_from_template('00000000-0000-0000-0000-000010230e01', '00000000-0000-0000-0000-000010230d01', current_date, 3, null, null, null)$$, '22023', 'request id required', 'Р9: расход из шаблона без ключа отклонён');
select throws_ok($$select public.owner_salary_accrual_add('Иван Иванов', date_trunc('month', current_date)::date, 'bonus', 3, 'x')$$, '22023', 'request id required', 'Р9: начисление без ключа отклонено');
select throws_ok($$select public.owner_salary_payment_add('Иван Иванов', current_date, 3, 'Перевод', null, null)$$, '22023', 'request id required', 'Р9: выплата без ключа отклонена');
select throws_ok($$select public.owner_other_income_add(current_date, 3, 'Источник', null, null, null, null, null)$$, '22023', 'request id required', 'Р9: прочее поступление без ключа отклонено');
select is((select (public.owner_expense_add('00000000-0000-0000-0000-000010230d01', current_date, 3, null, null, 'с ключом', pg_temp.k(60)) ->> 'duplicate')::boolean), false, 'Р9: с ключом после включения всё работает');
reset role;
select is((select count(*)::int from owner_private.expenses where comment = 'нет ключа Р9'), 0, 'Р9: отказанные вызовы ничего не создали');

select * from finish();
rollback;
