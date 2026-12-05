-- Откат 0257 (#269, шаг 2, этап 2а): убрать учёт зарплат Owner.
-- ВНИМАНИЕ: откат УНИЧТОЖАЕТ все начисления и выплаты зарплат (таблицы удаляются целиком). Журнал расходов (0250), шаблоны (0256), реестр владельцев (0240) и поступления (0242, 0243) не затрагиваются.
-- Перед откатом выгрузите данные: select * from owner_private.salary_accruals; select * from owner_private.salary_payments;
-- Записи public.audit_log (entity = 'owner_salary_accrual', 'owner_salary_payment') остаются.
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой (одноимённый объект в pg_temp не подменит удаляемый).
begin;
drop function if exists public.owner_salary_detail(text, date, date);
drop function if exists public.owner_salary_summary(date, date);
drop function if exists public.owner_salary_payment_void(uuid, text);
drop function if exists public.owner_salary_payment_add(text, date, numeric, text, date, text);
drop function if exists public.owner_salary_accrual_void(uuid, text);
drop function if exists public.owner_salary_accrual_add(text, date, text, numeric, text);
drop function if exists public.owner_salary_staff();
drop function if exists owner_private.salary_check_months(date, date);
drop function if exists owner_private.salary_totals(uuid, text, date, date);
drop function if exists owner_private.salary_payment_to_json(owner_private.salary_payments);
drop function if exists owner_private.salary_accrual_to_json(owner_private.salary_accruals);
drop function if exists owner_private.salary_staff_name(uuid, text);
drop function if exists owner_private.salary_known(uuid);
drop table if exists owner_private.salary_payments;
drop table if exists owner_private.salary_accruals;
commit;
