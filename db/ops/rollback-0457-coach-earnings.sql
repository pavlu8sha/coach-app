-- Откат 0457: тренеры больше не видят заработок, кому был открыт доступ, забывается. Начисления и выплаты не меняются.
begin;
drop function if exists public.coach_earnings(date);
drop function if exists public.owner_coach_earnings_set(uuid, integer, boolean);
drop function if exists public.owner_coach_earnings_list();
drop table if exists public.coach_earnings_access;
commit;
