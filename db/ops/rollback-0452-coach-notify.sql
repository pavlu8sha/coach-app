-- Откат 0452: сообщения тренерам выключаются, прежние функции и ключи настроек остаются.
do $$
begin
  if to_regclass('cron.job') is not null then
    execute $q$ select cron.unschedule(jobname) from cron.job where jobname = 'coach-marks-remind' $q$;
  end if;
  execute replace(pg_get_functiondef('public.club_setting_history_key(text)'::regprocedure), ',''coach.notify_changes'',''coach.notify_marks''', '');
end $$;
drop trigger if exists coach_notify_slot on public.schedule_day_changes;
drop trigger if exists coach_notify_move on public.sessions;
drop trigger if exists coach_notify_match on public.matches;
drop table if exists owner_private.coach_notice_events;
drop function if exists owner_private.coach_notify_slot(), owner_private.coach_notify_move(), owner_private.coach_notify_match(), owner_private.coach_notify_flush(),
  owner_private.coach_marks_remind(timestamptz), owner_private.coach_notify_users(uuid, uuid[], date[], text), owner_private.coach_notify_on(uuid, text);
delete from public.club_settings where key in ('coach.notify_changes', 'coach.notify_marks');
