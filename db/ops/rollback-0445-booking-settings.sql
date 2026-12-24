-- Откат 0445 (#1106). Сохраненный срок отмены остается в club_settings и продолжает действовать в booking_cancel; убрать его: строка key = 'booking.cancelHours'.
begin;
alter table public.club_settings drop constraint if exists club_settings_booking_values;
do $m$
declare f regprocedure := to_regprocedure('public.club_setting_history_key(text)');
begin
  if f is not null then execute replace(pg_get_functiondef(f), ',''booking.cancelHours''', ''); end if;
end $m$;
commit;
