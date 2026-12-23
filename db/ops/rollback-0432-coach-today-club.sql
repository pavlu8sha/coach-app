-- Откат 0432: «Сегодня» снова читает прежние функции 0318, 0356 и 0422. Данные не меняются.
begin;
drop function if exists public.coach_today_club(uuid, text);
commit;
