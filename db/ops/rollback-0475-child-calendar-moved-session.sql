-- Откат 0475 (#1020): календарь ребенка снова без признаков переноса. Данные и права не меняются. Выполнять до отката 0474.
do $m$
declare r record; def text; tz text; dz text; f regprocedure := to_regprocedure('calendar_private.child_calendar_rows(uuid,date,date)');
begin
  if f is null or to_regprocedure('public.session_class_title(text,date)') is null then raise exception 'rollback 0475: нужны 0298 и 0422'; end if;
  def := replace(pg_get_functiondef(f), chr(13), '');
  if position('session_class_title' in def) = 0 then return; end if;  -- уже сделано
  -- пояс так, как он записан в самой функции: с 0429 это пояс клуба, без нее Тбилиси
  tz := case when position('(select public.club_tz())' in def) > 0 then '(select public.club_tz())' else $q$'Asia/Tbilisi'$q$ end;
  dz := case when position('(select public.club_tz())' in def) > 0 then '(select public.club_tz()), ' else '' end;
  for r in select * from (values
    (1, $q$                and other.id <> ws.id and other.kind = tl.kind and other.starts_at = tl.starts_at
            )
          )
      ))
$q$, $q$                and other.id <> ws.id and other.kind = tl.kind and other.starts_at = tl.starts_at
            )
          )
      )
$q$),
    (2, $q$      and (mv.id is not null or not exists (
        select 1 from public.training_log tl where tl.club_id = gr.club_id
$q$, $q$      and not exists (
        select 1 from public.training_log tl where tl.club_id = gr.club_id
$q$),
    (3, $q$      and (mv.id is not null or c.cancelled or not exists (
        select 1 from public.sessions s
        where s.group_id = ws.group_id and s.class = 'regular'
$q$, $q$      and (c.cancelled or not exists (
        select 1 from public.sessions s
        where s.group_id = ws.group_id
$q$),
    (4, $q$    left join public.schedule_day_changes c on c.slot_id = ws.id and c.day = cal.day::date
    -- #1020: перенос заменяет первую групповую тренировку дня (как open_session и parent_calendar)
    left join public.sessions mv on mv.group_id = ws.group_id and mv.moved_from = cal.day::date
      and not exists (select 1 from public.weekly_schedule o where o.group_id = ws.group_id and o.kind = 'Групповая' and o.weekday = ws.weekday
                      and o.id <> ws.id and (o.starts_at < ws.starts_at or (o.starts_at = ws.starts_at and o.id < ws.id)))
$q$, $q$    left join public.schedule_day_changes c on c.slot_id = ws.id and c.day = cal.day::date
$q$),
    (5, $q$      coalesce(case when c.cancelled or mv.id is not null then null else c.new_location end, ws.location, gr.location)::text,
      case when c.cancelled or mv.id is not null then 'cancelled' else 'upcoming' end::text, null::text
$q$, $q$      coalesce(case when c.cancelled then null else c.new_location end, ws.location, gr.location)::text,
      case when c.cancelled then 'cancelled' else 'upcoming' end::text, null::text
$q$),
    (6, $q$      case when mv.id is null and c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end,
      'training'::text,
      case when mv.id is not null then 'Тренировка перенесена на ' || to_char(public.tbilisi_day(@D@mv.starts_at), 'DD.MM')
        when c.cancelled then 'Тренировка отменена'
$q$, $q$      case when c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end,
      'training'::text,
      case when c.cancelled then 'Тренировка отменена'
$q$),
    (7, $q$          and (s.starts_at at time zone @TZ@)::time = w2.starts_at
      ))
$q$, $q$          and (s.starts_at at time zone @TZ@)::time = w2.starts_at
      )
$q$),
    (8, $q$      and (s.class <> 'regular' or not exists (
        select 1 from public.schedule_day_changes c2 join$q$, $q$      and not exists (
        select 1 from public.schedule_day_changes c2 join$q$),
    (9, $q$    ) w3 on true
    left join public.schedule_day_changes c3 on c3.slot_id = w3.id and c3.group_id = s.group_id and c3.day = public.tbilisi_day(@D@s.starts_at) and not c3.cancelled
$q$, $q$    ) w3 on true
$q$),
    (10, $q$      select w.id, w.location, w.starts_at from public.weekly_schedule w
      where s.class = 'regular' and w.group_id = s.group_id and w.kind$q$, $q$      select w.location, w.starts_at from public.weekly_schedule w
      where w.group_id = s.group_id and w.kind$q$),
    (11, $q$                else '' end) end)::text,
      (case when s.class <> 'regular' then gr.location else coalesce(c3.new_location, w3.location, gr.location) end)::text,
$q$, $q$                else '' end)::text,
      coalesce(c3.new_location, w3.location, gr.location)::text,
$q$),
    (12, $q$      -- #1020: перенесенное и внеплановое занятие называются по классу, исключения дня к ним не относятся
      (case when s.class <> 'regular' then public.session_class_title(s.class, s.moved_from)
       else (case when s.kind = 'training' then 'Групповая тренировка' else 'Тренировка' end
$q$, $q$      (case when s.kind = 'training' then 'Групповая тренировка' else 'Тренировка' end
$q$),
    (13, $q$    -- место слота расписания (первый групповой слот этого дня недели) как запасное перед местом группы, как в ветке расписания
$q$, $q$    left join public.schedule_day_changes c3 on c3.group_id = s.group_id and c3.day = public.tbilisi_day(@D@s.starts_at) and not c3.cancelled
    -- место слота расписания (первый групповой слот этого дня недели) как запасное перед местом группы, как в ветке расписания
$q$)
  ) v(n, old_s, new_s) order by n loop
    r.old_s := replace(replace(r.old_s, '@TZ@', tz), '@D@', dz);
    r.new_s := replace(replace(r.new_s, '@TZ@', tz), '@D@', dz);
    if array_length(string_to_array(def, r.old_s), 1) is distinct from 2 then
      raise exception 'rollback 0475: тело child_calendar_rows не то, на которое рассчитана миграция (место %)', r.n;
    end if;
    def := replace(def, r.old_s, r.new_s);
  end loop;
  execute def;
end $m$;
