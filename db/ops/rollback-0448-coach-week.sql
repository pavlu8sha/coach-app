-- Откат 0448. Данных функция не хранит; «Неделя» покажет «Расписание недели пока недоступно».
drop function if exists public.coach_week(uuid, boolean);
