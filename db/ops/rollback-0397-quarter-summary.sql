-- Откат 0397: удаляет функции итогов за 3 месяца и возвращает group_absences_on_date из 0390 (без имени родителя).
-- Таблицы player_month_notes и training_absences с данными остаются. Вернуть итоги месяца: после отката повторно применить 0392_child_month.sql.
begin;
drop function if exists public.child_quarter_summary(uuid, date);
drop function if exists public.quarter_note_set(uuid, date, text);
drop function if exists public.quarter_notes_list(uuid, date);
drop function if exists public.group_absences_on_date(uuid, date);
create or replace function public.group_absences_on_date(g uuid, d date) returns table (player_id uuid, until date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if g is null or d is null then raise exception 'group and date required' using errcode = '22023'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select a.player_id, public.training_absence_until(a.player_id, d)
  from public.training_absences a
  where a.day = d and public.points_group_at(a.player_id, d) = g;
end $$;
revoke execute on function public.group_absences_on_date(uuid, date) from public, anon, service_role;
grant execute on function public.group_absences_on_date(uuid, date) to authenticated;
commit;
