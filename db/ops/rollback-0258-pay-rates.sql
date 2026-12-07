-- Откат 0258 (#269, шаг 2, этап 2б-1): убрать ставки оплаты Owner.
-- ВНИМАНИЕ: откат УНИЧТОЖАЕТ все ставки (таблица удаляется целиком). Зарплаты (0257), журнал расходов (0250), шаблоны (0256) и реестр владельцев (0240) не затрагиваются.
-- Перед откатом выгрузите данные: select * from owner_private.pay_rates;
-- Записи public.audit_log (entity = 'pay_rate') остаются.
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой.
begin;
drop function if exists public.owner_pay_rates();
drop function if exists public.owner_pay_rate_void(uuid, text);
drop function if exists public.owner_pay_rate_add(text, text, numeric, date);
drop function if exists owner_private.pay_rate_to_json(owner_private.pay_rates, boolean);
drop function if exists owner_private.pay_rate_on(uuid, text, text, date);
drop table if exists owner_private.pay_rates;
commit;
