-- Откат 0250 (#269, шаг 1): убрать журнал расходов клуба для Owner.
-- Если применена 0256 (шаблоны), сначала откатите её (rollback-0256-owner-expense-templates.sql): шаблоны ссылаются на категории и расходы.
-- ВНИМАНИЕ: откат УНИЧТОЖАЕТ все внесённые расходы и категории (drop table). Перед откатом выгрузите данные:
--   select * from owner_private.expenses; select * from owner_private.expense_categories;
-- Записи public.audit_log (entity owner_expense, owner_expense_category) остаются. Реестр владельцев (0240), поступления (0242, 0243) не затрагиваются.
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой (одноимённый объект в pg_temp не подменит удаляемый).
begin;
drop function if exists public.owner_expense_categories();
drop function if exists public.owner_expense_category_save(uuid, text);
drop function if exists public.owner_expense_category_archive(uuid, boolean);
drop function if exists public.owner_expense_add(uuid, date, numeric, text, text, text);
drop function if exists public.owner_expense_update(uuid, uuid, date, numeric, text, text, text);
drop function if exists public.owner_expense_void(uuid, text);
drop function if exists public.owner_expense_list(date, date, uuid, text, boolean, integer, integer);
drop function if exists public.owner_expense_summary(date, date);
drop function if exists owner_private.expense_check(uuid, uuid, uuid, date, numeric, text, text, text);
drop function if exists owner_private.expense_to_json(owner_private.expenses);
drop function if exists owner_private.expense_period(date, date);
drop function if exists owner_private.expense_club();
drop table if exists owner_private.expenses;
drop table if exists owner_private.expense_categories;
commit;
