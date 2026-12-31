-- Откат убирает только подсказку WEB, без изменения начислений.
begin;
drop function if exists public.parent_debt_status();
commit;
