-- 0366: перенесённое и внеплановое занятие группы из «Отметки → Другая группа» (#1020).
-- Решение владельца 15.12.2026: перенос заменяет явно связанную исходную тренировку; за одно посещение списываем не более одного раза;
-- внеплановая тренировка остаётся отдельным занятием. Условия: docs/acceptance/session-moved-unscheduled-1020.md.
-- Тесты: db/tests/rls_session_special_1020_test.sql. Откат: db/ops/rollback-0366-session-moved-unscheduled.sql.
--  * sessions.moved_from: исходный день перенесённого занятия; один исходный день заменяется не больше одного раза (уникальный индекс).
--  * session_special_open(g, d, t, cls, from_day): особое занятие с проверкой клуба (roster_access_ok); перенос только для дня без отметок,
--    пустая сессия исходного дня удаляется; повтор возвращает то же занятие. open_session_special (0120) вызывает её же.
--  * open_session: перенесённый день отвечает training_moved; добавлена проверка клуба группы.
--  * Доработка 17.12 (слово Павла): session_move_plan (перенос заранее с рассылкой по schedule.notify), session_special_delete
--    (удалить пустой перенос/внеплановое), session_move_relink (другой исходный день), журнал session_move_log, запрет отметок
--    на будущее особое занятие (триггер attendance_special_not_future).
--  * session_move_candidates(g, d): дни для выбора исходного (±14 дней) с состоянием free / cancelled / marked / moved.
--  * parent_calendar (0353 + переносы) и player_training_history (0200): названия перенесённой и внеплановой тренировки,
--    будущий перенесённый день показывается отменённым «перенесена на ДД.ММ». Остальные тела без изменений.
-- Данные не меняются: колонка добавляется пустой. Применять в SQL Editor целиком, сначала db/ops/preflight.sql (строка 0366).
begin;

-- 0353 is already in production and runs first on a fresh installation.
-- Refuse to overwrite an unknown calendar or to re-run the retired 0352 draft.
do $calendar_prerequisite$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.parent_calendar(uuid,date,date)')
      and p.prosecdef and p.provolatile = 's'
      and p.proconfig = array['search_path=public']
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10))) = 'd4685bdd34f6d53c1dcd7ff9f6aa7d9b'
  ) then
    raise exception '0366 requires the unmodified 0353 parent_calendar';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.player_training_history(uuid,date,date)')
      and p.prosecdef and p.provolatile = 's'
      and p.proconfig = array['search_path=public']
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10))) = '6bf98cdc0a97f9b8539eb6f84f855474'
  ) then
    raise exception '0366 requires the unmodified 0200 player_training_history';
  end if;
  if exists (
    select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace
      and proname in ('session_special_delete','session_move_relink')
  ) then
    raise exception '0366 found unexpected special-session mutation RPCs; stop and reconcile';
  end if;
  if pg_catalog.to_regclass('public.session_move_log') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute
      where attrelid = 'public.sessions'::regclass and attname = 'moved_from' and not attisdropped
    ) then
    raise exception '0366 found an existing special-session installation; stop and reconcile';
  end if;
end
$calendar_prerequisite$;
do $legacy0366_pre$
begin
  if not (not exists (
    select from (values
      ('public.open_session(uuid,date)','v','pg_catalog.uuid',false,array['g','d'],'4fd99dfaed556932cd26873dc3950341dc556616c1bb0487cc34c62fb653ba34'),
      ('public.open_session_special(uuid,date,time without time zone,text)','v','pg_catalog.uuid',false,array['g','d','t','cls'],'a75c93c1c272712a50414281d19cca69950d6154886931b1287a6dd0afc29bf9'),
      ('public.parent_calendar(uuid,date,date)','s','pg_catalog.record',true,array['p_player','p_from','p_to','event_id','event_date','event_time','event_type','title','location','event_status','attendance_status'],'d2e52131fc5e9c432576a6ef86e3e5237f57414c50996fbac2b87ef2680ee219'),
      ('public.player_training_history(uuid,date,date)','s','pg_catalog.record',true,array['p','p_from','p_to','day','starts_at','kind','title','group_name','status'],'9773c04fe2e07981662cfd5f1afdc093969b0aa814983bc9175e650217ac23f8')
    ) spec(sig,vol,result,retset,args,digest)
    where not exists (
      select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure(spec.sig)
        and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
        and p.prosecdef and p.provolatile=spec.vol::"char" and not p.proisstrict and p.proretset=spec.retset
        and p.prorettype=spec.result::pg_catalog.regtype and p.proargnames=spec.args and p.pronargdefaults=0
        and p.proconfig=array['search_path=public']
        and p.proowner=(select relowner from pg_catalog.pg_class where oid=pg_catalog.to_regclass('public.sessions'))
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')=spec.digest
        and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
        and exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and a.grantee=(select oid from pg_catalog.pg_roles where rolname='authenticated') and a.grantor=p.proowner and not a.is_grantable)
        and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
            (a.grantee not in (select oid from pg_catalog.pg_roles where rolname in ('authenticated','service_role')) or a.is_grantable))))
    )
  )) then raise exception '0366 requires exact legacy definitions, owner and ACL' using errcode='55000'; end if;
  perform pg_catalog.set_config('kicksapp.legacy0366_metadata',(select pg_catalog.jsonb_object_agg(p.oid::text,pg_catalog.jsonb_build_array(p.proowner,p.proacl::text))::text from pg_catalog.pg_proc p where p.oid in (pg_catalog.to_regprocedure('public.open_session(uuid,date)'),pg_catalog.to_regprocedure('public.open_session_special(uuid,date,time without time zone,text)'),pg_catalog.to_regprocedure('public.parent_calendar(uuid,date,date)'),pg_catalog.to_regprocedure('public.player_training_history(uuid,date,date)'))),true);
end $legacy0366_pre$;

alter table public.sessions add column if not exists moved_from date;
alter table public.sessions drop constraint if exists sessions_moved_from_class;
alter table public.sessions add constraint sessions_moved_from_class check (moved_from is null or class = 'moved');
create unique index if not exists sessions_moved_from_unique on public.sessions (group_id, moved_from) where moved_from is not null;

-- Название занятия по классу: одно определение для календаря родителя и истории игрока
create or replace function public.session_class_title(cls text, moved_from date) returns text
language sql immutable set search_path = '' as $$
  select case cls
    when 'moved' then 'Перенесенная тренировка' || coalesce(' (вместо ' || to_char(moved_from, 'DD.MM') || ')', '')
    when 'unscheduled' then 'Внеплановая тренировка'
    else 'Групповая тренировка' end
$$;
revoke execute on function public.session_class_title(text, date) from public, anon, authenticated, service_role;
grant execute on function public.session_class_title(text, date) to authenticated;

-- Журнал переносов и внеплановых занятий: создание, перепривязка, удаление (таблица закрыта, пишут только функции)
create table if not exists public.session_move_log (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  group_id uuid not null,
  action text not null check (action in ('create', 'relink', 'delete')),
  old_value jsonb,
  new_value jsonb,
  notified int not null default 0,
  actor uuid,
  at timestamptz not null default now()
);
create index if not exists session_move_log_group on public.session_move_log (group_id, at);
alter table public.session_move_log enable row level security;
revoke all on public.session_move_log from public, anon, authenticated, service_role;

-- Первый групповой слот дня недели (исходное занятие дня, как в open_session)
create or replace function public.smv_slot(g uuid, d date) returns public.weekly_schedule
language sql stable security definer set search_path = '' as $$
  select w.* from public.weekly_schedule w
   where w.group_id = g and w.weekday = extract(isodow from d)::int and w.kind = 'Групповая'
   order by w.starts_at, w.id limit 1
$$;

-- Исходный день переноса: проверки и блокировка дня; пустая обычная сессия дня удаляется. except_s — само переносимое занятие (при перепривязке).
create or replace function public.smv_take_original(g uuid, d date, from_day date, except_s uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare sl public.weekly_schedule; orig public.sessions;
begin
  if from_day is null then raise exception 'original day required' using errcode = '22023'; end if;
  if from_day = d then raise exception 'original day equals session day' using errcode = '22023'; end if;
  if abs(from_day - d) > 31 then raise exception 'original day too far' using errcode = '22023'; end if;
  sl := public.smv_slot(g, from_day);
  if sl.id is null then raise exception 'no training scheduled on original day' using errcode = '22023'; end if;
  -- тот же ключ, что у open_session и изменения дня (0280): перенос и открытие исходного дня идут друг за другом
  perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || from_day || '|' || sl.id, 0));
  if exists (select 1 from public.sessions m where m.group_id = g and m.moved_from = from_day and m.id is distinct from except_s) then
    raise exception 'original already moved' using errcode = '22023';
  end if;
  select * into orig from public.sessions o where o.group_id = g and o.source_key = 'ATT|' || from_day;
  if orig.id is not null then
    -- одно посещение не считается дважды: занятие с отметками, гостями или визитами не переносится
    if exists (select 1 from public.attendance a where a.session_id = orig.id)
       or exists (select 1 from public.session_guests x where x.session_id = orig.id)
       or exists (select 1 from public.own_visits v where v.session_id = orig.id) then
      raise exception 'original already marked' using errcode = '22023';
    end if;
    delete from public.sessions where id = orig.id;
  end if;
end $$;

-- Создание переноса без проверки даты занятия (дату проверяют вызывающие: отметки — не в будущем, план — не в прошлом)
create or replace function public.smv_create(g uuid, d date, t time, from_day date) returns public.sessions
language plpgsql security definer set search_path = '' as $$
declare mv public.sessions; key text; sl public.weekly_schedule;
begin
  if from_day is null then raise exception 'original day required' using errcode = '22023'; end if;
  key := 'ATT|' || d || '|moved|' || to_char(t, 'HH24MI') || '|' || from_day;
  -- блокировка исходного дня до проверки повтора: два одинаковых одновременных запроса возвращают одно занятие
  sl := public.smv_slot(g, from_day);
  if sl.id is not null then perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || from_day || '|' || sl.id, 0)); end if;
  -- повтор того же переноса возвращает то же занятие
  select * into mv from public.sessions s where s.group_id = g and s.source_key = key and s.moved_from = from_day;
  if mv.id is not null then return mv; end if;
  perform public.smv_take_original(g, d, from_day, null);
  insert into public.sessions (group_id, starts_at, kind, source_key, class, moved_from)
    values (g, (d + t) at time zone 'Asia/Tbilisi', 'training', key, 'moved', from_day)
    on conflict (group_id, source_key) do nothing
    returning * into mv;
  if mv.id is null then select * into mv from public.sessions s where s.group_id = g and s.source_key = key; end if;
  insert into public.session_move_log (session_id, group_id, action, new_value, actor)
    values (mv.id, g, 'create', jsonb_build_object('day', d, 'time', to_char(t, 'HH24:MI'), 'moved_from', from_day, 'class', 'moved'), public.current_user_id());
  return mv;
end $$;

-- Текст сообщения родителям. kind: move | cancel | relink
create or replace function public.smv_text(kind text, grp text, from_day date, from_t time, d date, t time, old_from date, old_from_t time) returns text
language sql immutable set search_path = '' as $$
  select case kind
    when 'move' then grp || ': тренировка ' || public.sdc_when(from_day) || ' в ' || to_char(from_t, 'HH24:MI')
                     || ' перенесена на ' || public.sdc_when(d) || ' в ' || to_char(t, 'HH24:MI')
    when 'cancel' then grp || ': перенос отменен. Тренировки ' || public.sdc_when(d) || ' в ' || to_char(t, 'HH24:MI')
                     || ' не будет, тренировка ' || public.sdc_when(from_day) || ' в ' || to_char(from_t, 'HH24:MI') || ' по расписанию'
    else grp || ': тренировка ' || public.sdc_when(d) || ' в ' || to_char(t, 'HH24:MI') || ' проводится вместо тренировки '
                     || public.sdc_when(from_day) || ' в ' || to_char(from_t, 'HH24:MI') || '. Тренировка ' || public.sdc_when(old_from)
                     || ' в ' || to_char(old_from_t, 'HH24:MI') || ' по расписанию'
  end
$$;

-- Рассылка о переносе: только при schedule.notify = on (0280), только если занятие еще впереди; возвращает число семей в очереди
create or replace function public.smv_notify(g uuid, d date, txt text) returns int
language plpgsql security definer set search_path = '' as $$
declare grp public.groups; r record; q int := 0;
begin
  select * into grp from public.groups where id = g;
  if d < public.tbilisi_day(now()) or not public.sdc_notify_enabled(grp.club_id) then return 0; end if;
  for r in select * from public.sdc_recipients(g, d) loop
    perform public.enqueue_notification(r.user_id, 'schedule_change', txt || E'.\nДети: ' || r.names, r.pids);
    q := q + 1;
  end loop;
  return q;
end $$;

revoke execute on function public.smv_slot(uuid, date), public.smv_take_original(uuid, date, date, uuid), public.smv_create(uuid, date, time, date),
  public.smv_text(text, text, date, time, date, time, date, time), public.smv_notify(uuid, date, text) from public, anon, authenticated, service_role;

-- Особое занятие группы: перенесённое (вместо занятия исходного дня) или внеплановое
create or replace function public.session_special_open(g uuid, d date, t time, cls text, from_day date default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare sl_id uuid; orig public.sessions; mv public.sessions; key text; sid uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if cls is null or cls not in ('moved', 'unscheduled') then raise exception 'invalid class' using errcode = '22023'; end if;
  if d is null or t is null then raise exception 'date and time required' using errcode = '22023'; end if;
  if d > public.tbilisi_day(now()) then raise exception 'date in the future'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;

  if cls = 'unscheduled' then
    if from_day is not null then raise exception 'original day only for moved' using errcode = '22023'; end if;
    key := 'ATT|' || d || '|unscheduled|' || to_char(t, 'HH24MI');
    insert into public.sessions (group_id, starts_at, kind, source_key, class)
      values (g, (d + t) at time zone 'Asia/Tbilisi', 'training', key, 'unscheduled')
      on conflict (group_id, source_key) do nothing;
    select s.id into sid from public.sessions s where s.group_id = g and s.source_key = key;
    return sid;
  end if;

  return (public.smv_create(g, d, t, from_day)).id;
end $$;
revoke execute on function public.session_special_open(uuid, date, time, text, date) from public, anon, authenticated, service_role;
grant execute on function public.session_special_open(uuid, date, time, text, date) to authenticated;

-- Совместимость (0120): существующий старый перенос можно повторно открыть, новый требует исходного дня.
create or replace function public.open_session_special(g uuid, d date, t time, cls text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if cls = 'moved' then
    if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
    if not (public.is_admin() or public.is_any_coach()) or not public.roster_access_ok(g) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if d is null or t is null then raise exception 'date and time required' using errcode = '22023'; end if;
    if d > public.tbilisi_day(now()) then raise exception 'date in the future'; end if;
    select s.id into sid from public.sessions s
      where s.group_id = g and s.source_key = 'ATT|' || d || '|moved|' || to_char(t, 'HH24MI')
        and s.kind = 'training' and s.class = 'moved' and s.moved_from is null
        and s.starts_at = ((d + t) at time zone 'Asia/Tbilisi');
    if sid is not null then return sid; end if;
    raise exception 'original day required' using errcode = '22023';
  end if;
  return public.session_special_open(g, d, t, cls, null);
end $$;
revoke execute on function public.open_session_special(uuid, date, time, text) from public, anon;
grant execute on function public.open_session_special(uuid, date, time, text) to authenticated;

-- Дни для выбора исходного занятия переноса: групповые слоты группы за 14 дней до и после d
create or replace function public.session_move_candidates(g uuid, d date)
returns table (day date, starts time, state text, moved_to date, session_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d is null then raise exception 'date required' using errcode = '22023'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select cal.day::date,
         case when c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else w.starts_at end,
         (case when mv.id is not null then 'moved'
               when exists (select 1 from public.sessions o where o.group_id = g and o.source_key = 'ATT|' || cal.day::date
                              and (exists (select 1 from public.attendance a where a.session_id = o.id)
                                   or exists (select 1 from public.session_guests x where x.session_id = o.id)
                                   or exists (select 1 from public.own_visits v where v.session_id = o.id))) then 'marked'
               when c.cancelled then 'cancelled'
               else 'free' end)::text,
         public.tbilisi_day(mv.starts_at),
         mv.id
    from generate_series((d - 14)::timestamp, (d + 14)::timestamp, interval '1 day') cal(day)
    join lateral (
      select w0.id, w0.starts_at from public.weekly_schedule w0
       where w0.group_id = g and w0.kind = 'Групповая' and w0.weekday = extract(isodow from cal.day)::int
       order by w0.starts_at, w0.id limit 1
    ) w on true
    left join public.schedule_day_changes c on c.group_id = g and c.day = cal.day::date and c.slot_id = w.id
    left join public.sessions mv on mv.group_id = g and mv.moved_from = cal.day::date
   where cal.day::date <> d
   order by cal.day;
end $$;
revoke execute on function public.session_move_candidates(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.session_move_candidates(uuid, date) to authenticated;

-- open_session (последнее определение 0280): перенесённый день не открывается; проверка клуба группы
create or replace function public.open_session(g uuid, d date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare slot time; sl_id uuid; sid uuid; ov public.schedule_day_changes;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d > public.tbilisi_day(now()) then raise exception 'date in the future'; end if;
  select w.id, w.starts_at into sl_id, slot from public.weekly_schedule w
   where w.group_id = g and w.weekday = extract(isodow from d)::int and w.kind = 'Групповая'
   order by w.starts_at, w.id limit 1;
  if slot is null then raise exception 'no training scheduled'; end if;
  -- тот же ключ и порядок, что в schedule_day_change_set/clear и session_special_open: открытие сессии, изменение и перенос дня идут друг за другом
  perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || d || '|' || sl_id, 0));
  if exists (select 1 from public.sessions m where m.group_id = g and m.moved_from = d) then raise exception 'training_moved'; end if;
  select * into ov from public.schedule_day_changes x where x.group_id = g and x.day = d and x.slot_id = sl_id;
  if ov.id is not null and ov.cancelled then raise exception 'training_cancelled'; end if;
  if ov.id is not null and ov.new_starts is not null then slot := ov.new_starts; end if;
  insert into public.sessions (group_id, starts_at, kind, source_key)
    values (g, (d + slot) at time zone 'Asia/Tbilisi', 'training', 'ATT|' || d)
    on conflict (group_id, source_key) do nothing;
  select s.id into sid from public.sessions s where s.group_id = g and s.source_key = 'ATT|' || d;
  return sid;
end $$;
revoke execute on function public.open_session(uuid, date) from public, anon;
grant execute on function public.open_session(uuid, date) to authenticated;

-- parent_calendar (0353 + переносы)
CREATE OR REPLACE FUNCTION public.parent_calendar(p_player uuid, p_from date, p_to date)
 RETURNS TABLE(event_id text, event_date date, event_time time without time zone, event_type text, title text, location text, event_status text, attendance_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $pcfn$
declare
  me uuid := public.current_user_id();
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
    select 1 from public.player_guardians pg
    where pg.player_id = p_player and pg.user_id = me and public.parent_access_ok(pg.user_id, pg.player_id)
  ) then raise exception 'forbidden' using errcode = '42501'; end if;

  select pl.group_id, gr.name, pl.club_id into player_group, player_group_name, player_club
  from public.players pl left join public.groups gr on gr.id = pl.group_id where pl.id = p_player;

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
    from public.matches m
    left join public.match_players mp on mp.match_id = m.id and mp.player_id = p_player
    -- #parent-calendar-invited: действующее приглашение именно этого ребёнка, а не совпадение команды с группой
    left join public.match_invitations inv on inv.match_id = m.id and inv.player_id = p_player and inv.club_id = m.club_id and inv.status = 'invited'
    where m.played_on between p_from and p_to
      and m.club_id = player_club
      and m.lifecycle_status in ('legacy', 'published')
      and (inv.id is not null or mp.played)

    union all

    select * from (
    select distinct on (tl.held_on, tl.starts_at, tl.kind)
      ('training-log:' || tl.id::text)::text, tl.held_on, tl.starts_at, 'training'::text,
      case tl.kind when 'Вратарская' then 'Вратарская тренировка'
        when 'Индивидуальная' then 'Индивидуальная тренировка' else 'Тренировка' end::text,
      tl.location::text, 'past'::text, null::text
    from public.training_log tl
    where tl.club_id = player_club
      and tl.group_label = (select gh.name from public.groups gh where gh.id = public.points_group_at(p_player, tl.held_on))
      and tl.held and tl.held_on between p_from and p_to
      and not exists (
        select 1 from public.sessions s
        where s.group_id = public.points_group_at(p_player, tl.held_on)
          and (s.starts_at at time zone 'Asia/Tbilisi')::date = tl.held_on
          -- Keep the original regular-session deduplication. A special session only represents
          -- a log row at the same time and kind; a different session of the day remains visible.
          and (s.class = 'regular' or (tl.kind = 'Групповая'
            and (s.starts_at at time zone 'Asia/Tbilisi')::time = tl.starts_at))
      )
    order by tl.held_on, tl.starts_at, tl.kind, tl.id
    ) tlr

    union all

    select
      ('session:' || s.id::text)::text, (s.starts_at at time zone 'Asia/Tbilisi')::date,
      (s.starts_at at time zone 'Asia/Tbilisi')::time, 'training'::text,
      -- #1020: перенесённое и внеплановое занятие называются по классу, признаки изменения дня по расписанию к ним не относятся
      (case when s.class <> 'regular' then public.session_class_title(s.class, s.moved_from)
       else (case when s.kind = 'training' then 'Групповая тренировка' else 'Тренировка' end
        -- те же признаки изменения, что в ветке расписания: по ним экран ставит статус
        || case when c3.new_starts is not null and c3.new_starts <> w3.starts_at then ', время изменено (обычно ' || to_char(w3.starts_at, 'HH24:MI') || ')'
                when nullif(trim(c3.new_location), '') is not null and c3.new_location is distinct from coalesce(w3.location, gr.location) then ', место изменено'
                else '' end) end)::text,
      (case when s.class <> 'regular' then gr.location else coalesce(c3.new_location, w3.location, gr.location) end)::text,
      case when (s.starts_at at time zone 'Asia/Tbilisi')::date < (now() at time zone 'Asia/Tbilisi')::date
        then 'past' else 'upcoming' end::text,
      a.status::text
    from public.sessions s
    join public.groups gr on gr.id = s.group_id
    -- Для фактической обычной сессии берём исключение только её первого слота.
    -- Особые сессии не наследуют исключения ни одного слота и не дублируются ими.
    left join lateral (
      select w.id, w.location, w.starts_at from public.weekly_schedule w
      where s.class = 'regular' and w.group_id = s.group_id and w.kind = 'Групповая'
        and w.weekday = extract(isodow from (s.starts_at at time zone 'Asia/Tbilisi'))::int
      order by w.starts_at, w.id limit 1
    ) w3 on true
    left join public.schedule_day_changes c3 on c3.slot_id = w3.id
      and c3.group_id = s.group_id and c3.day = public.tbilisi_day(s.starts_at) and not c3.cancelled
    left join public.attendance a on a.session_id = s.id and a.player_id = p_player
    where (s.group_id = public.points_group_at(p_player, public.tbilisi_day(s.starts_at)) or a.player_id is not null)
      and (s.starts_at at time zone 'Asia/Tbilisi')::date between p_from and p_to
      -- день отменён: уже открытая сессия (без отметок) не показывается как обычная тренировка, вместо неё строка отмены из расписания
      and (s.class <> 'regular' or not exists (
        select 1 from public.schedule_day_changes c2 join public.weekly_schedule w2 on w2.id = c2.slot_id
        where c2.cancelled and c2.group_id = s.group_id and c2.day = public.tbilisi_day(s.starts_at)
          and (s.starts_at at time zone 'Asia/Tbilisi')::time = w2.starts_at
      ))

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
    from public.individual_sessions ind
    join public.individual_bookings ib on ib.session_id = ind.id and ib.player_id = p_player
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
    from public.extra_sessions ex
    join public.extra_bookings eb on eb.session_id = ex.id and eb.player_id = p_player
    where ex.club_id = player_club
      and ex.cancelled_at is null
      and ex.starts_on between p_from and p_to

    union all

    -- Разовое посещение тренировки другой группы (0178): только сам гость; родители группы-хозяина его не видят
    select
      ('guest:' || gs.id::text)::text,
      public.tbilisi_day(gs.starts_at),
      (gs.starts_at at time zone 'Asia/Tbilisi')::time,
      'training'::text,
      ('Доп. посещение: ' || gg.name)::text,
      gg.location::text,
      case when public.tbilisi_day(gs.starts_at) < (now() at time zone 'Asia/Tbilisi')::date then 'past' else 'upcoming' end::text,
      'present'::text
    from public.session_guests sg
    join public.sessions gs on gs.id = sg.session_id
    join public.groups gg on gg.id = gs.group_id
    where sg.player_id = p_player
      and public.tbilisi_day(gs.starts_at) between p_from and p_to

    union all

    select
      ('schedule:' || ws.id::text || ':' || cal.day::date::text)::text,
      cal.day::date,
      case when mv.id is null and c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end,
      'training'::text,
      -- #1020: день, тренировка которого перенесена на другую дату
      case when mv.id is not null then 'Тренировка перенесена на ' || to_char(public.tbilisi_day(mv.starts_at), 'DD.MM')
        when c.cancelled then 'Тренировка отменена'
        when c.new_starts is not null and c.new_starts <> ws.starts_at then 'Тренировка по расписанию, время изменено (обычно ' || to_char(ws.starts_at, 'HH24:MI') || ')'
        when nullif(trim(c.new_location), '') is not null and c.new_location is distinct from coalesce(ws.location, gr.location) then 'Тренировка по расписанию, место изменено'
        else case ws.kind when 'Вратарская' then 'Вратарская тренировка'
          when 'Индивидуальная' then 'Индивидуальная тренировка' else 'Тренировка по расписанию' end end::text,
      coalesce(case when c.cancelled or mv.id is not null then null else c.new_location end, ws.location, gr.location)::text,
      case when c.cancelled or mv.id is not null then 'cancelled' else 'upcoming' end::text, null::text
    from public.weekly_schedule ws
    join public.groups gr on gr.id = ws.group_id
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') cal(day)
    left join public.schedule_day_changes c on c.slot_id = ws.id and c.day = cal.day::date
    -- перенос заменяет первую групповую тренировку дня (как open_session)
    left join public.sessions mv on mv.group_id = ws.group_id and mv.moved_from = cal.day::date and ws.kind = 'Групповая'
      and not exists (select 1 from public.weekly_schedule o where o.group_id = ws.group_id and o.kind = 'Групповая' and o.weekday = ws.weekday
                      and o.id <> ws.id and (o.starts_at < ws.starts_at or (o.starts_at = ws.starts_at and o.id < ws.id)))
    where player_group is not null and ws.group_id = player_group
      and extract(isodow from cal.day)::int = ws.weekday
      and cal.day::date >= (now() at time zone 'Asia/Tbilisi')::date
      and (mv.id is not null or c.cancelled or not exists (
        select 1 from public.sessions s
        where s.group_id = ws.group_id and s.class = 'regular'
          and (s.starts_at at time zone 'Asia/Tbilisi')::date = cal.day::date
          and (s.starts_at at time zone 'Asia/Tbilisi')::time = case when c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end
      ))
      and (mv.id is not null or not exists (
        select 1 from public.training_log tl where tl.club_id = gr.club_id
          and tl.group_label = player_group_name and tl.held and tl.held_on = cal.day::date
          -- #1019: подтверждённый отдельный негрупповой слот не скрывает отмену группового.
          and not (
            c.cancelled is true and ws.kind = 'Групповая'
            and tl.starts_at is not null and tl.starts_at <> ws.starts_at
            and tl.kind in ('Индивидуальная', 'Вратарская')
            and exists (
              select 1 from public.weekly_schedule other
              where other.group_id = ws.group_id and other.weekday = ws.weekday
                and other.id <> ws.id and other.kind = tl.kind and other.starts_at = tl.starts_at
            )
          )
      ))
  ) e
  order by e.event_date, e.event_time nulls last, e.event_type, e.event_id;
end;
$pcfn$;
revoke execute on function public.parent_calendar(uuid, date, date) from public, anon;
grant execute on function public.parent_calendar(uuid, date, date) to authenticated;

-- player_training_history (последнее определение 0200)
CREATE OR REPLACE FUNCTION public.player_training_history(p uuid, p_from date, p_to date)
 RETURNS TABLE(day date, starts_at time without time zone, kind text, title text, group_name text, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $pthfn$
declare
  pl public.players;
  t_to date;
  first_mark date;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pl from public.players where id = p;
  if pl.id is null or not (public.is_admin() or public.is_coach_of_player(p) or public.is_guardian_of(p) or public.is_self_player(p)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'bad period' using errcode = '22023'; end if;
  if p_to - p_from > 400 then raise exception 'period too large' using errcode = '22023'; end if;
  t_to := least(p_to, public.tbilisi_day(now()));

  -- Первая отметка игрока: на групповом занятии или разовом посещении
  select min(d) into first_mark from (
    select min(public.tbilisi_day(s.starts_at)) d from public.attendance a join public.sessions s on s.id = a.session_id where a.player_id = p
    union all
    select min(public.tbilisi_day(s.starts_at)) from public.session_guests g join public.sessions s on s.id = g.session_id where g.player_id = p
  ) x;

  return query
  select e.day, e.starts_at, e.kind, e.title, e.group_name, e.status
  from (
    -- групповые занятия с отметкой игрока (любая группа)
    select public.tbilisi_day(s.starts_at) as day, (s.starts_at at time zone 'Asia/Tbilisi')::time as starts_at, 'group'::text as kind,
           public.session_class_title(s.class, s.moved_from) as title, gr.name::text as group_name, a.status::text as status
    from public.attendance a
    join public.sessions s on s.id = a.session_id
    join public.groups gr on gr.id = s.group_id
    where a.player_id = p and public.tbilisi_day(s.starts_at) between p_from and t_to

    union all

    -- проведённые занятия группы игрока на дату, где его не отметили
    select public.tbilisi_day(s.starts_at), (s.starts_at at time zone 'Asia/Tbilisi')::time, 'group', public.session_class_title(s.class, s.moved_from), gr.name::text, 'unmarked'
    from public.sessions s
    join public.groups gr on gr.id = s.group_id
    where first_mark is not null
      and public.tbilisi_day(s.starts_at) between greatest(p_from, first_mark) and t_to
      and (pl.ends_on is null or public.tbilisi_day(s.starts_at) <= pl.ends_on)
      and s.group_id = public.points_group_at(p, public.tbilisi_day(s.starts_at))
      and exists (select 1 from public.attendance x where x.session_id = s.id and x.status = 'present')
      and not exists (select 1 from public.attendance x where x.session_id = s.id and x.player_id = p)
      and not exists (select 1 from public.session_guests x where x.session_id = s.id and x.player_id = p)
      and coalesce((select l.status from public.player_status_log l
                     where l.player_id = p and l.on_date <= public.tbilisi_day(s.starts_at)
                     order by l.on_date desc, l.created_at desc limit 1), 'active') = 'active'

    union all

    -- разовое посещение тренировки другой группы (0178)
    select public.tbilisi_day(s.starts_at), (s.starts_at at time zone 'Asia/Tbilisi')::time, 'guest', ('Доп. посещение: ' || gr.name)::text, gr.name::text, 'present'
    from public.session_guests g
    join public.sessions s on s.id = g.session_id
    join public.groups gr on gr.id = s.group_id
    where g.player_id = p and public.tbilisi_day(s.starts_at) between p_from and t_to

    union all

    -- индивидуальные и вратарские: только записи этого игрока (starts_at — местное время клуба)
    select i.starts_at::date, i.starts_at::time,
           case when i.goalkeepers then 'goalkeeper' else 'individual' end,
           (case when i.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end
             || case when nullif(btrim(i.topic), '') is not null then ': ' || btrim(i.topic) else '' end)::text,
           null::text,
           case when b.attended then 'present' when b.attended is false then 'absent' else 'unmarked' end
    from public.individual_bookings b
    join public.individual_sessions i on i.id = b.session_id
    where b.player_id = p and i.club_id = pl.club_id and i.starts_at::date between p_from and t_to

    union all

    -- дополнительные: только записи этого игрока, без отменённых занятий
    select x.starts_on, x.starts_time, 'extra', 'Дополнительная тренировка', null::text,
           case when b.attended then 'present' when b.attended is false then 'absent' else 'unmarked' end
    from public.extra_bookings b
    join public.extra_sessions x on x.id = b.session_id
    where b.player_id = p and x.club_id = pl.club_id and x.cancelled_at is null and x.starts_on between p_from and t_to
  ) e
  order by e.day desc, e.starts_at desc nulls last, e.kind;
end $pthfn$;
revoke execute on function public.player_training_history(uuid, date, date) from public, anon;
grant execute on function public.player_training_history(uuid, date, date) to authenticated;

-- Перенос заранее (#1020, доработка 17.12): занятие сегодня или позже, с рассылкой родителям по schedule.notify
create or replace function public.session_move_plan(g uuid, d date, t time, from_day date, notify boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare existed boolean; mv public.sessions; sl public.weekly_schedule; grp public.groups; q int := 0;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d is null or t is null then raise exception 'date and time required' using errcode = '22023'; end if;
  if d < public.tbilisi_day(now()) then raise exception 'date in the past' using errcode = '22023'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- блокировка исходного дня до проверки повтора: при двух одинаковых запросах сообщение уходит один раз
  sl := public.smv_slot(g, from_day);
  if sl.id is not null then perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || from_day || '|' || sl.id, 0)); end if;
  existed := exists (select 1 from public.sessions s where s.group_id = g and s.moved_from = from_day
                      and s.source_key = 'ATT|' || d || '|moved|' || to_char(t, 'HH24MI') || '|' || from_day);
  mv := public.smv_create(g, d, t, from_day);
  select * into grp from public.groups where id = g;
  if not existed and coalesce(notify, false) then
    q := public.smv_notify(g, d, public.smv_text('move', grp.name, from_day, sl.starts_at, d, t, null, null));
    if q > 0 then update public.session_move_log set notified = q where session_id = mv.id and action = 'create'; end if;
  end if;
  return jsonb_build_object('id', mv.id, 'created', not existed, 'queued', q,
    'families', (select count(*) from public.sdc_recipients(g, d)), 'notify_enabled', public.sdc_notify_enabled(grp.club_id));
end $$;
revoke execute on function public.session_move_plan(uuid, date, time, date, boolean) from public, anon, authenticated, service_role;
grant execute on function public.session_move_plan(uuid, date, time, date, boolean) to authenticated;

-- Удалить ошибочный перенос или внеплановое занятие: только без отметок, гостей и визитов. Исходный день снова обычный.
create or replace function public.session_special_delete(s uuid, g uuid, expected_source_key text, notify boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ses public.sessions; sl public.weekly_schedule; grp public.groups; d date; q int := 0;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from public.sessions x where x.id = s;
  if ses.id is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  if not public.roster_access_ok(ses.group_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if g is null or expected_source_key is null or expected_source_key = '' or ses.group_id is distinct from g or ses.source_key is distinct from expected_source_key then
    raise exception 'session changed' using errcode = '22023';
  end if;
  if ses.class = 'regular' then raise exception 'only special sessions' using errcode = '22023'; end if;
  if ses.moved_from is not null then
    sl := public.smv_slot(ses.group_id, ses.moved_from);
    if sl.id is not null then perform pg_advisory_xact_lock(hashtextextended('sdc|' || ses.group_id || '|' || ses.moved_from || '|' || sl.id, 0)); end if;
  end if;
  select * into ses from public.sessions x where x.id = s for update;
  if ses.id is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  if not public.roster_access_ok(ses.group_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if g is null or expected_source_key is null or expected_source_key = '' or ses.group_id is distinct from g or ses.source_key is distinct from expected_source_key then
    raise exception 'session changed' using errcode = '22023';
  end if;
  if ses.class = 'regular' then raise exception 'only special sessions' using errcode = '22023'; end if;
  if exists (select 1 from public.attendance a where a.session_id = s)
     or exists (select 1 from public.session_guests x where x.session_id = s)
     or exists (select 1 from public.own_visits v where v.session_id = s) then
    raise exception 'session has marks' using errcode = '22023';
  end if;
  d := public.tbilisi_day(ses.starts_at);
  delete from public.sessions where id = s;
  select * into grp from public.groups where id = ses.group_id;
  if coalesce(notify, false) and ses.class = 'moved' and sl.id is not null then
    q := public.smv_notify(ses.group_id, d, public.smv_text('cancel', grp.name, ses.moved_from, sl.starts_at, d, (ses.starts_at at time zone 'Asia/Tbilisi')::time, null, null));
  end if;
  insert into public.session_move_log (session_id, group_id, action, old_value, notified, actor)
    values (s, ses.group_id, 'delete', jsonb_build_object('day', d, 'time', to_char(ses.starts_at at time zone 'Asia/Tbilisi', 'HH24:MI'), 'moved_from', ses.moved_from, 'class', ses.class), q, public.current_user_id());
  return jsonb_build_object('deleted', true, 'queued', q, 'notify_enabled', public.sdc_notify_enabled(grp.club_id));
end $$;
revoke execute on function public.session_special_delete(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.session_special_delete(uuid, uuid, text, boolean) to authenticated;

-- Привязать перенос к другому исходному дню. Отметки, баллы и визиты занятия не меняются; прежний исходный день снова обычный.
create or replace function public.session_move_relink(s uuid, g uuid, expected_source_key text, from_day date, notify boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ses public.sessions; d date; t time; old_sl public.weekly_schedule; new_sl public.weekly_schedule; grp public.groups; q int := 0; a date; b date;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from public.sessions x where x.id = s;
  if ses.id is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  if not public.roster_access_ok(ses.group_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if g is null or expected_source_key is null or expected_source_key = '' or ses.group_id is distinct from g or ses.source_key is distinct from expected_source_key then
    raise exception 'session changed' using errcode = '22023';
  end if;
  if ses.class <> 'moved' or ses.moved_from is null then raise exception 'only moved sessions' using errcode = '22023'; end if;
  if from_day is null then raise exception 'original day required' using errcode = '22023'; end if;
  -- Lock both source-day keys in chronological order, before the row lock.
  -- No source deletion, relink or notification before comparing the exact selected occurrence again.
  old_sl := public.smv_slot(ses.group_id, ses.moved_from);
  new_sl := public.smv_slot(ses.group_id, from_day);
  a := least(ses.moved_from, from_day); b := greatest(ses.moved_from, from_day);
  if a = ses.moved_from and old_sl.id is not null then
    perform pg_advisory_xact_lock(hashtextextended('sdc|' || ses.group_id || '|' || ses.moved_from || '|' || old_sl.id, 0));
  end if;
  if new_sl.id is not null then
    perform pg_advisory_xact_lock(hashtextextended('sdc|' || ses.group_id || '|' || from_day || '|' || new_sl.id, 0));
  end if;
  if b = ses.moved_from and a <> b and old_sl.id is not null then
    perform pg_advisory_xact_lock(hashtextextended('sdc|' || ses.group_id || '|' || ses.moved_from || '|' || old_sl.id, 0));
  end if;
  select * into ses from public.sessions x where x.id = s for update;
  if ses.id is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  if not public.roster_access_ok(ses.group_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if g is null or expected_source_key is null or expected_source_key = '' or ses.group_id is distinct from g or ses.source_key is distinct from expected_source_key then
    raise exception 'session changed' using errcode = '22023';
  end if;
  if ses.class <> 'moved' or ses.moved_from is null then raise exception 'only moved sessions' using errcode = '22023'; end if;
  if from_day = ses.moved_from then return jsonb_build_object('id', s, 'changed', false, 'queued', 0); end if;
  d := public.tbilisi_day(ses.starts_at);
  t := (ses.starts_at at time zone 'Asia/Tbilisi')::time;
  perform public.smv_take_original(ses.group_id, d, from_day, s);
  update public.sessions set moved_from = from_day, source_key = 'ATT|' || d || '|moved|' || to_char(t, 'HH24MI') || '|' || from_day where id = s;
  select * into grp from public.groups where id = ses.group_id;
  new_sl := public.smv_slot(ses.group_id, from_day);
  if coalesce(notify, false) then
    q := public.smv_notify(ses.group_id, d, public.smv_text('relink', grp.name, from_day, new_sl.starts_at, d, t, ses.moved_from, old_sl.starts_at));
  end if;
  insert into public.session_move_log (session_id, group_id, action, old_value, new_value, notified, actor)
    values (s, ses.group_id, 'relink', jsonb_build_object('moved_from', ses.moved_from), jsonb_build_object('moved_from', from_day), q, public.current_user_id());
  return jsonb_build_object('id', s, 'changed', true, 'queued', q, 'notify_enabled', public.sdc_notify_enabled(grp.club_id));
end $$;
revoke execute on function public.session_move_relink(uuid, uuid, text, date, boolean) from public, anon, authenticated, service_role;
grant execute on function public.session_move_relink(uuid, uuid, text, date, boolean) to authenticated;

-- Запланированный заранее перенос нельзя отметить до его дня: отметки только на прошедшие и сегодняшние особые занятия
create or replace function public.attendance_special_not_future() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.sessions s where s.id = new.session_id and s.class <> 'regular'
             and public.tbilisi_day(s.starts_at) > public.tbilisi_day(now())) then
    raise exception 'date in the future';
  end if;
  return new;
end $$;
revoke execute on function public.attendance_special_not_future() from public, anon, authenticated, service_role;
drop trigger if exists attendance_special_not_future on public.attendance;
create trigger attendance_special_not_future before insert or update on public.attendance
for each row execute function public.attendance_special_not_future();


-- 0318 and 0356 remain byte-for-byte unchanged. Only the schedule uses this
-- 0366 RPC; the two existing nearest-match endpoints keep their contract.
create function public.coach_today_schedule(p_block text) returns jsonb
language plpgsql stable security definer set search_path = '' as $today$
declare
  me uuid := public.current_user_id();
  club uuid := public.club_event_current_club();
  local_now timestamp := now() at time zone 'Asia/Tbilisi';
  d date := local_now::date;
  first_day date;
  mine uuid[];
  items jsonb;
begin
  if club is null or not exists(select from public.users where id=me and chosen_role is distinct from 'child')
     or exists(select from public.child_links where user_id=me)
     or not exists(select from public.coach_groups cg join public.groups g on g.id=cg.group_id
                   where cg.user_id=me and g.club_id=club) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_block is null or p_block not in ('day','pending') then
    raise exception 'invalid block' using errcode='22023';
  end if;

  first_day := case when p_block='pending' then d-6 else d end;
  select array_agg(distinct a.group_id) into mine
  from public.trainers t join public.trainer_groups a on a.trainer_id=t.id and a.club_id=t.club_id
  join public.coach_groups cg on cg.user_id=t.user_id and cg.group_id=a.group_id
  where t.club_id=club and t.user_id=me and t.status='active'
    and a.valid_from<=d and (a.valid_to is null or a.valid_to>=d);

  with club_groups as (
    select g.id,g.name,g.location
    from public.groups g where g.club_id=club and g.name !~ '^(Индивидуальные|Вратар|Дополнительные)'
  ), assignments as (
    select a.group_id, a.valid_from, a.valid_to
    from public.trainer_groups a join public.trainers t on t.id=a.trainer_id and t.club_id=a.club_id
    where t.club_id=club and t.user_id=me and t.status='active' and a.group_id=any(mine)
  ), weekly as (
    select g.id,g.name,first_day+n as day,w.starts_at as original,coalesce(c.new_starts,w.starts_at) as at_time,
      coalesce(c.new_location,w.location,g.location) as location,coalesce(c.cancelled,false) as cancelled,
      count(*) over(partition by g.id,n)>1 as ambiguous,
      row_number() over(partition by g.id,n order by w.starts_at,w.id) as slot_nr,
      (mv.starts_at at time zone 'Asia/Tbilisi') as moved_to
    from generate_series(0,d-first_day) n
    join public.weekly_schedule w on w.weekday=extract(isodow from first_day+n)
    join club_groups g on g.id=w.group_id
    left join public.schedule_day_changes c on c.slot_id=w.id and c.group_id=g.id and c.day=first_day+n
    left join public.sessions mv on mv.group_id=g.id and mv.moved_from=first_day+n
    where w.kind='Групповая'
  ), slots as (
    select w.id,w.name,w.day,w.original,w.at_time,w.location,
      case when w.moved_to is not null and w.slot_nr=1 then false else w.cancelled end as cancelled,
      case when w.moved_to is not null and w.slot_nr=1 then false else w.ambiguous end as ambiguous,
      'ATT|'||to_char(w.day,'YYYY-MM-DD') as source_key,
      case when w.moved_to is not null and w.slot_nr=1 then 'moved-source' else 'regular' end as slot_kind,
      null::date as moved_from,
      case when w.slot_nr=1 then w.moved_to end as moved_to,
      -- open_session cannot open any regular journal on the replaced date;
      -- an ambiguous second weekly slot remains a summary without an action.
      w.moved_to is not null as replaced
    from weekly w
    union all
    select g.id,g.name,t.local_start::date,t.local_start::time,t.local_start::time,null::text,
      false,false,s.source_key,s.class,s.moved_from,null::timestamp,false
    from club_groups g join public.sessions s on s.group_id=g.id
    cross join lateral (select s.starts_at at time zone 'Asia/Tbilisi' as local_start) t
    where s.starts_at >= (first_day::timestamp at time zone 'Asia/Tbilisi')
      and s.starts_at < ((d+1)::timestamp at time zone 'Asia/Tbilisi')
      and s.kind='training' and s.class in ('moved','unscheduled')
      -- Use only canonical #1020 session identities; no guessing for odd legacy keys.
      and s.source_key='ATT|'||to_char(t.local_start,'YYYY-MM-DD')||'|'||s.class||'|'||to_char(t.local_start,'HH24MI')
         ||case when s.class='moved' then '|'||to_char(s.moved_from,'YYYY-MM-DD') else '' end
  ), visible as (
    select s.*,exists(select from assignments a where a.group_id=s.id
      and a.valid_from<=s.day and (a.valid_to is null or a.valid_to>=s.day)) as own
    from slots s
  )
  select jsonb_agg(
    jsonb_build_object('name',s.name,'mine',s.own,'day',s.day,
      'time',to_char(s.at_time,'HH24:MI'),'original',to_char(s.original,'HH24:MI'),
      'location',s.location,'cancelled',s.cancelled,'ambiguous',s.ambiguous,
      'gid',case when s.own and not s.replaced and not s.ambiguous and not s.cancelled
                  and s.day+s.at_time<=local_now and marks.total>0 then s.id end,
      'missing',marks.missing,'total',marks.total)
    || case s.slot_kind
      when 'regular' then '{}'::jsonb
      when 'moved-source' then jsonb_build_object('slot_kind',s.slot_kind,'to_day',s.moved_to::date,'to_time',to_char(s.moved_to,'HH24:MI'))
      else jsonb_build_object('slot_kind',s.slot_kind,'from_day',s.moved_from)
        || case when s.own and s.day+s.at_time<=local_now and marks.total>0
                then jsonb_build_object('source_key',s.source_key) else '{}'::jsonb end
    end
    order by s.day,s.at_time,s.name,s.slot_kind,s.source_key)
  into items from visible s
  left join lateral (
    select count(*) as total,count(*) filter(where att.player_id is null) as missing
    from public.player_group_history h join public.players p on p.id=h.player_id and p.club_id=club
    left join public.sessions se on se.group_id=s.id and se.source_key=s.source_key
    left join public.attendance att on att.session_id=se.id and att.player_id=p.id and att.status in ('present','absent')
    where s.own and not s.replaced and not s.cancelled and not s.ambiguous and s.day+s.at_time<=local_now
      and h.group_id=s.id and h.valid_from<=s.day and (h.valid_to is null or h.valid_to>s.day)
      and public.points_player_on_roster(p.id,s.day)
  ) marks on s.own and not s.replaced and not s.cancelled and s.day+s.at_time<=local_now
  where p_block='day' or (s.own and not s.replaced and not s.cancelled and s.day+s.at_time<=local_now
    and (s.ambiguous or marks.total=0 or marks.missing>0));

  return jsonb_build_object('day',d,'assigned',mine is not null,'items',coalesce(items,'[]'::jsonb));
end $today$;
revoke all on function public.coach_today_schedule(text) from public,anon,authenticated,service_role;
grant execute on function public.coach_today_schedule(text) to authenticated;

do $audit0366_acl$
begin
  if not (exists (
    select from pg_catalog.pg_class c where c.oid=pg_catalog.to_regclass('public.session_move_log')
      and c.relrowsecurity and c.relowner=(select relowner from pg_catalog.pg_class where oid=pg_catalog.to_regclass('public.sessions'))
      and not exists (select from pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a where a.grantee<>c.relowner or a.grantor<>c.relowner)
      and not exists (select from pg_catalog.pg_attribute x cross join lateral pg_catalog.aclexplode(x.attacl) a
        where x.attrelid=c.oid and x.attnum>0 and not x.attisdropped and (a.grantee<>c.relowner or a.grantor<>c.relowner))
      and not exists (select from unnest(array['anon','authenticated','service_role']) r
        where pg_catalog.has_table_privilege(r,c.oid,'select,insert,update,delete,truncate,references,trigger')
           or pg_catalog.has_any_column_privilege(r,c.oid,'select,insert,update,references'))
  )) then raise exception '0366 audit table owner/ACL drift' using errcode='55000'; end if;
end $audit0366_acl$;

do $legacy0366_post$
begin
  if not (not exists (
    select from (values
      ('public.open_session(uuid,date)','v','pg_catalog.uuid',false,array['g','d'],'2c8d4b33e57db64b7d884cdd4d0c522ff97e7ba97e69fbfdddb98ba4fc445b9c'),
      ('public.open_session_special(uuid,date,time without time zone,text)','v','pg_catalog.uuid',false,array['g','d','t','cls'],'abd402a093a5e44802184c114129d123026f23e2eb36ffc39c308a608f7e173b'),
      ('public.parent_calendar(uuid,date,date)','s','pg_catalog.record',true,array['p_player','p_from','p_to','event_id','event_date','event_time','event_type','title','location','event_status','attendance_status'],'df53c29c8b5de68b67c3e7324ddd11fc547d26484eb280f5168307aae295f179'),
      ('public.player_training_history(uuid,date,date)','s','pg_catalog.record',true,array['p','p_from','p_to','day','starts_at','kind','title','group_name','status'],'84fe95c4b64bac2f29e77f9f3f904a612c5ce60b62afcd1b3df44893ebc3ea19')
    ) spec(sig,vol,result,retset,args,digest)
    where not exists (
      select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure(spec.sig)
        and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
        and p.prosecdef and p.provolatile=spec.vol::"char" and not p.proisstrict and p.proretset=spec.retset
        and p.prorettype=spec.result::pg_catalog.regtype and p.proargnames=spec.args and p.pronargdefaults=0
        and p.proconfig=array['search_path=""']
        and p.proowner=(select relowner from pg_catalog.pg_class where oid=pg_catalog.to_regclass('public.sessions'))
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')=spec.digest
        and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
        and exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and a.grantee=(select oid from pg_catalog.pg_roles where rolname='authenticated') and a.grantor=p.proowner and not a.is_grantable)
        and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
            (a.grantee not in (select oid from pg_catalog.pg_roles where rolname in ('authenticated','service_role')) or a.is_grantable))))
    )
  ))
    or pg_catalog.current_setting('kicksapp.legacy0366_metadata',true) is distinct from (select pg_catalog.jsonb_object_agg(p.oid::text,pg_catalog.jsonb_build_array(p.proowner,p.proacl::text))::text from pg_catalog.pg_proc p where p.oid in (pg_catalog.to_regprocedure('public.open_session(uuid,date)'),pg_catalog.to_regprocedure('public.open_session_special(uuid,date,time without time zone,text)'),pg_catalog.to_regprocedure('public.parent_calendar(uuid,date,date)'),pg_catalog.to_regprocedure('public.player_training_history(uuid,date,date)')))
  then raise exception '0366 legacy definitions or metadata drifted' using errcode='55000'; end if;
end $legacy0366_post$;

commit;
