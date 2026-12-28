-- 0474 (#1019): вторая тренировка того же дня не пропадает из календаря родителя и ребенка.
-- Условия: docs/acceptance/calendar-same-day-sessions-1019.md. Откат: db/ops/rollback-0474-calendar-same-day-sessions.sql.
-- Меняются только условия дедупликации в parent_calendar (0422) и child_calendar_rows (0298); остальное тело берется из базы как есть.
-- Один do-блок: при незнакомом теле миграция отказывает целиком. create or replace сохраняет права и владельца.
do $m$
declare r record; def text; tz text;
begin
  for r in select * from (values
    ('public.parent_calendar(uuid,date,date)', $q$          and (s.class = 'regular' or (tl.kind = 'Групповая'
$q$, $q$          -- #1019: запись другого занятия дня остается: время другое, и вид не групповой либо у этой тренировки есть своя запись.
          and ((s.class = 'regular' and not (tl.starts_at is not null and tl.starts_at <> (s.starts_at at time zone @TZ@)::time
            and (tl.kind <> 'Групповая' or exists (select 1 from public.training_log o where o.club_id = tl.club_id and o.held_on = tl.held_on
              and o.group_label = tl.group_label and o.held and o.kind = 'Групповая' and o.starts_at = (s.starts_at at time zone @TZ@)::time)))) or (tl.kind = 'Групповая'
$q$),
    ('public.parent_calendar(uuid,date,date)', $q$            c.cancelled is true and ws.kind = 'Групповая'
            and tl.starts_at is not null and tl.starts_at <> ws.starts_at
            and tl.kind in ('Индивидуальная', 'Вратарская')
$q$, $q$            -- #1019: то же для любого слота дня, если запись подтверждена другим слотом расписания с тем же видом и временем
            tl.starts_at is not null and tl.starts_at <> ws.starts_at
$q$),
    ('calendar_private.child_calendar_rows(uuid,date,date)', $q$          and (s.starts_at at time zone @TZ@)::date = tl.held_on
      )
$q$, $q$          and (s.starts_at at time zone @TZ@)::date = tl.held_on
          -- #1019: запись другого занятия дня остается; особое занятие закрывает запись только на свое время.
          and ((s.class = 'regular' and not (tl.starts_at is not null and tl.starts_at <> (s.starts_at at time zone @TZ@)::time
            and (tl.kind <> 'Групповая' or exists (select 1 from public.training_log o where o.club_id = tl.club_id and o.held_on = tl.held_on
              and o.group_label = tl.group_label and o.held and o.kind = 'Групповая' and o.starts_at = (s.starts_at at time zone @TZ@)::time))))
            or (s.starts_at at time zone @TZ@)::time = tl.starts_at)
      )
$q$),
    ('calendar_private.child_calendar_rows(uuid,date,date)', $q$          and tl.group_label = player_group_name and tl.held and tl.held_on = cal.day::date
      )
$q$, $q$          and tl.group_label = player_group_name and tl.held and tl.held_on = cal.day::date
          -- #1019: запись другого слота дня не скрывает этот слот
          and not (
            tl.starts_at is not null and tl.starts_at <> ws.starts_at
            and exists (
              select 1 from public.weekly_schedule other
              where other.group_id = ws.group_id and other.weekday = ws.weekday
                and other.id <> ws.id and other.kind = tl.kind and other.starts_at = tl.starts_at
            )
          )
      )
$q$)
  ) v(sig, old_s, new_s) loop
    if to_regprocedure(r.sig) is null then raise exception '0474: нет функции %', r.sig; end if;
    def := replace(pg_get_functiondef(to_regprocedure(r.sig)), chr(13), '');
    -- пояс так, как он записан в самой функции: с 0429 это пояс клуба, без нее Тбилиси
    tz := case when position('(select public.club_tz())' in def) > 0 then '(select public.club_tz())' else $q$'Asia/Tbilisi'$q$ end;
    if position(replace(r.new_s, '@TZ@', tz) in def) > 0 and position(replace(r.old_s, '@TZ@', tz) in def) = 0 then continue; end if;  -- уже сделано
    if array_length(string_to_array(def, replace(r.old_s, '@TZ@', tz)), 1) is distinct from 2 then
      raise exception '0474: тело % не то, на которое рассчитана миграция', r.sig;
    end if;
    execute replace(def, replace(r.old_s, '@TZ@', tz), replace(r.new_s, '@TZ@', tz));
  end loop;
end $m$;
