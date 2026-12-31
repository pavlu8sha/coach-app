-- Откат 0392: удаляет функции «Месяц ребенка». Таблица player_month_notes со словами тренеров остается, доступа из приложения к ней нет.
begin;
drop function if exists public.child_month_summary(uuid, date);
drop function if exists public.month_note_set(uuid, date, text);
drop function if exists public.month_notes_list(uuid, date);
drop function if exists public.month_note_access(uuid);
commit;
