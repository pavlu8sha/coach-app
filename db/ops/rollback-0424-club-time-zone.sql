-- Откат 0424 (#1236, #1109): снова один пояс Asia/Tbilisi. Отказывает, пока есть клуб с другим поясом. После отката приложение показывает Тбилиси.
do $m$
declare r record; def text;
begin
  if exists (select 1 from public.club_profile where time_zone <> 'Asia/Tbilisi') then raise exception 'rollback 0424: есть клуб с другим поясом'; end if;
  for r in select * from (values
    ('public.camp_public(text)', $q$ends_on >= (now() at time zone 'Asia/Tbilisi')::date$q$, $q$ends_on >= (now() at time zone public.club_tz_of(club_id))::date$q$),
    ('public.camp_notify_event()', $q$new.at at time zone 'Asia/Tbilisi'$q$, $q$new.at at time zone public.club_tz_of(c.club_id)$q$),
    ('public.rsvp_auto_reminders()', $q$if rsvp_claim_reminder(r.m, r.u, k, null) then$q$,
      $q$perform set_config('app.club_tz', public.club_tz_of((select x.club_id from public.matches x where x.id = r.m)), true);
    if rsvp_claim_reminder(r.m, r.u, k, null) then$q$),
    ('public.rsvp_auto_reminders()', 'return q;', $q$perform set_config('app.club_tz', '', true);
  return q;$q$),
    ('public.ind_autocreate(date)', $q$from individual_templates where active loop$q$, $q$from individual_templates where active loop
    perform set_config('app.club_tz', public.club_tz_of(r.club_id), true);
    local_now := now() at time zone public.club_tz_of(r.club_id); base := coalesce(from_d, local_now::date);$q$),
    ('public.ind_autocreate(date)', 'return n;', $q$perform set_config('app.club_tz', '', true);
  return n;$q$)
  ) v(sig, old_s, new_s) loop
    if to_regprocedure(r.sig) is null then continue; end if;
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if position(r.new_s in def) = 0 then raise exception 'rollback 0424: % изменена после 0424', r.sig; end if;
    execute replace(def, r.new_s, r.old_s);
  end loop;
  for r in select p.oid, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace
      where p.prokind = 'f' and s.nspname not like 'pg\_%' and p.prosrc like '%(select public.club_tz())%' loop
    def := replace(replace(pg_get_functiondef(r.oid), 'tbilisi_day((select public.club_tz()), ', 'tbilisi_day('), 'time zone (select public.club_tz())', $q$time zone 'Asia/Tbilisi'$q$);
    if r.proname in ('tbilisi_day', 'rsvp_when') then def := regexp_replace(def, E'\n STABLE', E'\n IMMUTABLE'); end if;
    execute def;
  end loop;
end $m$;
-- Прежний ответ club_currency (0423): без пояса
create or replace function public.club_currency() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club(); a boolean := public.is_admin() is true;
begin
  return jsonb_build_object('currency', coalesce((select p.currency from public.club_profile p where p.club_id = c), 'GEL'))
    || case when a then jsonb_build_object('can_change',
         exists (select 1 from public.club_profile p where p.club_id = c) and not public.club_money_started(c)) else '{}'::jsonb end;
end $$;
drop function if exists public.club_time_zone_set(uuid, text), public.club_schedule_started(uuid), public.club_tz(), public.club_tz_of(uuid), public.tbilisi_day(text, timestamptz);
alter table public.club_profile drop constraint if exists club_profile_time_zone_known, drop constraint if exists club_profile_time_zone_tbilisi;
alter table public.club_profile add constraint club_profile_time_zone_tbilisi check (time_zone = 'Asia/Tbilisi');
