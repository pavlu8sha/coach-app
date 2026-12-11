-- 0280: изменение времени или отмена тренировки группы на один день (Павел 11.12.2026: у U11 и U9 время менялось только в этот день).
-- Условия: docs/SCHEDULE_DAY_CHANGE_ACCEPTANCE.md. Тесты: db/tests/rls_schedule_day_change_test.sql.
--  * schedule_day_changes: исключение для слота weekly_schedule на дату (новое время, место или отмена). Запись только функциями (прямые права закрыты).
--  * schedule_day_change_log: журнал каждого изменения и сброса.
--  * schedule_day_change_preview / _set / _clear / schedule_day_changes_list: администратор и тренер клуба (roster_access_ok).
--  * parent_calendar и open_session читают исключения (одно определение времени на сервере и на экране).
--  * Оповещение родителям: очередь notifications, вид schedule_change, только при club_settings schedule.notify = on (по умолчанию выключено).
-- Применять в SQL Editor целиком (одна транзакция), сначала db/ops/preflight.sql. Откат: db/ops/rollback-0280-schedule-day-change.sql.

create table if not exists schedule_day_changes (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups(id) on delete cascade,
  day date not null,
  slot_id uuid not null references weekly_schedule(id) on delete cascade,
  new_starts time,
  new_ends time,
  new_location text,
  cancelled boolean not null default false,
  note text,
  notified_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id, day, slot_id),
  check (cancelled or new_starts is not null),
  check (new_ends is null or new_starts is null or new_ends > new_starts)
);
create index if not exists schedule_day_changes_day on schedule_day_changes (day);

create table if not exists schedule_day_change_log (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  day date not null,
  slot_id uuid,
  action text not null check (action in ('set', 'clear')),
  old_value jsonb,
  new_value jsonb,
  notified int not null default 0,
  actor uuid,
  at timestamptz not null default now()
);
create index if not exists schedule_day_change_log_group_day on schedule_day_change_log (group_id, day);

alter table schedule_day_changes enable row level security;
alter table schedule_day_change_log enable row level security;
revoke all on schedule_day_changes, schedule_day_change_log from public, anon, authenticated;
grant select, insert, update, delete on schedule_day_changes, schedule_day_change_log to service_role;

-- Рассылка включена клубной настройкой (по умолчанию нет)
create or replace function sdc_notify_enabled(c uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select lower(trim(value)) in ('on', 'true', '1', 'да') from club_settings where club_id = c and key = 'schedule.notify' limit 1), false)
$$;

-- Семьи, которым уйдёт сообщение: опекуны активных игроков группы на дату (состав по истории групп и дате добавления), доступ родителя в силе, уведомления включены
create or replace function sdc_recipients(g uuid, d date) returns table (user_id uuid, names text, pids uuid[])
language sql stable security definer set search_path = public, pg_temp as $$
  select gd.user_id, string_agg(pl.full_name, ', ' order by pl.full_name), array_agg(pl.id order by pl.full_name)
    from players pl
    join player_guardians gd on gd.player_id = pl.id
    join users u on u.id = gd.user_id and u.notifications_enabled
   where pl.status = 'active'
     and points_group_at(pl.id, d) = g
     and (player_added_day(pl.id) is null or d >= player_added_day(pl.id))
     and parent_access_ok(gd.user_id, pl.id)
   group by gd.user_id
$$;

create or replace function sdc_when(d date) returns text
language sql immutable set search_path = public, pg_temp as $$
  select (array['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'])[extract(isodow from d)::int] || ' ' || to_char(d, 'DD.MM')
$$;

-- Текст без списка детей. kind: change | cancel | reset; again — «Еще раз изменено: » в начале
create or replace function sdc_text(kind text, grp text, d date, orig time, nstart time, nend time, loc text, slot_loc text, note text, again boolean) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare t text;
begin
  if kind = 'cancel' then
    t := grp || ': тренировка в ' || sdc_when(d) || ' в ' || to_char(orig, 'HH24:MI') || ' отменена';
  elsif kind = 'reset' then
    t := grp || ': тренировка в ' || sdc_when(d) || ' снова в ' || to_char(orig, 'HH24:MI') || ', как обычно';
  elsif nstart is not null and nstart <> orig then
    t := grp || ': время тренировки в ' || sdc_when(d) || ' изменено: ' || to_char(nstart, 'HH24:MI') || ' вместо ' || to_char(orig, 'HH24:MI');
    if nend is not null then t := t || ' (до ' || to_char(nend, 'HH24:MI') || ')'; end if;
    if nullif(trim(loc), '') is not null and loc is distinct from slot_loc then t := t || '. Место: ' || trim(loc); end if;
  elsif nullif(trim(loc), '') is not null and loc is distinct from slot_loc then
    -- время прежнее, меняется только место: не пишем «17:00 вместо 17:00»
    t := grp || ': место тренировки в ' || sdc_when(d) || ' в ' || to_char(orig, 'HH24:MI') || ' изменено: ' || trim(loc);
    if nend is not null then t := t || ' (до ' || to_char(nend, 'HH24:MI') || ')'; end if;
  else
    t := grp || ': тренировка в ' || sdc_when(d) || ' в ' || to_char(orig, 'HH24:MI') || ', детали изменены';
    if nend is not null then t := t || ' (до ' || to_char(nend, 'HH24:MI') || ')'; end if;
  end if;
  if kind <> 'reset' and nullif(trim(note), '') is not null then t := t || '. ' || trim(note); end if;
  if again and kind <> 'reset' then t := 'Еще раз изменено: ' || t; end if;
  return t;
end $$;

-- Общая проверка доступа: администратор или тренер клуба группы
create or replace function sdc_check_access(g uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if g is null or not roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;

create or replace function sdc_check_slot(g uuid, d date, slot uuid) returns weekly_schedule
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare ws weekly_schedule;
begin
  if d is null or d < tbilisi_day(now()) then raise exception 'date in the past' using errcode = '22023'; end if;
  select * into ws from weekly_schedule where id = slot and group_id = g;
  if ws.id is null then raise exception 'slot not found in group' using errcode = '22023'; end if;
  if ws.kind <> 'Групповая' then raise exception 'only group trainings can be changed' using errcode = '22023'; end if;
  if ws.weekday <> extract(isodow from d)::int then raise exception 'weekday does not match slot' using errcode = '22023'; end if;
  -- сессия дня одна на группу (ключ ATT|дата), open_session берёт самый ранний групповой слот: меняется только он
  if exists (select 1 from weekly_schedule o where o.group_id = g and o.kind = 'Групповая' and o.weekday = ws.weekday and o.id <> ws.id
             and (o.starts_at < ws.starts_at or (o.starts_at = ws.starts_at and o.id < ws.id))) then
    raise exception 'only the first group training of the day can be changed' using errcode = '22023';
  end if;
  return ws;
end $$;

-- Предпросмотр: сколько семей получит сообщение и его текст; ничего не сохраняет
create or replace function schedule_day_change_preview(g uuid, d date, slot uuid, starts time, ends time, loc text, cancel boolean, note text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare ws weekly_schedule; grp groups; fam int; kids int;
begin
  perform sdc_check_access(g);
  ws := sdc_check_slot(g, d, slot);
  if not coalesce(cancel, false) and starts is null then raise exception 'new time or cancel required' using errcode = '22023'; end if;
  if ends is not null and starts is not null and ends <= starts then raise exception 'end before start' using errcode = '22023'; end if;
  select * into grp from groups where id = g;
  select count(*)::int, coalesce(sum(cardinality(r.pids)), 0)::int into fam, kids from sdc_recipients(g, d) r;
  return jsonb_build_object('families', fam, 'children', kids, 'notify_enabled', sdc_notify_enabled(grp.club_id),
    'text', sdc_text(case when coalesce(cancel, false) then 'cancel' else 'change' end, grp.name, d, ws.starts_at, starts, ends, loc, coalesce(ws.location, grp.location), note, false));
end $$;

create or replace function schedule_day_change_set(g uuid, d date, slot uuid, starts time, ends time, loc text, cancel boolean, note text, notify boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare ws weekly_schedule; grp groups; old schedule_day_changes; cur schedule_day_changes; cancelled_ boolean := coalesce(cancel, false);
        sess sessions; txt text; r record; q int := 0; en boolean; again boolean;
begin
  perform sdc_check_access(g);
  ws := sdc_check_slot(g, d, slot);
  -- сериализация по ключу (группа, день, слот): пока строки исключения нет, FOR UPDATE ничего не блокирует
  perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || d || '|' || slot, 0));
  if not cancelled_ and starts is null then raise exception 'new time or cancel required' using errcode = '22023'; end if;
  if ends is not null and starts is not null and ends <= starts then raise exception 'end before start' using errcode = '22023'; end if;
  if cancelled_ then starts := null; ends := null; loc := null; end if;
  loc := nullif(trim(loc), ''); note := nullif(trim(note), '');
  select * into grp from groups where id = g;
  select * into sess from sessions where group_id = g and source_key = 'ATT|' || d;
  if cancelled_ and sess.id is not null and exists (select 1 from attendance where session_id = sess.id) then
    raise exception 'already_marked';
  end if;
  select * into old from schedule_day_changes where group_id = g and day = d and slot_id = slot for update;
  if old.id is not null and old.cancelled = cancelled_ and old.new_starts is not distinct from starts and old.new_ends is not distinct from ends
     and old.new_location is not distinct from loc and old.note is not distinct from note then
    return jsonb_build_object('id', old.id, 'changed', false, 'queued', 0, 'families', 0, 'notify_enabled', sdc_notify_enabled(grp.club_id));
  end if;
  again := old.id is not null and old.notified_at is not null;
  insert into schedule_day_changes (group_id, day, slot_id, new_starts, new_ends, new_location, cancelled, note, created_by)
    values (g, d, slot, starts, ends, loc, cancelled_, note, current_user_id())
    on conflict (group_id, day, slot_id) do update
      set new_starts = excluded.new_starts, new_ends = excluded.new_ends, new_location = excluded.new_location, cancelled = excluded.cancelled,
          note = excluded.note, created_by = excluded.created_by, updated_at = now()
    returning * into cur;
  -- уже открытая тренировка дня следует за изменением (время без смены даты)
  -- при отмене сессия возвращается на время слота: по нему календарь родителя узнаёт её и заменяет строкой отмены
  if sess.id is not null then
    update sessions set starts_at = (d + case when cancelled_ then ws.starts_at else coalesce(starts, ws.starts_at) end) at time zone 'Asia/Tbilisi' where id = sess.id;
  end if;
  en := sdc_notify_enabled(grp.club_id);
  if coalesce(notify, false) and en then
    txt := sdc_text(case when cancelled_ then 'cancel' else 'change' end, grp.name, d, ws.starts_at, starts, ends, loc, coalesce(ws.location, grp.location), note, again);
    for r in select * from sdc_recipients(g, d) loop
      perform enqueue_notification(r.user_id, 'schedule_change', txt || E'.\nДети: ' || r.names, r.pids);
      q := q + 1;
    end loop;
    if q > 0 then update schedule_day_changes set notified_at = now() where id = cur.id; end if;
  end if;
  insert into schedule_day_change_log (group_id, day, slot_id, action, old_value, new_value, notified, actor)
    values (g, d, slot, 'set', case when old.id is null then null else to_jsonb(old) - 'id' end, to_jsonb(cur) - 'id', q, current_user_id());
  return jsonb_build_object('id', cur.id, 'changed', true, 'queued', q, 'families', (select count(*) from sdc_recipients(g, d)), 'notify_enabled', en);
end $$;

create or replace function schedule_day_change_clear(g uuid, d date, slot uuid, notify boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare ws weekly_schedule; grp groups; old schedule_day_changes; sess sessions; txt text; r record; q int := 0; en boolean;
begin
  perform sdc_check_access(g);
  ws := sdc_check_slot(g, d, slot);
  -- сериализация по ключу (группа, день, слот): пока строки исключения нет, FOR UPDATE ничего не блокирует
  perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || d || '|' || slot, 0));
  select * into grp from groups where id = g;
  select * into old from schedule_day_changes where group_id = g and day = d and slot_id = slot for update;
  if old.id is null then return jsonb_build_object('changed', false, 'queued', 0); end if;
  delete from schedule_day_changes where id = old.id;
  select * into sess from sessions where group_id = g and source_key = 'ATT|' || d;
  if sess.id is not null then
    update sessions set starts_at = (d + ws.starts_at) at time zone 'Asia/Tbilisi' where id = sess.id;
  end if;
  en := sdc_notify_enabled(grp.club_id);
  if coalesce(notify, false) and en and old.notified_at is not null then
    txt := sdc_text('reset', grp.name, d, ws.starts_at, null, null, null, null, null, false);
    for r in select * from sdc_recipients(g, d) loop
      perform enqueue_notification(r.user_id, 'schedule_change', txt || E'.\nДети: ' || r.names, r.pids);
      q := q + 1;
    end loop;
  end if;
  insert into schedule_day_change_log (group_id, day, slot_id, action, old_value, new_value, notified, actor)
    values (g, d, slot, 'clear', to_jsonb(old) - 'id', null, q, current_user_id());
  return jsonb_build_object('changed', true, 'queued', q, 'notify_enabled', en);
end $$;

-- Для экранов: исключения группы за период (таблица напрямую закрыта)
create or replace function schedule_day_changes_list(g uuid, d_from date, d_to date)
returns table (id uuid, group_id uuid, day date, slot_id uuid, orig_starts time, new_starts time, new_ends time, new_location text, cancelled boolean, note text, notified_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform sdc_check_access(g);
  if d_from is null or d_to is null or d_from > d_to or d_to - d_from > 400 then raise exception 'invalid date range' using errcode = '22023'; end if;
  return query
  select c.id, c.group_id, c.day, c.slot_id, ws.starts_at, c.new_starts, c.new_ends, c.new_location, c.cancelled, c.note, c.notified_at
    from schedule_day_changes c join weekly_schedule ws on ws.id = c.slot_id
   where c.group_id = g and c.day between d_from and d_to
   order by c.day, ws.starts_at;
end $$;

revoke execute on function sdc_notify_enabled(uuid), sdc_recipients(uuid, date), sdc_when(date), sdc_text(text, text, date, time, time, time, text, text, text, boolean),
  sdc_check_access(uuid), sdc_check_slot(uuid, date, uuid) from public, anon, authenticated;
revoke execute on function schedule_day_change_preview(uuid, date, uuid, time, time, text, boolean, text),
  schedule_day_change_set(uuid, date, uuid, time, time, text, boolean, text, boolean),
  schedule_day_change_clear(uuid, date, uuid, boolean),
  schedule_day_changes_list(uuid, date, date) from public, anon;
grant execute on function schedule_day_change_preview(uuid, date, uuid, time, time, text, boolean, text),
  schedule_day_change_set(uuid, date, uuid, time, time, text, boolean, text, boolean),
  schedule_day_change_clear(uuid, date, uuid, boolean),
  schedule_day_changes_list(uuid, date, date) to authenticated;

-- open_session: время и отмена дня берутся из исключения (остальное как в 0042)
create or replace function open_session(g uuid, d date) returns uuid
language plpgsql security definer set search_path = public as $$
declare slot time; sl_id uuid; sid uuid; ov schedule_day_changes;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d > tbilisi_day(now()) then raise exception 'date in the future'; end if;
  select id, starts_at into sl_id, slot from weekly_schedule
   where group_id = g and weekday = extract(isodow from d)::int and kind = 'Групповая'
   order by starts_at, id limit 1;
  if slot is null then raise exception 'no training scheduled'; end if;
  -- тот же ключ и порядок, что в schedule_day_change_set/clear: открытие сессии и изменение дня идут друг за другом
  perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || d || '|' || sl_id, 0));
  select * into ov from schedule_day_changes where group_id = g and day = d and slot_id = sl_id;
  if ov.id is not null and ov.cancelled then raise exception 'training_cancelled'; end if;
  if ov.id is not null and ov.new_starts is not null then slot := ov.new_starts; end if;
  insert into sessions (group_id, starts_at, kind, source_key)
    values (g, (d + slot) at time zone 'Asia/Tbilisi', 'training', 'ATT|' || d)
    on conflict (group_id, source_key) do nothing;
  select id into sid from sessions where group_id = g and source_key = 'ATT|' || d;
  return sid;
end $$;

-- parent_calendar: исключения дня (новое время, место, отмена). Остальное тело без изменений (последнее определение 0200).
CREATE OR REPLACE FUNCTION public.parent_calendar(p_player uuid, p_from date, p_to date)
 RETURNS TABLE(event_id text, event_date date, event_time time without time zone, event_type text, title text, location text, event_status text, attendance_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $pcfn$
declare
  me uuid := current_user_id();
  player_group uuid;
  player_group_name text;
  player_club uuid;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_player is null or p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  if p_to - p_from > 180 then raise exception 'date range too large' using errcode = '22023'; end if;
  if not exists (
    select 1 from player_guardians pg
    where pg.player_id = p_player and pg.user_id = me and parent_access_ok(pg.user_id, pg.player_id)
  ) then raise exception 'forbidden' using errcode = '42501'; end if;

  select pl.group_id, gr.name, pl.club_id into player_group, player_group_name, player_club
  from players pl left join groups gr on gr.id = pl.group_id where pl.id = p_player;

  return query
  select e.event_id, e.event_date, e.event_time, e.event_type, e.title, e.location, e.event_status, e.attendance_status
  from (
    select
      ('match:' || m.id::text)::text as event_id, m.played_on as event_date, null::time as event_time, 'match'::text as event_type,
      coalesce(nullif(trim(m.opponent), ''), 'Матч')::text as title, null::text as location,
      case when m.goals_for is not null and m.goals_against is not null then 'completed'
           when m.played_on < (now() at time zone 'Asia/Tbilisi')::date then 'past'
           else 'upcoming' end::text as event_status,
      case when mp.played then 'played' when mp.match_id is not null then 'not_played' else null end::text as attendance_status
    from matches m
    left join match_players mp on mp.match_id = m.id and mp.player_id = p_player
    where m.played_on between p_from and p_to
      and m.lifecycle_status in ('legacy', 'published')
      and (
        (player_group is not null and (
          m.team = player_group_name
          or (right(player_group_name, 2) in ('-A', '-B', '-C') and left(player_group_name, length(player_group_name) - 2) = m.team)
        ))
        or mp.player_id is not null
      )

    union all

    select * from (
    select distinct on (tl.held_on, tl.starts_at, tl.kind)
      ('training-log:' || tl.id::text)::text, tl.held_on, tl.starts_at, 'training'::text,
      case tl.kind when 'Вратарская' then 'Вратарская тренировка'
        when 'Индивидуальная' then 'Индивидуальная тренировка' else 'Тренировка' end::text,
      tl.location::text, 'past'::text, null::text
    from training_log tl
    where tl.club_id = player_club
      and tl.group_label = (select gh.name from groups gh where gh.id = points_group_at(p_player, tl.held_on))
      and tl.held and tl.held_on between p_from and p_to
      and not exists (
        select 1 from sessions s
        where s.group_id = points_group_at(p_player, tl.held_on)
          and (s.starts_at at time zone 'Asia/Tbilisi')::date = tl.held_on
      )
    order by tl.held_on, tl.starts_at, tl.kind, tl.id
    ) tlr

    union all

    select
      ('session:' || s.id::text)::text, (s.starts_at at time zone 'Asia/Tbilisi')::date,
      (s.starts_at at time zone 'Asia/Tbilisi')::time, 'training'::text,
      (case when s.kind = 'training' then 'Групповая тренировка' else 'Тренировка' end
        -- те же признаки изменения, что в ветке расписания: по ним экран ставит статус
        || case when c3.new_starts is not null and c3.new_starts <> w3.starts_at then ', время изменено (обычно ' || to_char(w3.starts_at, 'HH24:MI') || ')'
                when nullif(trim(c3.new_location), '') is not null and c3.new_location is distinct from coalesce(w3.location, gr.location) then ', место изменено'
                else '' end)::text,
      coalesce(c3.new_location, w3.location, gr.location)::text,
      case when (s.starts_at at time zone 'Asia/Tbilisi')::date < (now() at time zone 'Asia/Tbilisi')::date
        then 'past' else 'upcoming' end::text,
      a.status::text
    from sessions s
    join groups gr on gr.id = s.group_id
    -- новое место из исключения дня (сессия дня одна на группу и относится к первому групповому слоту)
    left join schedule_day_changes c3 on c3.group_id = s.group_id and c3.day = tbilisi_day(s.starts_at) and not c3.cancelled
    -- место слота расписания (первый групповой слот этого дня недели) как запасное перед местом группы, как в ветке расписания
    left join lateral (
      select w.location, w.starts_at from weekly_schedule w
      where w.group_id = s.group_id and w.kind = 'Групповая' and w.weekday = extract(isodow from (s.starts_at at time zone 'Asia/Tbilisi'))::int
      order by w.starts_at, w.id limit 1
    ) w3 on true
    left join attendance a on a.session_id = s.id and a.player_id = p_player
    where (s.group_id = points_group_at(p_player, tbilisi_day(s.starts_at)) or a.player_id is not null)
      and (s.starts_at at time zone 'Asia/Tbilisi')::date between p_from and p_to
      -- день отменён: уже открытая сессия (без отметок) не показывается как обычная тренировка, вместо неё строка отмены из расписания
      and not exists (
        select 1 from schedule_day_changes c2 join weekly_schedule w2 on w2.id = c2.slot_id
        where c2.cancelled and c2.group_id = s.group_id and c2.day = tbilisi_day(s.starts_at)
          and (s.starts_at at time zone 'Asia/Tbilisi')::time = w2.starts_at
      )

    union all

    -- Индивидуальные/вратарские занятия включаем только при активной записи именно этого ребёнка.
    select
      ('individual:' || ind.id::text)::text,
      ind.starts_at::date,
      ind.starts_at::time,
      'training'::text,
      (case when ind.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end
        || case when nullif(trim(ind.topic), '') is not null then ': ' || trim(ind.topic) else '' end)::text,
      null::text,
      case when ind.starts_at::date < (now() at time zone 'Asia/Tbilisi')::date then 'past' else 'upcoming' end::text,
      case when ib.attended then 'present' when ib.attended is false then 'absent' else null end::text
    from individual_sessions ind
    join individual_bookings ib on ib.session_id = ind.id and ib.player_id = p_player
    where ind.club_id = player_club
      and ind.starts_at::date between p_from and p_to

    union all

    -- Дополнительные занятия тоже доступны только если ребёнок записан на них.
    select
      ('extra:' || ex.id::text)::text,
      ex.starts_on,
      null::time,
      'training'::text,
      'Дополнительная тренировка'::text,
      ex.place::text,
      case when ex.starts_on < (now() at time zone 'Asia/Tbilisi')::date then 'past' else 'upcoming' end::text,
      case when eb.attended then 'present' when eb.attended is false then 'absent' else null end::text
    from extra_sessions ex
    join extra_bookings eb on eb.session_id = ex.id and eb.player_id = p_player
    where ex.club_id = player_club
      and ex.cancelled_at is null
      and ex.starts_on between p_from and p_to

    union all

    -- Разовое посещение тренировки другой группы (0178): только сам гость; родители группы-хозяина его не видят
    select
      ('guest:' || gs.id::text)::text,
      tbilisi_day(gs.starts_at),
      (gs.starts_at at time zone 'Asia/Tbilisi')::time,
      'training'::text,
      ('Доп. посещение: ' || gg.name)::text,
      gg.location::text,
      case when tbilisi_day(gs.starts_at) < (now() at time zone 'Asia/Tbilisi')::date then 'past' else 'upcoming' end::text,
      'present'::text
    from session_guests sg
    join sessions gs on gs.id = sg.session_id
    join groups gg on gg.id = gs.group_id
    where sg.player_id = p_player
      and tbilisi_day(gs.starts_at) between p_from and p_to

    union all

    select
      ('schedule:' || ws.id::text || ':' || cal.day::date::text)::text,
      cal.day::date,
      case when c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end,
      'training'::text,
      case when c.cancelled then 'Тренировка отменена'
        when c.new_starts is not null and c.new_starts <> ws.starts_at then 'Тренировка по расписанию, время изменено (обычно ' || to_char(ws.starts_at, 'HH24:MI') || ')'
        when nullif(trim(c.new_location), '') is not null and c.new_location is distinct from coalesce(ws.location, gr.location) then 'Тренировка по расписанию, место изменено'
        else case ws.kind when 'Вратарская' then 'Вратарская тренировка'
          when 'Индивидуальная' then 'Индивидуальная тренировка' else 'Тренировка по расписанию' end end::text,
      coalesce(case when c.cancelled then null else c.new_location end, ws.location, gr.location)::text,
      case when c.cancelled then 'cancelled' else 'upcoming' end::text, null::text
    from weekly_schedule ws
    join groups gr on gr.id = ws.group_id
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') cal(day)
    left join schedule_day_changes c on c.slot_id = ws.id and c.day = cal.day::date
    where player_group is not null and ws.group_id = player_group
      and extract(isodow from cal.day)::int = ws.weekday
      and cal.day::date >= (now() at time zone 'Asia/Tbilisi')::date
      and (c.cancelled or not exists (
        select 1 from sessions s
        where s.group_id = ws.group_id
          and (s.starts_at at time zone 'Asia/Tbilisi')::date = cal.day::date
          and (s.starts_at at time zone 'Asia/Tbilisi')::time = case when c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end
      ))
      and not exists (
        select 1 from training_log tl where tl.club_id = gr.club_id
          and tl.group_label = player_group_name and tl.held and tl.held_on = cal.day::date
      )
  ) e
  order by e.event_date, e.event_time nulls last, e.event_type, e.event_id;
end;
$pcfn$;

revoke execute on function public.parent_calendar(uuid, date, date) from public, anon;
grant execute on function public.parent_calendar(uuid, date, date) to authenticated;

