-- 0452 (#911): сообщения бота тренерам об изменениях расписания и матчей, напоминание об отметках.
-- Условия: docs/acceptance/coach-notify-911.md. До включения переключателей в «Настройках клуба» ничего не отправляется.
-- Применять после 0425. Откат: db/ops/rollback-0452-coach-notify.sql.

-- Список ключей настроек дополняем в действующем теле: его расширяют и другие миграции, порядок применения не важен.
do $patch$
declare def text := pg_get_functiondef('public.club_setting_history_key(text)'::regprocedure); anchor constant text := '''equipment.notify_parent''';
begin
  if position('coach.notify_changes' in def) > 0 then return; end if;
  if position(anchor in def) = 0 then raise exception '0452: в club_setting_history_key нет ключа equipment.notify_parent, сначала примените 0402 и 0425'; end if;
  execute replace(def, anchor, anchor || ',''coach.notify_changes'',''coach.notify_marks''');
end $patch$;

create or replace function owner_private.coach_notify_on(c uuid, k text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select lower(btrim(s.value)) in ('on', 'true', '1', 'да') from public.club_settings s where s.club_id = c and s.key = k and s.scope = ''), false)
$$;

-- Аккаунты тренеров, которых касается занятие группы (или имя в слоте) в этот день.
create or replace function owner_private.coach_notify_users(c uuid, gids uuid[], days date[], names text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select u.id from public.trainers t
    join public.users u on u.id = t.user_id and u.club_id = c and u.notifications_enabled and u.chosen_role is distinct from 'child'
   where t.club_id = c and t.status = 'active'
     and (exists (select 1 from public.trainer_groups a join public.coach_groups cg on cg.group_id = a.group_id and cg.user_id = u.id, unnest(days) d
                   where a.trainer_id = t.id and a.club_id = c and a.group_id = any (gids) and d between a.valid_from and coalesce(a.valid_to, 'infinity'::date))
       or (nullif(public.trainer_name_norm(t.log_name), '') is not null
           and exists (select 1 from regexp_split_to_table(coalesce(names, ''), '[,;]') x
                        where lower(public.trainer_name_norm(x)) = lower(public.trainer_name_norm(t.log_name)))))
$$;

-- Изменения одной операции: собираются в строки и в конце транзакции уходят одним сообщением на тренера, затем удаляются.
create table if not exists owner_private.coach_notice_events (
  id bigint generated always as identity primary key,
  xid xid8 not null default pg_current_xact_id(),
  club_id uuid not null,
  actor uuid,
  key text not null,
  kind text not null check (kind in ('cancel', 'reset', 'line')),
  title text not null,
  day date not null,
  line text not null,
  gids uuid[] not null,
  days date[] not null,
  names text
);
create index if not exists coach_notice_events_xid on owner_private.coach_notice_events (xid, key, id desc);
alter table owner_private.coach_notice_events enable row level security;

create or replace function owner_private.coach_notify_slot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.schedule_day_changes; ws public.weekly_schedule; g public.groups; k text;
begin
  begin
    if tg_op = 'DELETE' then r := old; else r := new; end if;
    if tg_op = 'UPDATE' and (old.cancelled, old.new_starts, old.new_ends, old.new_location, old.note) is not distinct from (new.cancelled, new.new_starts, new.new_ends, new.new_location, new.note) then
      return null;
    end if;
    select * into g from public.groups x where x.id = r.group_id;
    -- слот или группа удалены целиком: это не изменение на один день
    select * into ws from public.weekly_schedule w where w.id = r.slot_id;
    if g.id is null or ws.id is null or not owner_private.coach_notify_on(g.club_id, 'coach.notify_changes')
       or r.day < (now() at time zone public.club_tz_of(g.club_id))::date then return null; end if;
    k := case when tg_op = 'DELETE' then 'reset' when r.cancelled then 'cancel' else 'change' end;
    insert into owner_private.coach_notice_events (club_id, actor, key, kind, title, day, line, gids, days, names)
    values (g.club_id, public.current_user_id(), 'slot|' || r.slot_id || '|' || r.day, case k when 'change' then 'line' else k end, g.name, r.day,
      public.sdc_text(k, g.name, r.day, ws.starts_at, r.new_starts, r.new_ends, r.new_location, coalesce(ws.location, g.location), r.note, false),
      array[g.id], array[r.day], ws.coaches);
  exception when others then raise warning 'coach_notify_slot: %', sqlerrm; -- уведомление не отменяет изменение
  end;
  return null;
end $$;

create or replace function owner_private.coach_notify_move() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.sessions; g public.groups; sl public.weekly_schedule; tz text; today date; d date; t time; k text := 'move';
begin
  begin
    if tg_op = 'DELETE' then r := old; k := 'cancel'; else r := new; end if;
    if r.class <> 'moved' or r.moved_from is null then return null; end if;
    if tg_op = 'UPDATE' and (old.moved_from, old.starts_at) is not distinct from (new.moved_from, new.starts_at) then return null; end if;
    select * into g from public.groups x where x.id = r.group_id;
    if g.id is null or not owner_private.coach_notify_on(g.club_id, 'coach.notify_changes') then return null; end if;
    tz := public.club_tz_of(g.club_id);
    today := (now() at time zone tz)::date; d := (r.starts_at at time zone tz)::date; t := (r.starts_at at time zone tz)::time;
    sl := public.smv_slot(g.id, r.moved_from);
    if sl.id is null or d < today then return null; end if;
    insert into owner_private.coach_notice_events (club_id, actor, key, kind, title, day, line, gids, days, names)
    values (g.club_id, public.current_user_id(), 'move|' || r.id, 'line', g.name, least(d, r.moved_from),
      public.smv_text(k, g.name, r.moved_from, sl.starts_at, d, t, null, null, case when k = 'cancel' then public.smv_restored(g.id, r.moved_from, sl.id) end),
      array[g.id], array[d, r.moved_from], sl.coaches);
  exception when others then raise warning 'coach_notify_move: %', sqlerrm;
  end;
  return null;
end $$;

create or replace function owner_private.coach_notify_match() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tz text; what text; at timestamp; was timestamp; gids uuid[]; who text; place text;
begin
  begin
    if new.technical or new.starts_at is null or new.starts_at <= now() or new.goals_for is not null or new.goals_against is not null then return null; end if;
    if new.lifecycle_status = 'published' and (tg_op = 'INSERT' or old.lifecycle_status <> 'published') then what := 'new';
    elsif tg_op = 'UPDATE' and old.lifecycle_status = 'published' and new.lifecycle_status = 'cancelled' then what := 'cancel';
    elsif tg_op = 'UPDATE' and new.lifecycle_status = 'published' and old.starts_at is distinct from new.starts_at then what := 'time';
    elsif tg_op = 'UPDATE' and new.lifecycle_status = 'published' and (old.venue, old.address) is distinct from (new.venue, new.address) then what := 'place';
    else return null; end if;
    if not owner_private.coach_notify_on(new.club_id, 'coach.notify_changes') then return null; end if;
    select array_agg(g.id) into gids from public.groups g where g.club_id = new.club_id and new.team in (g.name, regexp_replace(g.name, '-[A-Z]$', ''));
    if gids is null then return null; end if;
    tz := public.club_tz_of(new.club_id); at := new.starts_at at time zone tz;
    if tg_op = 'UPDATE' then was := old.starts_at at time zone tz; end if;
    who := new.team || coalesce(' — ' || nullif(btrim(new.opponent), ''), '');
    place := concat_ws(', ', nullif(btrim(new.venue), ''), nullif(btrim(new.address), ''));
    insert into owner_private.coach_notice_events (club_id, actor, key, kind, title, day, line, gids, days)
    values (new.club_id, public.current_user_id(), 'match|' || new.id, 'line', new.team, at::date,
      case what when 'new' then 'Новый матч: ' when 'cancel' then 'Матч отменен: ' when 'time' then 'Время матча изменено: ' else 'Место матча изменено: ' end
      || who || ', ' || public.sdc_when(at::date) || ' в ' || to_char(at, 'HH24:MI')
      || case when what = 'time' then ' вместо ' || public.sdc_when(was::date) || ' в ' || to_char(was, 'HH24:MI') else '' end
      || case when what <> 'cancel' and place <> '' then '. Место: ' || place else '' end,
      gids, case when was is null then array[at::date] else array[at::date, was::date] end);
  exception when others then raise warning 'coach_notify_match: %', sqlerrm;
  end;
  return null;
end $$;

create or replace function owner_private.coach_notify_flush() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  -- первая сработавшая строка отправляет все изменения операции, остальные уже ничего не находят
  if not exists (select 1 from owner_private.coach_notice_events e where e.xid = pg_current_xact_id()) then return null; end if;
  begin
    for r in
      with ev as materialized (
        select distinct on (e.key) e.* from owner_private.coach_notice_events e where e.xid = pg_current_xact_id() order by e.key, e.id desc
      ), hit as (
        select e.*, u.uid from ev e cross join lateral owner_private.coach_notify_users(e.club_id, e.gids, e.days, e.names) u(uid)
         where u.uid is distinct from e.actor
           -- перенос сам снимает изменение исходного дня: сообщаем только о переносе
           and not (e.key like 'slot|%' and exists (select 1 from ev m where m.key like 'move|%' and m.gids = e.gids and e.day = any (m.days)))
      ), lines as (
        select h.uid, min(h.day) as day,
               case when h.kind <> 'line' and count(distinct h.day) > 1
                    then h.title || case h.kind when 'cancel' then ': тренировки отменены: ' else ': тренировки снова по расписанию: ' end
                         || (select string_agg(public.sdc_when(x), ', ' order by x) from unnest(array_agg(distinct h.day)) x)
                    else min(h.line) end as line
          from hit h group by h.uid, h.club_id, h.kind, h.title, case when h.kind = 'line' then h.key end
      ), numbered as (
        select l.*, sum(length(l.line) + 1) over (partition by l.uid order by l.day, l.line) as len from lines l
      )
      select n.uid, string_agg(n.line, E'\n' order by n.day, n.line) filter (where n.len <= 3000) as body, count(*) filter (where n.len > 3000) as rest, count(*) as total
        from numbered n group by n.uid
    loop
      perform public.enqueue_notification(r.uid, 'coach_changes', case when r.total > 1 then E'Изменения у ваших групп:\n' else '' end || coalesce(r.body, '')
        || case when r.rest > 0 then E'\nИ еще изменений: ' || r.rest else '' end || E'\nВсе занятия: «Отметки → Неделя» в приложении.');
    end loop;
  exception when others then raise warning 'coach_notify_flush: %', sqlerrm;
  end;
  delete from owner_private.coach_notice_events e where e.xid = pg_current_xact_id();
  return null;
end $$;

drop trigger if exists coach_notify_flush on owner_private.coach_notice_events;
create constraint trigger coach_notify_flush after insert on owner_private.coach_notice_events
  deferrable initially deferred for each row execute function owner_private.coach_notify_flush();
drop trigger if exists coach_notify_slot on public.schedule_day_changes;
create trigger coach_notify_slot after insert or update or delete on public.schedule_day_changes
  for each row execute function owner_private.coach_notify_slot();
drop trigger if exists coach_notify_move on public.sessions;
create trigger coach_notify_move after insert or delete or update of moved_from, starts_at on public.sessions
  for each row execute function owner_private.coach_notify_move();
drop trigger if exists coach_notify_match on public.matches;
create trigger coach_notify_match after insert or update of lifecycle_status, starts_at, venue, address on public.matches
  for each row execute function owner_private.coach_notify_match();

-- Напоминание об отметках: планировщик вызывает каждый час, сообщение уходит в 21:00 по времени клуба.
create or replace function owner_private.coach_marks_remind(at timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare c record; r record; tz text; today date; clock time; n int := 0;
begin
  for c in select x.id from public.clubs x where owner_private.coach_notify_on(x.id, 'coach.notify_marks') order by x.id loop
    tz := public.club_tz_of(c.id); today := (at at time zone tz)::date; clock := (at at time zone tz)::time;
    if extract(hour from clock) <> 21 then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended('coach_marks|' || c.id, 0));
    for r in
      with due as (
        select distinct on (g.id) g.id as gid, g.name, coalesce(ch.new_starts, w.starts_at) as t, w.coaches
          from public.weekly_schedule w join public.groups g on g.id = w.group_id and g.club_id = c.id
          left join public.schedule_day_changes ch on ch.slot_id = w.id and ch.group_id = g.id and ch.day = today
         where w.kind = 'Групповая' and w.weekday = extract(isodow from today) and g.name !~ '^(Индивидуальные|Вратар|Дополнительные)'
           and not coalesce(ch.cancelled, false) and coalesce(ch.new_starts, w.starts_at) <= clock
           and not exists (select 1 from public.sessions m where m.group_id = g.id and m.moved_from = today)
           and not exists (select 1 from public.sessions s join public.attendance a on a.session_id = s.id where s.group_id = g.id and s.source_key = 'ATT|' || today)
         order by g.id, coalesce(ch.new_starts, w.starts_at)
      ), special as (
        select g.id as gid, g.name, (s.starts_at at time zone tz)::time as t, (public.smv_slot(g.id, s.moved_from)).coaches as coaches
          from public.sessions s join public.groups g on g.id = s.group_id and g.club_id = c.id
         where s.class = 'moved' and s.kind = 'training' and (s.starts_at at time zone tz)::date = today and s.starts_at <= at
           and not exists (select 1 from public.attendance a where a.session_id = s.id)
      ), open_ as (
        select * from due union all select * from special
      )
      select u.uid, string_agg(to_char(o.t, 'HH24:MI') || ' ' || o.name, E'\n' order by o.t, o.name) as body
        from open_ o cross join lateral owner_private.coach_notify_users(c.id, array[o.gid], array[today], o.coaches) u(uid)
       where exists (select 1 from public.players p where p.group_id = o.gid and p.status = 'active')
         and not exists (select 1 from public.notifications x where x.user_id = u.uid and x.kind = 'coach_marks' and (x.created_at at time zone tz)::date = today)
       group by u.uid
    loop
      perform public.enqueue_notification(r.uid, 'coach_marks', E'Сегодня не отмечены тренировки:\n' || r.body || E'\nОткройте «Отметки» в приложении.');
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

revoke all on owner_private.coach_notice_events from public, anon, authenticated, service_role;
revoke all on function owner_private.coach_notify_on(uuid, text), owner_private.coach_notify_users(uuid, uuid[], date[], text), owner_private.coach_notify_slot(),
  owner_private.coach_notify_move(), owner_private.coach_notify_match(), owner_private.coach_notify_flush(), owner_private.coach_marks_remind(timestamptz)
  from public, anon, authenticated, service_role;

-- Расписание вызова создается само, если включен pg_cron (он уже нужен для tg-notify). Повторное применение обновляет ту же запись.
do $cron$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    execute $q$ select cron.schedule('coach-marks-remind', '0 * * * *', 'select owner_private.coach_marks_remind()') $q$;
  end if;
end $cron$;
