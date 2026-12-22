-- Rollback 0366 (#1020): restore the released 0353 parent calendar and previous session/history RPCs.
-- Revert web first. Once moves or their audit entries exist, retain the schema and fix forward.
begin;
lock table public.sessions, public.session_move_log in access exclusive mode;
do $calendar_rollback$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.parent_calendar(uuid,date,date)')
      and p.prosecdef and p.provolatile = 's'
      and p.proconfig = array['search_path=""']
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10))) = '9d4c65937747bf053827866afb2f51f4'
  ) then
    raise exception 'parent_calendar does not match migration 0366';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.player_training_history(uuid,date,date)')
      and p.prosecdef and p.provolatile = 's'
      and p.proconfig = array['search_path=""']
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10))) = '4dff6b9aee96d5f6880e1abaabd48d8c'
  ) then
    raise exception 'player_training_history does not match migration 0366';
  end if;
  if not exists (select from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.session_special_delete(uuid,uuid,text,boolean)') and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='v' and not p.proretset and not p.proisstrict
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.pronargdefaults=0 and p.proargnames=array['s','g','expected_source_key','notify']
      and p.proconfig=array['search_path=""'] and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.coach_today_schedule(text)'))
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='f3828a84a54c7ffc1d4c4949696bbbb2'
      and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='session_special_delete')=1
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute') and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))))
     or not exists (select from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.session_move_relink(uuid,uuid,text,date,boolean)') and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='v' and not p.proretset and not p.proisstrict
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.pronargdefaults=0 and p.proargnames=array['s','g','expected_source_key','from_day','notify']
      and p.proconfig=array['search_path=""'] and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.coach_today_schedule(text)'))
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='6227aacde6777c610ab9c070c9bcb39c'
      and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='session_move_relink')=1
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute') and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))) then
    raise exception '0366 special-session mutation RPC drift';
  end if;
  if exists (select 1 from public.sessions where moved_from is not null)
     or exists (select 1 from public.session_move_log) then
    raise exception '0366 rollback would discard session move history; fix forward';
  end if;
  if exists (
    select from pg_catalog.pg_proc p
    where p.oid=pg_catalog.to_regprocedure('public.training_day_start(uuid,date)')
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='c183b03a0fda67cc6046fd6f50040a8e'
  ) then
    raise exception 'rollback 0404 before 0366';
  end if;
end
$calendar_rollback$;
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

do $legacy0366_pre$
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
  )) then raise exception '0366 requires exact legacy definitions, owner and ACL' using errcode='55000'; end if;
  perform pg_catalog.set_config('kicksapp.legacy0366_metadata',(select pg_catalog.jsonb_object_agg(p.oid::text,pg_catalog.jsonb_build_array(p.proowner,p.proacl::text))::text from pg_catalog.pg_proc p where p.oid in (pg_catalog.to_regprocedure('public.open_session(uuid,date)'),pg_catalog.to_regprocedure('public.open_session_special(uuid,date,time without time zone,text)'),pg_catalog.to_regprocedure('public.parent_calendar(uuid,date,date)'),pg_catalog.to_regprocedure('public.player_training_history(uuid,date,date)'))),true);
end $legacy0366_pre$;
drop function if exists public.coach_today_schedule(text);
drop function if exists public.session_special_open(uuid, date, time, text, date);
drop function if exists public.session_move_candidates(uuid, date);
drop function if exists public.session_move_plan(uuid, date, time, date, boolean);
drop function if exists public.session_special_delete(uuid, uuid, text, boolean);
drop function if exists public.session_move_relink(uuid, uuid, text, date, boolean);
drop trigger if exists attendance_special_not_future on public.attendance;
drop function if exists public.attendance_special_not_future();
CREATE OR REPLACE FUNCTION public.open_session(g uuid, d date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $rbfn$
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
end $rbfn$

;
CREATE OR REPLACE FUNCTION public.open_session_special(g uuid, d date, t time without time zone, cls text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $rbfn$
declare sid uuid; key text;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if cls not in ('moved', 'unscheduled') then raise exception 'invalid class' using errcode = '22023'; end if;
  if d is null or t is null then raise exception 'date and time required' using errcode = '22023'; end if;
  if d > tbilisi_day(now()) then raise exception 'date in the future'; end if;
  if not exists (select 1 from groups where id = g) then raise exception 'group not found' using errcode = 'P0002'; end if;
  key := 'ATT|' || d || '|' || cls || '|' || to_char(t, 'HH24MI');
  insert into sessions (group_id, starts_at, kind, source_key, class)
    values (g, (d + t) at time zone 'Asia/Tbilisi', 'training', key, cls)
    on conflict (group_id, source_key) do nothing;
  select id into sid from sessions where group_id = g and source_key = key;
  return sid;
end $rbfn$

;
ALTER FUNCTION public.parent_calendar(uuid,date,date) SET search_path TO public;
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
    -- #parent-calendar-invited: действующее приглашение именно этого ребёнка, а не совпадение команды с группой
    left join match_invitations inv on inv.match_id = m.id and inv.player_id = p_player and inv.club_id = m.club_id and inv.status = 'invited'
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
          -- #1019: подтверждённый отдельный негрупповой слот не скрывает отмену группового.
          and not (
            c.cancelled is true and ws.kind = 'Групповая'
            and tl.starts_at is not null and tl.starts_at <> ws.starts_at
            and tl.kind in ('Индивидуальная', 'Вратарская')
            and exists (
              select 1 from weekly_schedule other
              where other.group_id = ws.group_id and other.weekday = ws.weekday
                and other.id <> ws.id and other.kind = tl.kind and other.starts_at = tl.starts_at
            )
          )
      )
  ) e
  order by e.event_date, e.event_time nulls last, e.event_type, e.event_id;
end;
$pcfn$;
ALTER FUNCTION public.player_training_history(uuid,date,date) SET search_path TO public;
CREATE OR REPLACE FUNCTION public.player_training_history(p uuid, p_from date, p_to date)
 RETURNS TABLE(day date, starts_at time without time zone, kind text, title text, group_name text, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $rbfn$
declare
  pl players;
  t_to date;
  first_mark date;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if pl.id is null or not (is_admin() or is_coach_of_player(p) or is_guardian_of(p) or is_self_player(p)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'bad period' using errcode = '22023'; end if;
  if p_to - p_from > 400 then raise exception 'period too large' using errcode = '22023'; end if;
  t_to := least(p_to, tbilisi_day(now()));

  -- Первая отметка игрока: на групповом занятии или разовом посещении
  select min(d) into first_mark from (
    select min(tbilisi_day(s.starts_at)) d from attendance a join sessions s on s.id = a.session_id where a.player_id = p
    union all
    select min(tbilisi_day(s.starts_at)) from session_guests g join sessions s on s.id = g.session_id where g.player_id = p
  ) x;

  return query
  select e.day, e.starts_at, e.kind, e.title, e.group_name, e.status
  from (
    -- групповые занятия с отметкой игрока (любая группа)
    select tbilisi_day(s.starts_at) as day, (s.starts_at at time zone 'Asia/Tbilisi')::time as starts_at, 'group'::text as kind,
           'Групповая тренировка'::text as title, gr.name::text as group_name, a.status::text as status
    from attendance a
    join sessions s on s.id = a.session_id
    join groups gr on gr.id = s.group_id
    where a.player_id = p and tbilisi_day(s.starts_at) between p_from and t_to

    union all

    -- проведённые занятия группы игрока на дату, где его не отметили
    select tbilisi_day(s.starts_at), (s.starts_at at time zone 'Asia/Tbilisi')::time, 'group', 'Групповая тренировка', gr.name::text, 'unmarked'
    from sessions s
    join groups gr on gr.id = s.group_id
    where first_mark is not null
      and tbilisi_day(s.starts_at) between greatest(p_from, first_mark) and t_to
      and (pl.ends_on is null or tbilisi_day(s.starts_at) <= pl.ends_on)
      and s.group_id = points_group_at(p, tbilisi_day(s.starts_at))
      and exists (select 1 from attendance x where x.session_id = s.id and x.status = 'present')
      and not exists (select 1 from attendance x where x.session_id = s.id and x.player_id = p)
      and not exists (select 1 from session_guests x where x.session_id = s.id and x.player_id = p)
      and coalesce((select l.status from player_status_log l
                     where l.player_id = p and l.on_date <= tbilisi_day(s.starts_at)
                     order by l.on_date desc, l.created_at desc limit 1), 'active') = 'active'

    union all

    -- разовое посещение тренировки другой группы (0178)
    select tbilisi_day(s.starts_at), (s.starts_at at time zone 'Asia/Tbilisi')::time, 'guest', ('Доп. посещение: ' || gr.name)::text, gr.name::text, 'present'
    from session_guests g
    join sessions s on s.id = g.session_id
    join groups gr on gr.id = s.group_id
    where g.player_id = p and tbilisi_day(s.starts_at) between p_from and t_to

    union all

    -- индивидуальные и вратарские: только записи этого игрока (starts_at — местное время клуба)
    select i.starts_at::date, i.starts_at::time,
           case when i.goalkeepers then 'goalkeeper' else 'individual' end,
           (case when i.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end
             || case when nullif(btrim(i.topic), '') is not null then ': ' || btrim(i.topic) else '' end)::text,
           null::text,
           case when b.attended then 'present' when b.attended is false then 'absent' else 'unmarked' end
    from individual_bookings b
    join individual_sessions i on i.id = b.session_id
    where b.player_id = p and i.club_id = pl.club_id and i.starts_at::date between p_from and t_to

    union all

    -- дополнительные: только записи этого игрока, без отменённых занятий
    select x.starts_on, x.starts_time, 'extra', 'Дополнительная тренировка', null::text,
           case when b.attended then 'present' when b.attended is false then 'absent' else 'unmarked' end
    from extra_bookings b
    join extra_sessions x on x.id = b.session_id
    where b.player_id = p and x.club_id = pl.club_id and x.cancelled_at is null and x.starts_on between p_from and t_to
  ) e
  order by e.day desc, e.starts_at desc nulls last, e.kind;
end $rbfn$

;
drop function if exists public.session_class_title(text, date);
drop function if exists public.smv_notify(uuid, date, text);
drop function if exists public.smv_text(text, text, date, time, date, time, date, time);
drop function if exists public.smv_create(uuid, date, time, date);
drop function if exists public.smv_take_original(uuid, date, date, uuid);
drop function if exists public.smv_slot(uuid, date);
drop table if exists public.session_move_log;
revoke execute on function public.open_session(uuid, date) from public, anon;
grant execute on function public.open_session(uuid, date) to authenticated;
revoke execute on function public.open_session_special(uuid, date, time, text) from public, anon;
grant execute on function public.open_session_special(uuid, date, time, text) to authenticated;
revoke execute on function public.parent_calendar(uuid, date, date) from public, anon;
grant execute on function public.parent_calendar(uuid, date, date) to authenticated;
revoke execute on function public.player_training_history(uuid, date, date) from public, anon;
grant execute on function public.player_training_history(uuid, date, date) to authenticated;
drop index if exists public.sessions_moved_from_unique;
alter table public.sessions drop constraint if exists sessions_moved_from_class;
alter table public.sessions drop column if exists moved_from;
do $legacy0366_post$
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
  ))
    or pg_catalog.current_setting('kicksapp.legacy0366_metadata',true) is distinct from (select pg_catalog.jsonb_object_agg(p.oid::text,pg_catalog.jsonb_build_array(p.proowner,p.proacl::text))::text from pg_catalog.pg_proc p where p.oid in (pg_catalog.to_regprocedure('public.open_session(uuid,date)'),pg_catalog.to_regprocedure('public.open_session_special(uuid,date,time without time zone,text)'),pg_catalog.to_regprocedure('public.parent_calendar(uuid,date,date)'),pg_catalog.to_regprocedure('public.player_training_history(uuid,date,date)')))
  then raise exception '0366 legacy definitions or metadata drifted' using errcode='55000'; end if;
end $legacy0366_post$;

commit;
