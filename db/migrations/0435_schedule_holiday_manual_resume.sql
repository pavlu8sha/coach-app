-- 0435 (#1436): «Снять каникулы» не возвращает тренировку, отмененную вручную; дата возобновления учитывает отмены и переносы.
-- Условия: docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md, К-07а и К-03а. Тесты: db/tests/rls_schedule_holiday_manual_test.sql.
-- Откат: db/ops/rollback-0435-schedule-holiday-manual-resume.sql. Требует 0396 и 0422. От 0427 и 0424 не зависит, порядок с ними любой.
--  * schedule_day_change_set (0280): любое ручное изменение дня снимает отметку holiday. Тело не переписывается: в текущем
--    определении добавляется одно присваивание, поэтому часовой пояс клуба (0424), права и остальная логика сохраняются.
--  * sdc_holiday_resume (0396): первый день после каникул, когда тренировка группы действительно будет: отмененные и перенесенные
--    на другой день занятия пропускаются, запланированный перенос на этот день считается.
-- Данные не меняются. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
begin;

do $m$
declare
  f regprocedure := to_regprocedure('public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)');
  def text;
  anchor constant text := 'cancelled = excluded.cancelled,';
begin
  if f is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_day_changes' and column_name = 'holiday') then
    raise exception '0435: сначала примените 0396';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sessions' and column_name = 'moved_from') then
    raise exception '0435: сначала примените 0422';
  end if;
  def := pg_get_functiondef(f);
  if position('holiday = false' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception '0435: неизвестное тело schedule_day_change_set, ничего не изменено';
    end if;
    execute replace(def, anchor, anchor || ' holiday = false,');
  end if;
end $m$;

-- День занятия переноса берется из ключа 'ATT|день|moved|…' (0422): он не зависит от часового пояса.
create or replace function public.sdc_holiday_resume(g uuid, d_to date) returns date
language sql stable security definer set search_path = '' as $$
  select min(x.day)
    from generate_series(1, 21) n
    cross join lateral (select d_to + n as day) x
   where exists (
           select 1 from public.weekly_schedule w
            where w.group_id = g and w.kind = 'Групповая' and w.weekday = extract(isodow from x.day)::int
              and not exists (select 1 from public.schedule_day_changes c
                               where c.group_id = g and c.day = x.day and c.slot_id = w.id and c.cancelled)
              -- переносится первая групповая тренировка дня (smv_slot), вторая остается
              and not (w.id = (public.smv_slot(g, x.day)).id
                       and exists (select 1 from public.sessions m where m.group_id = g and m.moved_from = x.day)))
      or exists (select 1 from public.sessions m
                  where m.group_id = g and m.moved_from is not null and starts_with(m.source_key, 'ATT|' || x.day || '|'))
$$;
revoke execute on function public.sdc_holiday_resume(uuid, date) from public, anon, authenticated;

commit;
