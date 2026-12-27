-- Откат 0427: возвращает schedule_holiday_set / _clear из 0396 (для большого филиала снова не укладываются в лимит 8 секунд).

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
