-- 0396: каникулы: отмена тренировок нескольких групп за период одной операцией и одно сообщение на семью.
-- Условия: docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md. Тесты: db/tests/rls_schedule_holiday_test.sql.
-- Основа: 0280 (исключение на день, schedule_day_changes). Здесь только массовая надстройка:
--  * колонка schedule_day_changes.holiday: отметка «отменено как каникулы» (снятие каникул трогает только такие строки);
--  * schedule_holiday_preview / _set / _clear: только администратор клуба, запись только через функции (прямые права закрыты в 0280).
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0396-schedule-holiday.sql.

alter table public.schedule_day_changes add column if not exists holiday boolean not null default false;

-- Слоты, которые отменяются за период: первая групповая тренировка группы в каждый день (как в sdc_check_slot).
-- Колонки: группа, день, слот, время начала, отмена уже стоит, отмечена ли посещаемость, нужна ли замена изменения времени.
create or replace function public.sdc_holiday_slots(gids uuid[], d_from date, d_to date)
returns table (group_id uuid, day date, slot_id uuid, starts_at time, is_cancelled boolean, marked boolean, slots_in_day int)
language sql stable security definer set search_path = '' as $$
  select ws.group_id, dd.day, ws.id, ws.starts_at,
         coalesce(c.cancelled, false),
         exists (select 1 from public.sessions s join public.attendance a on a.session_id = s.id where s.group_id = ws.group_id and s.source_key = 'ATT|' || dd.day),
         (select count(*)::int from public.weekly_schedule o where o.group_id = ws.group_id and o.kind = 'Групповая' and o.weekday = ws.weekday)
    from generate_series(0, d_to - d_from) n
    cross join lateral (select d_from + n as day) dd
    join public.weekly_schedule ws on ws.group_id = any (gids) and ws.kind = 'Групповая' and ws.weekday = extract(isodow from dd.day)::int
    left join public.schedule_day_changes c on c.group_id = ws.group_id and c.day = dd.day and c.slot_id = ws.id
   where not exists (select 1 from public.weekly_schedule o where o.group_id = ws.group_id and o.kind = 'Групповая' and o.weekday = ws.weekday and o.id <> ws.id
                       and (o.starts_at < ws.starts_at or (o.starts_at = ws.starts_at and o.id < ws.id)))
$$;

-- Общая проверка: только администратор клуба, группы клуба, разумный период
create or replace function public.sdc_holiday_check(gids uuid[], d_from date, d_to date, past_ok boolean) returns void
language plpgsql stable security definer set search_path = '' as $$
declare g uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if gids is null or cardinality(gids) = 0 or cardinality(gids) > 100 then raise exception 'groups required' using errcode = '22023'; end if;
  foreach g in array gids loop
    if g is null or not exists (select 1 from public.groups where id = g) or not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  end loop;
  if (select count(distinct gr.club_id) from public.groups gr where gr.id = any (gids)) <> 1 then raise exception 'groups of one club required' using errcode = '22023'; end if;
  if d_from is null or d_to is null or d_from > d_to or d_to - d_from > 90 then raise exception 'invalid date range' using errcode = '22023'; end if;
  if not past_ok and d_to < public.tbilisi_day(now()) then raise exception 'date in the past' using errcode = '22023'; end if;
end $$;

-- Дата возобновления группы: первый групповой слот после d_to (в пределах 21 дня), иначе null
create or replace function public.sdc_holiday_resume(g uuid, d_to date) returns date
language sql stable security definer set search_path = '' as $$
  select min(d_to + n) from generate_series(1, 21) n
   where exists (select 1 from public.weekly_schedule w where w.group_id = g and w.kind = 'Групповая' and w.weekday = extract(isodow from d_to + n)::int)
$$;

-- Текст сообщения: одно определение для предпросмотра и отправки. Строка группы без имен детей, их добавляет отправка (у каждой семьи свои).
create or replace function public.sdc_holiday_line(grp text, first_day date, d_to date, resume date) returns text
language sql immutable set search_path = '' as $$
  select grp || ': каникулы, тренировок нет с ' || public.sdc_when(first_day) || ' по ' || public.sdc_when(d_to) || coalesce('. Тренировки возобновятся ' || public.sdc_when(resume), '')
$$;
create or replace function public.sdc_holiday_head(note text) returns text
language sql immutable set search_path = '' as $$
  select 'Каникулы.' || coalesce(' ' || nullif(trim(note), '') || '.', '')
$$;

create or replace function public.schedule_holiday_preview(gids uuid[], d_from date, d_to date, note text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare first_ date := greatest(d_from, public.tbilisi_day(now())); res jsonb; fam int; kids int; en boolean; club uuid; txt text;
begin
  perform public.sdc_holiday_check(gids, d_from, d_to, false);
  select club_id into club from public.groups where id = gids[1];
  en := public.sdc_notify_enabled(club);
  select coalesce(jsonb_agg(jsonb_build_object(
      'group_id', gr.id, 'name', gr.name,
      'cancel', coalesce(x.cancel, 0), 'already', coalesce(x.already, 0), 'marked', coalesce(x.marked, 0), 'multi', coalesce(x.multi, 0),
      'first', x.first_day, 'last', x.last_day, 'resume', public.sdc_holiday_resume(gr.id, d_to)) order by gr.name), '[]'::jsonb)
    into res
    from public.groups gr
    left join lateral (
      select count(*) filter (where not s.is_cancelled and not s.marked)::int cancel,
             count(*) filter (where s.is_cancelled)::int already,
             count(*) filter (where s.marked and not s.is_cancelled)::int marked,
             count(*) filter (where s.slots_in_day > 1)::int multi,
             min(s.day) filter (where not s.is_cancelled and not s.marked) first_day,
             max(s.day) filter (where not s.is_cancelled and not s.marked) last_day
        from public.sdc_holiday_slots(array[gr.id], first_, d_to) s) x on true
   where gr.id = any (gids);
  -- получатели и текст только по группам, где есть что отменять, на первый отменяемый день: как в schedule_holiday_set
  select count(distinct r.user_id)::int, coalesce(sum(cardinality(r.pids)), 0)::int into fam, kids
    from (select distinct rc.user_id, rc.pids from jsonb_array_elements(res) x
            cross join lateral public.sdc_recipients((x ->> 'group_id')::uuid, (x ->> 'first')::date) rc where x ->> 'first' is not null) r;
  select public.sdc_holiday_head(note) || E'\n' || string_agg(public.sdc_holiday_line(x ->> 'name', (x ->> 'first')::date, d_to, (x ->> 'resume')::date), E'\n' order by x ->> 'name')
    into txt from jsonb_array_elements(res) x where x ->> 'first' is not null;
  return jsonb_build_object('groups', res, 'families', fam, 'children', kids, 'notify_enabled', en, 'text', txt);
end $$;

create or replace function public.schedule_holiday_set(gids uuid[], d_from date, d_to date, note text, notify boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare first_ date := greatest(d_from, public.tbilisi_day(now())); r record; ws public.weekly_schedule; cur public.schedule_day_changes; old public.schedule_day_changes;
        n int := 0; skipped_marked int := 0; skipped_already int := 0; q int := 0; en boolean; club uuid; nt text := nullif(trim(note), '');
        gstat jsonb := '{}'::jsonb; u record;
begin
  perform public.sdc_holiday_check(gids, d_from, d_to, false);
  select club_id into club from public.groups where id = gids[1];
  en := public.sdc_notify_enabled(club);
  for r in select * from public.sdc_holiday_slots(gids, first_, d_to) order by group_id, day loop
    perform pg_advisory_xact_lock(hashtextextended('sdc|' || r.group_id || '|' || r.day || '|' || r.slot_id, 0));
    -- состояние читаем заново под блокировкой: список дней построен до ожидания параллельного запуска
    select * into old from public.schedule_day_changes where group_id = r.group_id and day = r.day and slot_id = r.slot_id for update;
    if old.cancelled then skipped_already := skipped_already + 1; continue; end if;
    if exists (select 1 from public.sessions s join public.attendance a on a.session_id = s.id where s.group_id = r.group_id and s.source_key = 'ATT|' || r.day) then
      skipped_marked := skipped_marked + 1; continue;
    end if;
    select * into ws from public.weekly_schedule where id = r.slot_id;
    insert into public.schedule_day_changes (group_id, day, slot_id, new_starts, new_ends, new_location, cancelled, note, holiday, created_by)
      values (r.group_id, r.day, r.slot_id, null, null, null, true, coalesce(nt, 'Каникулы'), true, public.current_user_id())
      on conflict (group_id, day, slot_id) do update
        set new_starts = null, new_ends = null, new_location = null, cancelled = true, note = excluded.note, holiday = true,
            created_by = excluded.created_by, notified_at = null, updated_at = now()
      returning * into cur;
    update public.sessions set starts_at = (r.day + ws.starts_at) at time zone 'Asia/Tbilisi' where group_id = r.group_id and source_key = 'ATT|' || r.day;
    insert into public.schedule_day_change_log (group_id, day, slot_id, action, old_value, new_value, notified, actor)
      values (r.group_id, r.day, r.slot_id, 'set', case when old.id is null then null else to_jsonb(old) - 'id' end, to_jsonb(cur) - 'id', 0, public.current_user_id());
    n := n + 1;
    gstat := jsonb_set(gstat, array[r.group_id::text], jsonb_build_object(
      'first', coalesce(gstat -> r.group_id::text ->> 'first', r.day::text), 'last', r.day::text), true);
  end loop;
  -- одно сообщение на семью: строка на каждую группу, где что-то отменено в этом запуске
  if coalesce(notify, false) and en and n > 0 then
    for u in
      select rc.user_id,
             string_agg(public.sdc_holiday_line(gr.name, (gs.v ->> 'first')::date, d_to, public.sdc_holiday_resume(gr.id, d_to)) || '. Дети: ' || rc.names, E'\n' order by gr.name) as body
        from jsonb_each(gstat) gs(k, v)
        join public.groups gr on gr.id = gs.k::uuid
        cross join lateral public.sdc_recipients(gr.id, (gs.v ->> 'first')::date) rc
       group by rc.user_id
    loop
      perform public.enqueue_notification(u.user_id, 'schedule_change', public.sdc_holiday_head(nt) || E'\n' || u.body,
        (select coalesce(array_agg(distinct p), '{}') from (select unnest(rc2.pids) p from jsonb_each(gstat) gs2(k, v)
           cross join lateral public.sdc_recipients(gs2.k::uuid, (gs2.v ->> 'first')::date) rc2 where rc2.user_id = u.user_id) z));
      q := q + 1;
    end loop;
    if q > 0 then
      update public.schedule_day_changes set notified_at = now()
       where holiday and cancelled and group_id in (select key::uuid from jsonb_each(gstat)) and day between first_ and d_to and notified_at is null;
    end if;
  end if;
  return jsonb_build_object('cancelled', n, 'skipped_marked', skipped_marked, 'skipped_already', skipped_already, 'queued', q, 'notify_enabled', en);
end $$;

create or replace function public.schedule_holiday_clear(gids uuid[], d_from date, d_to date, notify boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare first_ date := greatest(d_from, public.tbilisi_day(now())); k record; r public.schedule_day_changes; ws public.weekly_schedule; n int := 0; q int := 0; en boolean; club uuid; u record;
        gstat jsonb := '{}'::jsonb;
begin
  perform public.sdc_holiday_check(gids, d_from, d_to, false);
  select club_id into club from public.groups where id = gids[1];
  en := public.sdc_notify_enabled(club);
  -- порядок блокировок как в schedule_holiday_set: сначала ключ дня, затем строка
  for k in select c.group_id, c.day, c.slot_id from public.schedule_day_changes c
            where c.group_id = any (gids) and c.holiday and c.cancelled and c.day between first_ and d_to order by c.group_id, c.day loop
    perform pg_advisory_xact_lock(hashtextextended('sdc|' || k.group_id || '|' || k.day || '|' || k.slot_id, 0));
    select * into r from public.schedule_day_changes c where c.group_id = k.group_id and c.day = k.day and c.slot_id = k.slot_id and c.holiday and c.cancelled for update;
    if r.id is null then continue; end if;
    select * into ws from public.weekly_schedule where id = r.slot_id;
    delete from public.schedule_day_changes where id = r.id;
    update public.sessions set starts_at = (r.day + ws.starts_at) at time zone 'Asia/Tbilisi' where group_id = r.group_id and source_key = 'ATT|' || r.day;
    insert into public.schedule_day_change_log (group_id, day, slot_id, action, old_value, new_value, notified, actor)
      values (r.group_id, r.day, r.slot_id, 'clear', to_jsonb(r) - 'id', null, 0, public.current_user_id());
    n := n + 1;
    if r.notified_at is not null then
      gstat := jsonb_set(gstat, array[r.group_id::text], jsonb_build_object('first', coalesce(gstat -> r.group_id::text ->> 'first', r.day::text)), true);
    end if;
  end loop;
  if coalesce(notify, false) and en and gstat <> '{}'::jsonb then
    for u in
      select rc.user_id, string_agg(gr.name || ': каникулы отменены, тренировки проходят как обычно. Дети: ' || rc.names, E'\n' order by gr.name) as body
        from jsonb_each(gstat) gs(k, v)
        join public.groups gr on gr.id = gs.k::uuid
        cross join lateral public.sdc_recipients(gr.id, (gs.v ->> 'first')::date) rc
       group by rc.user_id
    loop
      perform public.enqueue_notification(u.user_id, 'schedule_change', u.body,
        (select coalesce(array_agg(distinct p), '{}') from (select unnest(rc2.pids) p from jsonb_each(gstat) gs2(k, v)
           cross join lateral public.sdc_recipients(gs2.k::uuid, (gs2.v ->> 'first')::date) rc2 where rc2.user_id = u.user_id) z));
      q := q + 1;
    end loop;
  end if;
  return jsonb_build_object('cleared', n, 'queued', q, 'notify_enabled', en);
end $$;

revoke execute on function public.sdc_holiday_slots(uuid[], date, date), public.sdc_holiday_check(uuid[], date, date, boolean), public.sdc_holiday_resume(uuid, date),
  public.sdc_holiday_line(text, date, date, date), public.sdc_holiday_head(text) from public, anon, authenticated;
revoke execute on function public.schedule_holiday_preview(uuid[], date, date, text), public.schedule_holiday_set(uuid[], date, date, text, boolean),
  public.schedule_holiday_clear(uuid[], date, date, boolean) from public, anon;
grant execute on function public.schedule_holiday_preview(uuid[], date, date, text), public.schedule_holiday_set(uuid[], date, date, text, boolean),
  public.schedule_holiday_clear(uuid[], date, date, boolean) to authenticated;
