-- Откат 0487 (#1108): снова 24 часа на ответ и напоминания за 48 и 24 часа. Отказывает, пока впереди есть опубликованный матч с другим сроком:
-- семьи уже видели его в сообщении. Сначала вернуть прежний web, затем этот файл. Сохраненные настройки удаляются, журнал остается. Повтор безопасен.
begin;
set local lock_timeout = '5s';
do $m$
declare r record; def text; other boolean := false;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'matches' and column_name = 'rsvp_hours') then
    execute $q$select exists (select 1 from public.matches where lifecycle_status = 'published' and starts_at > now() and rsvp_hours <> 24)$q$ into other;
    if other then raise exception 'rollback 0487: впереди есть матч с другим сроком ответа'; end if;
  end if;
  for r in select * from (values
    ('public.match_rsvp_publish(uuid)', $q$  update matches set lifecycle_status = 'published',$q$, $q$  mt.rsvp_hours := public.match_hours_setting(mt.club_id, 'matches.rsvpHours'); -- тот же снимок пишет триггер match_rsvp_hours_snap
  update matches set lifecycle_status = 'published',$q$),
    ('public.match_rsvp_publish(uuid)', 'match_rsvp_answer_until(mt.starts_at)', 'match_rsvp_answer_until(mt.starts_at, mt.rsvp_hours)'),
    ('public.match_rsvp_publish(uuid)', $q$'deadline', mt.rsvp_deadline_at)$q$, $q$'deadline', mt.starts_at - make_interval(hours => mt.rsvp_hours))$q$),
    ('public.match_rsvp_invite(uuid,uuid[])', 'match_rsvp_answer_until(mt.starts_at)', 'match_rsvp_answer_until(mt.starts_at, mt.rsvp_hours)'),
    ('public.match_rsvp_update(uuid,jsonb)', 'match_rsvp_answer_until(nw.starts_at)', 'match_rsvp_answer_until(nw.starts_at, mt.rsvp_hours)'),
    ('public.match_rsvp_reschedule(uuid,timestamptz,text,text)', 'match_rsvp_answer_until(p_starts_at)', 'match_rsvp_answer_until(p_starts_at, mt.rsvp_hours)'),
    ('public.rsvp_notify_parent(uuid,uuid,text,uuid[],text)', 'match_rsvp_answer_until(mt.starts_at)', 'match_rsvp_answer_until(mt.starts_at, mt.rsvp_hours)'),
    ('public.rsvp_notify_series(uuid[])', 'match_rsvp_answer_until(mt.starts_at)', 'match_rsvp_answer_until(mt.starts_at, mt.rsvp_hours)'),
    -- Последнее напоминание уходит хотя бы за час до конца ответов, первое не позже последнего
    ('public.rsvp_auto_reminders()', 'select mt.id as m, g.user_id as u, mt.starts_at
', $q$select mt.id as m, g.user_id as u, mt.starts_at, greatest(public.match_hours_setting(mt.club_id, 'matches.remindLastHours'), coalesce(mt.rsvp_hours, 24)) + 1 as last_h
$q$),
    ('public.rsvp_auto_reminders()', $q$mt.starts_at - interval '48 hours'$q$, $q$mt.starts_at - make_interval(hours => greatest(public.match_hours_setting(mt.club_id, 'matches.remindFirstHours'),
             public.match_hours_setting(mt.club_id, 'matches.remindLastHours') + 1, coalesce(mt.rsvp_hours, 24) + 1))$q$),
    ('public.rsvp_auto_reminders()', $q$clock_timestamp() - interval '3 hours'$q$, $q$clock_timestamp() - make_interval(hours => public.match_hours_setting(mt.club_id, 'matches.remindPauseHours'))$q$),
    ('public.rsvp_auto_reminders()', 'group by mt.id, g.user_id, mt.starts_at', 'group by mt.id, g.user_id, mt.starts_at, mt.club_id, mt.rsvp_hours'),
    ('public.rsvp_auto_reminders()', $q$r.starts_at - interval '25 hours'$q$, 'r.starts_at - make_interval(hours => r.last_h)')
  ) v(sig, old_s, new_s) loop
    continue when to_regprocedure(r.sig) is null;
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if position(r.new_s in def) > 0 then execute replace(def, r.new_s, r.old_s);
    elsif position(r.old_s in def) = 0 then raise exception 'rollback 0487: % изменена после 0487', r.sig; end if;
  end loop;
  def := pg_get_functiondef('public.club_setting_history_key(text)'::regprocedure);
  execute replace(def, $q$,'matches.rsvpHours','matches.remindFirstHours','matches.remindLastHours','matches.remindPauseHours'$q$, '');
end $m$;
delete from public.club_settings where key in ('matches.rsvpHours', 'matches.remindFirstHours', 'matches.remindLastHours', 'matches.remindPauseHours');
set constraints all immediate; -- отложенные проверки удаленных строк до изменения таблицы
alter table public.club_settings drop constraint if exists club_settings_match_hours;
drop trigger if exists match_rsvp_hours_snap on public.matches;
comment on column public.matches.rsvp_deadline_at is null;
drop function if exists public.match_rsvp_hours_snap(), public.match_rsvp_answer_until(timestamptz, int), public.match_hours_setting(uuid, text);
alter table public.matches drop constraint if exists matches_rsvp_hours_range, drop column if exists rsvp_hours;
commit;
