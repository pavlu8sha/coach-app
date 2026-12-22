-- Откат 0390: удаляет функции «Не придем». Таблица training_absences с предупреждениями родителей остается, доступа из приложения к ней нет.
begin;
drop function if exists public.group_absences_on_date(uuid, date);
drop function if exists public.training_absence_days(uuid, date, date);
drop function if exists public.training_absence_set(uuid, date, date, boolean);
drop function if exists public.training_absence_until(uuid, date);
drop function if exists public.training_day_start(uuid, date);
commit;
