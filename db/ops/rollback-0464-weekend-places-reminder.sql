-- Откат 0464: пятничного напоминания о местах больше нет. Сначала откатите приложение (иначе переключатель ответит ошибкой).
do $$
declare f regprocedure := to_regprocedure('public.club_setting_history_key(text)');
begin
  if to_regclass('cron.job') is not null then
    execute $q$ select cron.unschedule(jobname) from cron.job where jobname = 'booking-weekend-remind' $q$;
  end if;
  if f is not null then execute replace(pg_get_functiondef(f), ',''booking.weekend_reminder''', ''); end if;
end $$;
drop function if exists public.booking_weekend_remind(timestamptz);
delete from public.club_settings where key = 'booking.weekend_reminder';
