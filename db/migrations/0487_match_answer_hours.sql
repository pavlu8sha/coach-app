-- 0487 (#1108): срок ответа на матч и время напоминаний настраивает администратор клуба.
-- Решение владельца: новый срок ответа действует только для матчей, опубликованных после смены. Поэтому срок записывается в матч при публикации.
-- docs/acceptance/match-answer-hours-0487.md. Повтор безопасен.
begin;
set local lock_timeout = '5s';

-- Пусто у матчей, опубликованных до 0487: у них прежние 24 часа
alter table public.matches add column if not exists rsvp_hours smallint;
alter table public.matches drop constraint if exists matches_rsvp_hours_range;
alter table public.matches add constraint matches_rsvp_hours_range check (rsvp_hours between 0 and 168);

-- Ключи доступны записи настроек (0321) и журналу
do $m$
declare def text := pg_get_functiondef('public.club_setting_history_key(text)'::regprocedure); anchor text := $q$'matches.durationMin'$q$;
begin
  if position('matches.rsvpHours' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception '0487: неизвестное тело club_setting_history_key, ничего не изменено' using errcode = '55000';
    end if;
    execute replace(def, anchor, anchor || $q$,'matches.rsvpHours','matches.remindFirstHours','matches.remindLastHours','matches.remindPauseHours'$q$);
  end if;
end $m$;

alter table public.club_settings drop constraint if exists club_settings_match_hours;
alter table public.club_settings add constraint club_settings_match_hours check (
  case
    when btrim(coalesce(value, '')) = '' then true
    when key = 'matches.rsvpHours' then case when btrim(value) ~ '^[0-9]{1,3}$' then btrim(value)::int <= 168 else false end
    when key in ('matches.remindFirstHours', 'matches.remindLastHours') then case when btrim(value) ~ '^[0-9]{1,3}$' then btrim(value)::int between 1 and 168 else false end
    when key = 'matches.remindPauseHours' then case when btrim(value) ~ '^[0-9]{1,3}$' then btrim(value)::int <= 48 else false end
    else true
  end);

-- Единственное место со значениями по умолчанию: они равны прежним постоянным (0134, 0140)
create or replace function public.match_hours_setting(c uuid, p_key text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(btrim(s.value), '')::int from public.club_settings s where s.club_id = c and s.key = p_key and s.scope = ''),
    case p_key when 'matches.rsvpHours' then 24 when 'matches.remindFirstHours' then 48 when 'matches.remindLastHours' then 24 when 'matches.remindPauseHours' then 3 end) $$;
revoke all on function public.match_hours_setting(uuid, text) from public, anon, authenticated, service_role;

-- Срок матча ставит только сервер в момент публикации, дальше он неизменяем для всех, в том числе для администратора с прямой записью в matches
create or replace function public.match_rsvp_hours_snap() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.rsvp_hours := null;
  elsif old.lifecycle_status = 'draft' and new.lifecycle_status = 'published' then new.rsvp_hours := public.match_hours_setting(new.club_id, 'matches.rsvpHours');
  else new.rsvp_hours := old.rsvp_hours; end if;
  return new;
end $$;
revoke all on function public.match_rsvp_hours_snap() from public, anon, authenticated, service_role;
drop trigger if exists match_rsvp_hours_snap on public.matches;
create trigger match_rsvp_hours_snap before insert or update on public.matches for each row execute function public.match_rsvp_hours_snap();
comment on column public.matches.rsvp_hours is 'За сколько часов до начала закрываются ответы. Снимок настройки клуба при публикации, неизменяем; пусто = 24 (опубликован до 0487).';
comment on column public.matches.rsvp_deadline_at is 'Устарело (0134): всегда 24 часа до начала, функциями и приложением не используется. Действующий срок: rsvp_hours и match_invitations.answer_until.';

-- До какого времени принимается ответ: за h часов до начала, а если они уже наступили, до самого начала (как в 0134)
create or replace function public.match_rsvp_answer_until(s timestamptz, h int) returns timestamptz
language sql volatile set search_path = '' as $$
  select case when clock_timestamp() > s - make_interval(hours => coalesce(h, 24)) then s else s - make_interval(hours => coalesce(h, 24)) end $$;
revoke all on function public.match_rsvp_answer_until(timestamptz, int) from public, anon, authenticated, service_role;

do $m$
declare r record; def text;
begin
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
    if to_regprocedure(r.sig) is null then raise exception '0487: function % is not installed', r.sig using errcode = '55000'; end if;
    def := pg_get_functiondef(to_regprocedure(r.sig));
    continue when position(r.new_s in def) > 0;
    if length(def) - length(replace(def, r.old_s, '')) <> length(r.old_s) then
      raise exception '0487: unexpected body of % near "%"', r.sig, r.old_s using errcode = '55000';
    end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
end $m$;
commit;
