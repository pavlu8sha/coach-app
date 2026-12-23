-- Откат 0433: прежнее поведение (ручная отмена поверх каникул снова снимается вместе с ними, дата возобновления только по расписанию).
-- Данные не меняются. Выполнить до отката 0396: без колонки holiday функция изменения дня не работает.
begin;
do $m$
declare
  f regprocedure := to_regprocedure('public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)');
begin
  if f is not null and position(' holiday = false,' in pg_get_functiondef(f)) > 0 then
    execute replace(pg_get_functiondef(f), ' holiday = false,', '');
  end if;
end $m$;

create or replace function public.sdc_holiday_resume(g uuid, d_to date) returns date
language sql stable security definer set search_path = '' as $$
  select min(d_to + n) from generate_series(1, 21) n
   where exists (select 1 from public.weekly_schedule w where w.group_id = g and w.kind = 'Групповая' and w.weekday = extract(isodow from d_to + n)::int)
$$;
revoke execute on function public.sdc_holiday_resume(uuid, date) from public, anon, authenticated;
commit;
