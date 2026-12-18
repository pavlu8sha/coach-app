-- Откат 0350: удаляет только обертку для итогов. Существующий club_dues() и данные не меняются.
begin;
drop function if exists public.attention_debt_summary();
commit;
