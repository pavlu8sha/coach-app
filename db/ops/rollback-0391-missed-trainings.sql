-- Откат 0391: удаляет функцию «Давно не были». Данных у нее нет. Выполнять до отката 0390.
begin;
drop function if exists public.missed_trainings_list();
commit;
