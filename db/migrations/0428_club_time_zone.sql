-- 0428 (#1236, #1109): часовой пояс клуба. Условия: docs/CLUB_TIME_ZONE_ACCEPTANCE.md. Требует 0361 и 0423. Откат: db/ops/rollback-0428-club-time-zone.sql.
-- Тела функций не переписываются: в текущих определениях заменяется только time zone 'Asia/Tbilisi'. Миграцию можно применить повторно:
-- это нужно, если позже другая миграция вернула в функцию постоянный пояс (preflight покажет NOT_APPLIED).
set check_function_bodies = off;

do $m$
begin
  if to_regclass('public.club_profile') is not null and to_regprocedure('public.club_currency()') is null then raise exception '0428: сначала примените 0423'; end if;
end $m$;

alter table if exists public.club_profile add column if not exists time_zone text not null default 'Asia/Tbilisi';
alter table if exists public.club_profile drop constraint if exists club_profile_time_zone_tbilisi, drop constraint if exists club_profile_time_zone_known;
alter table if exists public.club_profile add constraint club_profile_time_zone_known check (time_zone in (
  'Europe/Lisbon', 'Europe/London', 'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin', 'Europe/Rome', 'Europe/Prague', 'Europe/Warsaw', 'Europe/Belgrade',
  'Europe/Athens', 'Europe/Bucharest', 'Europe/Chisinau', 'Europe/Kyiv', 'Europe/Vilnius', 'Europe/Riga', 'Europe/Tallinn', 'Europe/Helsinki',
  'Asia/Nicosia', 'Asia/Jerusalem', 'Europe/Kaliningrad', 'Europe/Istanbul', 'Europe/Minsk', 'Europe/Moscow',
  'Asia/Tbilisi', 'Asia/Yerevan', 'Asia/Baku', 'Asia/Dubai', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Tashkent', 'Asia/Almaty', 'Asia/Bishkek',
  'Asia/Omsk', 'Asia/Novosibirsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Yakutsk', 'Asia/Vladivostok', 'Asia/Kamchatka',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'));

do $m$
declare z text;
begin
  select m[1] into z from pg_constraint k, regexp_matches(pg_get_constraintdef(k.oid), '''([A-Za-z]+/[A-Za-z_]+)''', 'g') m
   where k.conname = 'club_profile_time_zone_known' and not exists (select 1 from pg_timezone_names t where t.name = m[1]) limit 1;
  if z is not null then raise exception '0428: база не знает пояс %', z; end if;
end $m$;

create or replace function public.club_tz_of(c uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.time_zone from public.club_profile p where p.club_id = c), 'Asia/Tbilisi')
$$;

-- Пояс клуба вошедшего. app.club_tz (до конца транзакции) ставят задания cron: пользователя у них нет, клуб меняется в цикле.
create or replace function public.club_tz() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(current_setting('app.club_tz', true), ''), public.club_tz_of(public.club_event_current_club()))
$$;

-- П4: сохраненные моменты времени клуба. Расписание и шаблоны не считаются: в них время без даты.
create or replace function public.club_schedule_started(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sessions x join public.groups g on g.id = x.group_id where g.club_id = c)
    or exists (select 1 from public.training_log x where x.club_id = c)
    or exists (select 1 from public.matches x where x.club_id = c)
    or exists (select 1 from public.individual_sessions x where x.club_id = c)
    or exists (select 1 from public.extra_sessions x where x.club_id = c)
    or exists (select 1 from public.trials x where x.club_id = c and x.starts_at is not null)
    or exists (select 1 from public.payments x join public.players p on p.id = x.player_id where p.club_id = c)
$$;

create or replace function public.club_currency() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club(); a boolean := public.is_admin() is true; has boolean;
begin
  has := exists (select 1 from public.club_profile p where p.club_id = c);
  return jsonb_build_object('currency', coalesce((select p.currency from public.club_profile p where p.club_id = c), 'GEL'), 'time_zone', public.club_tz_of(c))
    || case when a then jsonb_build_object('can_change', has and not public.club_money_started(c),
         'can_change_zone', has and not public.club_schedule_started(c)) else '{}'::jsonb end;
end $$;

create or replace function public.club_time_zone_set(p_club uuid, p_zone text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.my_club(); had text;
begin
  if public.is_admin() is not true or c is null or c is distinct from p_club then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.time_zone into had from public.club_profile p where p.club_id = c for update;
  if had is null then raise exception 'no club profile' using errcode = 'P0002'; end if;
  if had = p_zone then return; end if;
  if public.club_schedule_started(c) then raise exception 'time zone locked' using errcode = '55000'; end if;
  begin
    update public.club_profile p set time_zone = p_zone, updated_at = now(), updated_by = public.current_user_id() where p.club_id = c;
  exception when check_violation or not_null_violation then raise exception 'bad time zone' using errcode = '22023';
  end;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'change', 'club_profile', c, jsonb_build_object('time_zone', had), jsonb_build_object('time_zone', p_zone));
end $$;

-- Для запросов по многим строкам: пояс передается готовым и не ищется на каждой строке (иначе около 40 мкс на строку).
create or replace function public.tbilisi_day(tz text, ts timestamptz) returns date
language sql immutable as $$ select (ts at time zone tz)::date $$;

revoke all on function public.club_tz_of(uuid), public.club_tz(), public.club_schedule_started(uuid), public.club_currency(),
  public.club_time_zone_set(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.club_currency(), public.club_time_zone_set(uuid, text) to authenticated;
-- club_tz() вызывают и функции с правами вызывающего (tbilisi_day); отдает только пояс своего клуба
grant execute on function public.club_tz() to authenticated, service_role;

do $m$
declare r record; def text; n int;
begin
  -- П8: клуб известен из строки, а не из пользователя. Нет функции или уже исправлена — пропуск; место не найдено ровно один раз — отказ.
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
    if position(r.new_s in def) > 0 then continue; end if;
    n := (length(def) - length(replace(def, r.old_s, ''))) / length(r.old_s);
    if n <> 1 then raise exception '0428: % изменена, место найдено % раз', r.sig, n; end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
  -- П6: все остальные функции. Подзапрос вычисляется один раз на запрос, а не на строку.
  -- match_rsvp_deadline остается: это ровно 24 часа до начала, от пояса не зависит, и на ней держится вычисляемая колонка matches.rsvp_deadline_at (нужна IMMUTABLE).
  for r in select p.oid, p.provolatile from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace
      where p.prokind = 'f' and s.nspname not like 'pg\_%' and s.nspname <> 'information_schema' and p.proname <> 'match_rsvp_deadline'
        and (p.prosrc like '%time zone ''Asia/Tbilisi''%' or p.prosrc ~ '\mtbilisi_day\((?!\(select public\.club_tz)') loop
    def := replace(pg_get_functiondef(r.oid), $q$time zone 'Asia/Tbilisi'$q$, 'time zone (select public.club_tz())');
    if r.oid <> 'public.tbilisi_day(timestamptz)'::regprocedure then
      def := regexp_replace(def, '\mtbilisi_day\((?!\(select public\.club_tz)', 'tbilisi_day((select public.club_tz()), ', 'g');
    end if;
    if r.provolatile = 'i' then def := regexp_replace(def, E'\n IMMUTABLE', E'\n STABLE'); end if;
    execute def;
  end loop;
end $m$;

reset check_function_bodies;
