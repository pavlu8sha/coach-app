-- Откат 0489 (#1308): форма оплаты снова не показывает филиал дохода. Данные не затрагиваются. Повтор безопасен.
begin;
set local lock_timeout = '5s';
drop function if exists public.payment_income_branch(uuid, text, text);
commit;
