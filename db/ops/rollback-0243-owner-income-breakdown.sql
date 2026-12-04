-- Откат 0243 (#269 PR-D): убрать функции разрезов поступлений Owner. Данных функции не содержат, откат ничего не теряет.
-- Функции 0242 (сводка, список) и реестр владельцев (0240) не затрагиваются. Применять только владельцу БД, после решения владельца продукта.
-- Все имена квалифицированы схемой: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
drop function if exists public.owner_income_breakdown(date, date, date, date);
drop function if exists owner_private.income_dims(uuid[], date, date);
commit;
