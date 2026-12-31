-- Откат 0393: убирает функцию личной истории тренера. Данные не меняются, вкладка «Мои» покажет пояснение.
begin;
drop function if exists public.coach_history(date);
commit;
