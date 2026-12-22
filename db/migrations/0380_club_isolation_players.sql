-- 0380 #1236 этап 3з: игроки, группы, отметки, журнал тренировок, запросы родителей и приглашения на матч сверяют клуб
-- (docs/CLUB_ISOLATION_PLAYERS_ACCEPTANCE.md, И1–И10).
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0379) и дополнены только
-- проверкой клуба (строки «0380:» через assert_my_club из 0376, после прежней проверки роли), фильтром списков по клубу
-- и клубом новых статей; is_match_staff: администратор только своего клуба (is_admin_of из 0363).
-- Откат: db/ops/rollback-0380-club-isolation-players.sql. Требует 0363 (is_admin_of, club_of_*) и 0376 (assert_my_club).
-- Тела не проверяются при создании: проверка preflight на неполной базе применяет 0380 без части предыдущих миграций.
set check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.player_photo_get(p uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare u uuid := current_user_id(); parent boolean; b bytea;
begin
  parent := u is not null and is_guardian_of(p) and parent_access_ok(u, p);
  if u is null or not (parent or is_self_player(p) or is_admin() or is_coach_of_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not (public.is_guardian_of(p) or public.is_self_player(p)) then  -- 0380: родитель и сам игрок — по ребёнку, остальные — только свой клуб
    perform public.assert_my_club(public.club_of_player(p));
  end if;
  select image into b from player_photos where player_id = p;
  return jsonb_build_object('photo', case when b is null then null else translate(encode(b, 'base64'), E'\n', '') end, 'can_edit', parent);
end $function$;

CREATE OR REPLACE FUNCTION public.booking_conflicts(k text, s uuid, p uuid)
 RETURNS TABLE(kind text, label text, starts_at timestamp without time zone, ends_at timestamp without time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a_s timestamp; a_e timestamp; gid uuid;
begin
  if current_user_id() is null or not (is_admin() or is_guardian_of(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not (public.is_guardian_of(p) or public.is_self_player(p)) then  -- 0380: родитель и сам игрок — по ребёнку, остальные — только свой клуб
    perform public.assert_my_club(public.club_of_player(p));
  end if;
  if k = 'extra' then
    select e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'), case when e.ends_time is not null then e.starts_on::timestamp + e.ends_time end into a_s, a_e from extra_sessions e where e.id = s;
  else
    select i.starts_at, i.ends_at into a_s, a_e from individual_sessions i where i.id = s;
  end if;
  if a_s is null then return; end if;
  a_e := greatest(coalesce(a_e, a_s), a_s + interval '1 minute');
  select group_id into gid from players where id = p;
  return query
  select x.kind, x.label, x.s, x.e from (
    select case when i.goalkeepers then 'goalkeeper' else 'individual' end as kind,
           case when i.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end as label, i.starts_at as s, i.ends_at as e
      from individual_bookings b join individual_sessions i on i.id = b.session_id where b.player_id = p and i.id <> s
    union all
    select 'extra', 'Дополнительная тренировка', e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'), case when e.ends_time is not null then e.starts_on::timestamp + e.ends_time end
      from extra_bookings b join extra_sessions e on e.id = b.session_id where b.player_id = p and e.id <> s and e.cancelled_at is null
    union all
    select 'training', 'Тренировка группы', (t.starts_at at time zone 'Asia/Tbilisi'), null::timestamp
      from sessions t where gid is not null and t.group_id = gid and t.kind = 'training'
       and (t.starts_at at time zone 'Asia/Tbilisi') >= a_s - interval '1 day' and (t.starts_at at time zone 'Asia/Tbilisi') <= a_e + interval '1 day'
    union all
    select 'match', 'Матч: ' || m.team || coalesce(' — ' || m.opponent, ''), (m.starts_at at time zone 'Asia/Tbilisi'), null::timestamp
      from match_invitations mi join matches m on m.id = mi.match_id
     where mi.player_id = p and mi.status = 'invited' and mi.response is distinct from 'no' and m.starts_at is not null and m.lifecycle_status = 'published'
  ) x
  where x.s < a_e and a_s < greatest(coalesce(x.e, x.s), x.s + interval '1 minute')
  order by x.s;
end $function$;

CREATE OR REPLACE FUNCTION public.points_manual_status(p uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl players; day date := tbilisi_day(now()); rv points_rule_versions; mon date; v jsonb; rem jsonb := '{}'::jsonb; k text; used int; lim int; total int; cap int;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if pl.id is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if not (is_admin() or is_coach_of_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(public.club_of_player(p));  -- 0380: строка своего клуба
  rv := points_rules_for(pl.club_id, day);
  if rv.id is null or not coalesce((rv.params #>> '{enabled,manual}')::boolean, false) then
    return jsonb_build_object('active', false);
  end if;
  mon := day - (extract(day from day)::int - 1);
  cap := (rv.params #>> '{manual,month_cap}')::int;
  select coalesce(sum(points), 0) into total from points_ledger
    where player_id = p and source_type = 'manual' and status = 'active' and month = mon;
  for v in select * from jsonb_array_elements(rv.params #> '{manual,values}') loop
    k := v #>> '{}';
    lim := coalesce((rv.params #>> array['manual', 'limits', k])::int, 0);
    select count(*) into used from points_ledger
      where player_id = p and source_type = 'manual' and status = 'active' and month = mon and points = k::int;
    rem := rem || jsonb_build_object(k, greatest(lim - used, 0));
  end loop;
  return jsonb_build_object('active', true, 'remaining', rem, 'month_total', total, 'month_cap', cap);
end $function$;

CREATE OR REPLACE FUNCTION public.points_manual_award(p uuid, pts integer, note text, req uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl players; day date := tbilisi_day(now()); rv points_rule_versions; mon date; txt text := trim(coalesce(note, ''));
        lim int; used int; total int; cap int; existing points_ledger; new_id uuid;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if pl.id is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if not (is_admin() or is_coach_of_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(public.club_of_player(p));  -- 0380: строка своего клуба
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  if txt = '' then raise exception 'note required' using errcode = '22023'; end if;
  if char_length(txt) > 200 then raise exception 'note too long' using errcode = '22023'; end if;

  -- повтор той же заявки: возвращаем прежнюю запись, лимит заново не считаем
  select * into existing from points_ledger
    where source_type = 'manual' and source_id = req and player_id = p and reason_code = 'manual' order by created_at desc limit 1;
  if existing.id is not null then return existing.id; end if;
  if exists (select 1 from points_ledger where source_type = 'manual' and source_id = req) then
    raise exception 'request id already used' using errcode = '22023';
  end if;

  rv := points_rules_for(pl.club_id, day);
  if rv.id is null or not coalesce((rv.params #>> '{enabled,manual}')::boolean, false) then
    raise exception 'points rules not active' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(rv.params #> '{manual,values}') x where (x #>> '{}')::int = pts) then
    raise exception 'points value not allowed' using errcode = '22023';
  end if;

  mon := day - (extract(day from day)::int - 1);
  perform pg_advisory_xact_lock(hashtext('points_manual:' || p::text || ':' || mon::text));
  lim := coalesce((rv.params #>> array['manual', 'limits', pts::text])::int, 0);
  select count(*) into used from points_ledger
    where player_id = p and source_type = 'manual' and status = 'active' and month = mon and points = pts;
  if used >= lim then raise exception 'monthly limit reached for this value' using errcode = '22023'; end if;
  cap := (rv.params #>> '{manual,month_cap}')::int;
  select coalesce(sum(points), 0) into total from points_ledger
    where player_id = p and source_type = 'manual' and status = 'active' and month = mon;
  if total + pts > cap then raise exception 'monthly cap reached' using errcode = '22023'; end if;

  perform points_ledger_apply(pl.club_id, 'manual', req, jsonb_build_array(jsonb_build_object(
    'player_id', p, 'group_id', points_group_at(p, day), 'event_date', day, 'reason_code', 'manual', 'points', pts,
    'components', jsonb_build_object('note', txt, 'author_id', current_user_id()), 'rule_version_id', rv.id)), 'manual_award');
  select id into new_id from points_ledger where source_type = 'manual' and source_id = req and status = 'active' and player_id = p;
  return new_id;
end $function$;

CREATE OR REPLACE FUNCTION public.points_series_info(p uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl players; rv points_rule_versions; r record; cur int := 0; rec int := 0; runs jsonb := '[]'::jsonb;
        run_len int := 0; run_from date; run_to date; run_group uuid; last_break date; nxt jsonb; t jsonb;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if pl.id is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if not (is_admin() or is_coach_of_player(p) or is_guardian_of(p) or is_self_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not (public.is_guardian_of(p) or public.is_self_player(p)) then  -- 0380: родитель и сам игрок — по ребёнку, остальные — только свой клуб
    perform public.assert_my_club(public.club_of_player(p));
  end if;
  for r in select * from points_series_scan(p) loop
    if r.status = 'present' then
      if run_len = 0 then run_from := r.day; run_group := r.group_id; end if;
      if run_len > 0 and run_group is distinct from r.group_id then
        runs := runs || jsonb_build_array(jsonb_build_object('length', run_len, 'from', run_from, 'to', run_to, 'group_id', run_group));
        run_len := 0; run_from := r.day; run_group := r.group_id;
      end if;
      run_len := run_len + 1; run_to := r.day; cur := r.streak;
      rec := greatest(rec, r.streak);
    else
      if run_len > 0 then
        runs := runs || jsonb_build_array(jsonb_build_object('length', run_len, 'from', run_from, 'to', run_to, 'group_id', run_group));
      end if;
      run_len := 0; cur := 0; last_break := r.day;
    end if;
  end loop;
  -- серия оборвалась сменой группы без пропуска: прежнюю закрываем, когда в новой группе пошла новая (учтено выше); текущая серия остаётся открытой
  -- до вступления правил показываем рубежи первой версии, чтобы экран мог объяснить, что будет
  rv := points_rules_for(pl.club_id, tbilisi_day(now()));
  if rv.id is null then
    select * into rv from points_rule_versions v where v.club_id = pl.club_id order by v.effective_from limit 1;
  end if;
  if rv.id is not null then
    for t in select * from jsonb_array_elements(rv.params #> '{series,thresholds}') loop
      if (t ->> 'count')::int > cur and (nxt is null) then nxt := t; end if;
    end loop;
  end if;
  return jsonb_build_object(
    'current', cur, 'record', rec,
    'current_from', case when run_len > 0 then run_from end,
    'last_break', case when cur = 0 then last_break end,
    'next_threshold', nxt ->> 'count', 'next_bonus', nxt ->> 'bonus',
    'remaining', case when nxt is not null then (nxt ->> 'count')::int - cur end,
    'finished_runs', runs);
end $function$;

CREATE OR REPLACE FUNCTION public.points_group_benchmark(p uuid, ym date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl players; m0 date; m1 date; rv points_rule_versions; minsz int; g record; size int; avg numeric; mx int; plc int; personal int; mine int;
        groups jsonb := '[]'::jsonb; st text;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if pl.id is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if not (is_admin() or is_coach_of_player(p) or is_guardian_of(p) or is_self_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not (public.is_guardian_of(p) or public.is_self_player(p)) then  -- 0380: родитель и сам игрок — по ребёнку, остальные — только свой клуб
    perform public.assert_my_club(public.club_of_player(p));
  end if;
  if ym is null then raise exception 'month required' using errcode = '22023'; end if;
  m0 := ym - (extract(day from ym)::int - 1);
  m1 := (m0 + interval '1 month')::date;

  select coalesce(sum(l.points), 0) into personal from points_ledger l
    where l.player_id = p and l.status = 'active' and l.month = m0;

  rv := points_rules_for(pl.club_id, least(m1 - 1, tbilisi_day(now())));
  if rv.id is null then select * into rv from points_rule_versions v where v.club_id = pl.club_id order by v.effective_from limit 1; end if;
  minsz := coalesce((rv.params #>> '{group_benchmark,min_size}')::int, 5);

  for g in
    select l.group_id as gid, sum(l.points)::int as pts from points_ledger l
      where l.player_id = p and l.status = 'active' and l.month = m0
      group by l.group_id order by l.group_id nulls last
  loop
    st := 'ok'; avg := null; mx := null; plc := null;
    if g.gid is null then
      st := 'no_data';
    elsif rv.id is null or not coalesce((rv.params #>> '{enabled,benchmark}')::boolean, false) then
      st := 'off';
    else
      -- игроки группы в месяце: по истории групп, без ушедших до начала месяца
      with members as (
        select distinct h.player_id from player_group_history h join players x on x.id = h.player_id
         where h.group_id = g.gid and h.valid_from < m1 and (h.valid_to is null or h.valid_to > m0)
           and (x.ends_on is null or x.ends_on >= m0)
        union
        select l.player_id from points_ledger l where l.group_id = g.gid and l.status = 'active' and l.month = m0
      ), sums as (
        select m.player_id, coalesce(sum(l.points), 0)::int as pts
          from members m left join points_ledger l
            on l.player_id = m.player_id and l.group_id = g.gid and l.status = 'active' and l.month = m0
         group by m.player_id
      )
      select count(*)::int, round(avg(pts)::numeric, 1), max(pts), (count(*) filter (where pts > g.pts) + 1)::int into size, avg, mx, plc from sums;
      if size < minsz then st := 'insufficient'; avg := null; mx := null; plc := null; end if;
    end if;
    groups := groups || jsonb_build_array(jsonb_build_object(
      'group_id', g.gid, 'group_name', (select name from groups where id = g.gid), 'personal', g.pts,
      'status', st, 'avg', avg, 'max', mx, 'place', plc));
  end loop;

  return jsonb_build_object('month', m0, 'personal_total', personal, 'groups', groups);
end $function$;

CREATE OR REPLACE FUNCTION public.player_training_history(p uuid, p_from date, p_to date)
 RETURNS TABLE(day date, starts_at time without time zone, kind text, title text, group_name text, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if not (public.is_guardian_of(p) or public.is_self_player(p)) then  -- 0380: родитель и сам игрок — по ребёнку, остальные — только свой клуб
    perform public.assert_my_club(public.club_of_player(p));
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
end $function$;

CREATE OR REPLACE FUNCTION public.group_parents(g uuid)
 RETURNS TABLE(player_id uuid, player_name text, parent_name text, telegram_id bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_coach_of_group(g)) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(public.club_of_group(g));  -- 0380: строка своего клуба
  return query
    select pl.id, pl.full_name, u.display_name, u.telegram_id
    from players pl
    join player_guardians pg on pg.player_id = pl.id and parent_access_ok(pg.user_id, pg.player_id)
    join users u on u.id = pg.user_id
    where pl.group_id = g and pl.status = 'active'
      -- контакты: по версии собственного обязательного согласия родителя (новая модель) или по прежней версии связи
      and case when consent_new_model_for(pg.user_id, pg.player_id)
            then exists (select 1 from parental_consents pc join consent_doc_versions v on v.id = pc.version_id
                          where pc.parent_user_id = pg.user_id and pc.player_id = pg.player_id
                            and pc.consent_type = 'data_processing' and pc.status = 'granted' and v.coach_contacts)
            else exists (select 1 from consent_versions cv where cv.version = pg.consent_version and cv.coach_contacts) end
    order by pl.full_name, u.display_name;
end $function$;

CREATE OR REPLACE FUNCTION public.group_roster_on_date(g uuid, d date)
 RETURNS TABLE(id uuid, full_name text, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(public.club_of_group(g));  -- 0380: строка своего клуба
  if g is null or d is null then raise exception 'group and date required' using errcode = '22023'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name, p.status
  from public.players p
  where public.points_group_at(p.id, d) = g
    and (public.player_added_day(p.id) is null or d >= public.player_added_day(p.id))
  union
  select p.id, p.full_name, p.status
  from public.attendance a
  join public.sessions s on s.id = a.session_id and s.group_id = g and public.tbilisi_day(s.starts_at) = d
  join public.players p on p.id = a.player_id
  order by 2;
end $function$;

CREATE OR REPLACE FUNCTION public.mark_attendance(s uuid, marks jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare sess public.sessions; m jsonb; pid uuid; st text; rl public.rules; day date; club uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into sess from public.sessions where id = s;
  if sess.id is null then raise exception 'session not found'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club((select gx.club_id from public.sessions sx join public.groups gx on gx.id = sx.group_id where sx.id = s));  -- 0380: строка своего клуба
  if not public.roster_access_ok(sess.group_id) then raise exception 'forbidden' using errcode = '42501'; end if; -- группа своего клуба (0253)
  if jsonb_typeof(marks) <> 'array' then raise exception 'marks must be an array'; end if;
  day := public.tbilisi_day(sess.starts_at);
  select club_id into club from public.groups where id = sess.group_id;
  select * into rl from public.rules
   where club_id = club and code = 'attendance_present' and active_from <= day and (active_to is null or active_to >= day)
   order by version desc limit 1;
  if rl.id is null then raise exception 'rule attendance_present not found'; end if;

  for m in select * from jsonb_array_elements(marks) loop
    pid := (m->>'player_id')::uuid;
    st := m->>'status';
    -- Older clients send the entire roster, including unchanged historical marks.
    if st = 'excused' and exists (
      select 1 from public.attendance a where a.session_id = s and a.player_id = pid and a.status = 'excused'
    ) then continue; end if;
    if st is null or st not in ('present', 'absent') then raise exception 'invalid status'; end if;
    -- новая отметка: игрок в группе занятия на этот день и уже вступил; правка уже сохранённой отметки разрешена всегда
    if not exists (select 1 from public.attendance x where x.session_id = s and x.player_id = pid) then
      if public.points_group_at(pid, day) is distinct from sess.group_id then raise exception 'player not in group'; end if;
      if public.player_added_day(pid) is not null and day < public.player_added_day(pid) then raise exception 'player not joined yet' using errcode = '22023'; end if;
    end if;
    insert into public.attendance (session_id, player_id, status, marked_by, marked_at)
      values (s, pid, st, public.current_user_id(), now())
      on conflict (session_id, player_id) do update set status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at;
    if st = 'present' then
      if rl.points <> 0 then
        insert into public.point_events (player_id, rule_id, points, source_type, source_id, occurred_on, explanation)
          values (pid, rl.id, rl.points, 'session', s, day, rl.explanation)
          on conflict (player_id, rule_id, source_type, source_id) do nothing;
      end if;
    else
      delete from public.point_events where player_id = pid and rule_id = rl.id and source_type = 'session' and source_id = s;
    end if;
  end loop;

  -- с даты вступления правил баллов должны быть отмечены все игроки группы, которые были активны в дату занятия
  -- (как на экране «Занятия»); игроки, вступившие или вернувшиеся позже, не требуются; при ошибке сохранение откатывается
  if (public.points_rules_for(club, day)).id is not null and exists (
       select 1 from public.players p where public.points_group_at(p.id, day) is not distinct from sess.group_id and public.points_player_on_roster(p.id, day)
          and not exists (select 1 from public.attendance a where a.session_id = s and a.player_id = p.id)) then
    raise exception 'roster incomplete' using errcode = '22023';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.waitlist_session(s uuid)
 RETURNS TABLE(pos integer, player_id uuid, name text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(coalesce(public.club_of_ind_session(s), public.club_of_extra_session(s)));  -- 0380: строка своего клуба
  return query select (row_number() over (order by w.created_at, w.id))::int, w.player_id, pl.full_name, w.created_at
    from booking_waitlist w join players pl on pl.id = w.player_id where w.session_id = s order by 1;
end $function$;

CREATE OR REPLACE FUNCTION public.tl_set_held(i uuid, is_held boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club((select x.club_id from public.training_log x where x.id = i));  -- 0380: строка своего клуба
  perform tl_assert_admin();
  update training_log set held = coalesce(is_held, false) where id = i;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.tl_replace_coach(i uuid, new_coach text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.training_log;
begin
  perform public.assert_my_club((select x.club_id from public.training_log x where x.id = i));  -- 0380: строка своего клуба
  perform public.tl_assert_admin();
  if nullif(trim(new_coach), '') is null then raise exception 'fields required' using errcode = '22023'; end if;
  select * into r from public.training_log where id = i;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.training_log where club_id = r.club_id and held_on = r.held_on and group_label = r.group_label and starts_at is not distinct from r.starts_at and coach = trim(new_coach) and id <> i) then
    raise exception 'coach already in' using errcode = '23505';
  end if;
  update public.training_log set coach = trim(new_coach) where id = i;
end $function$;

CREATE OR REPLACE FUNCTION public.points_manual_cancel(entry uuid, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e points_ledger; txt text := trim(coalesce(reason, ''));
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into e from points_ledger where id = entry and source_type = 'manual';
  if e.id is null then raise exception 'entry not found' using errcode = 'P0002'; end if;
  if not (is_admin() or is_coach_of_player(e.player_id)) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(public.club_of_points_ledger(entry));  -- 0380: строка своего клуба
  if txt = '' then raise exception 'reason required' using errcode = '22023'; end if;
  if char_length(txt) > 200 then raise exception 'reason too long' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('points_manual:' || e.player_id::text || ':' || e.month::text));
  if e.status <> 'active' then return; end if;
  perform points_ledger_apply(e.club_id, 'manual', e.source_id, '[]'::jsonb, txt);
end $function$;

CREATE OR REPLACE FUNCTION public.reject_data_request(r uuid, why text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club((select public.club_of_user(x.user_id) from public.data_requests x where x.id = r));  -- 0380: строка своего клуба
  update data_requests set status = 'rejected', handled_by = current_user_id(), handled_at = now(), note = nullif(trim(coalesce(why, '')), '')
   where id = r and status = 'open';
  if not found then raise exception 'request not found or already handled'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.erase_parent(r uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare req data_requests; links int; reqs int;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club((select public.club_of_user(x.user_id) from public.data_requests x where x.id = r));  -- 0380: строка своего клуба
  select * into req from data_requests where id = r and status = 'open';
  if req.id is null then raise exception 'request not found or already handled'; end if;
  if exists (select 1 from users where id = req.user_id and is_admin) or exists (select 1 from coach_groups where user_id = req.user_id) then
    raise exception 'user is admin or coach';
  end if;
  delete from player_guardians where user_id = req.user_id; get diagnostics links = row_count;
  delete from link_requests where user_id = req.user_id; get diagnostics reqs = row_count;
  update users set display_name = null where id = req.user_id;
  update data_requests set status = 'done', handled_by = current_user_id(), handled_at = now() where id = r;
  insert into audit_log (actor_id, action, entity, entity_id, after)
    values (current_user_id(), 'erase_parent', 'users', req.user_id, jsonb_build_object('guardian_links', links, 'link_requests', reqs));
end $function$;

CREATE OR REPLACE FUNCTION public.decide_link(r uuid, approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare req link_requests; created boolean; c record; pclub uuid; uclub uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club((select public.club_of_player(x.player_id) from public.link_requests x where x.id = r));  -- 0380: строка своего клуба
  perform pg_advisory_xact_lock_shared(hashtext('parental_consent_model'));
  if approve then
    select * into req from link_requests where id = r and status = 'pending';
    if req.id is not null then
      -- блокируем ребёнка, чтобы два одновременных подтверждения не обошли потолок
      select club_id into pclub from players where id = req.player_id for update;
      select club_id into uclub from users where id = req.user_id;
      if uclub is not null and pclub is distinct from uclub then raise exception 'club mismatch' using errcode = '42501'; end if;
      if (select count(*) from player_guardians where player_id = req.player_id and user_id <> req.user_id and parent_access_ok(user_id, player_id)) >= 4 then
        raise exception 'guardian limit reached' using errcode = '54000';
      end if;
    end if;
  end if;
  update link_requests
     set status = case when approve then 'approved' else 'rejected' end, decided_at = now(), decided_by = current_user_id()
   where id = r and status = 'pending'
   returning * into req;
  if req.id is null then raise exception 'request not found or already decided'; end if;
  if approve then
    insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
      values (req.player_id, req.user_id, coalesce(req.consent_version, 'link-request-v0'), coalesce(req.consent_given_at, now()))
      on conflict (player_id, user_id) do update
        -- родитель на новой модели: прежние поля существующей связи не трогаем (согласие принимает сам); иначе как раньше
        set consent_revoked_at = case when consent_new_model_for(excluded.user_id, excluded.player_id) then player_guardians.consent_revoked_at else null end,
            consent_version = case when consent_new_model_for(excluded.user_id, excluded.player_id) then player_guardians.consent_version else excluded.consent_version end,
            consent_given_at = case when consent_new_model_for(excluded.user_id, excluded.player_id) then player_guardians.consent_given_at else excluded.consent_given_at end
      returning (xmax = 0) into created;
    if created then
      for c in select consent_type from parental_consents
                where parent_user_id = req.user_id and player_id = req.player_id and status = 'granted' order by consent_type loop
        perform consent_record(req.user_id, req.player_id, c.consent_type, 'revoked', null, 'system', current_user_id());
      end loop;
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.first_wave_remove(d text, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(public.club_of_player(p));  -- 0380: строка своего клуба
  delete from first_wave_children where direction = d and player_id = p;
  delete from notification_prefs np
   where np.direction = d and np.source = 'admin'
     and np.user_id in (select g.user_id from player_guardians g where g.player_id = p)
     and not exists (select 1 from first_wave_children f join player_guardians g2 on g2.player_id = f.player_id
                      where f.direction = d and g2.user_id = np.user_id and parent_access_ok(g2.user_id, g2.player_id));
end $function$;

CREATE OR REPLACE FUNCTION public.first_wave_add(dirs text[], pls uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d text; n int := 0; k int;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_my_club(px.club_id) from public.players px where px.id = any(pls);  -- 0380: только игроки своего клуба
  if coalesce(cardinality(dirs), 0) = 0 or coalesce(cardinality(pls), 0) = 0 then return 0; end if;
  foreach d in array dirs loop
    if d not in ('ind_sat', 'ind_sun', 'goalkeeper') then raise exception 'bad direction' using errcode = '22023'; end if;
    insert into first_wave_children (player_id, direction, added_by)
      select pl.id, d, current_user_id() from players pl where pl.id = any(pls) on conflict do nothing;
    insert into notification_prefs (user_id, direction, enabled, source)
      select distinct g.user_id, d, true, 'admin' from player_guardians g
       where g.player_id = any(pls) and parent_access_ok(g.user_id, g.player_id)
      on conflict (user_id, direction) do update set enabled = true, updated_at = now() where notification_prefs.source = 'admin';
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.booking_board()
 RETURNS TABLE(kind text, session_id uuid, starts_at timestamp without time zone, ends_at timestamp without time zone, title text, place text, capacity integer, amount numeric, booked jsonb, mine jsonb, eligible jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare now_local timestamp := now() at time zone 'Asia/Tbilisi';
begin
  if current_user_id() is null or not (is_admin() or booking_is_parent()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select case when s.goalkeepers then 'goalkeeper' else 'individual' end, s.id, s.starts_at, s.ends_at,
    coalesce(s.topic, case when s.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end), null::text,
    ind_session_cap(s.id), ind_price(s.club_id, s.starts_at::date),
    coalesce((select jsonb_agg(pl.full_name order by pl.full_name) from individual_bookings b join players pl on pl.id = b.player_id where b.session_id = s.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('player_id', b.player_id, 'name', pl.full_name, 'paid', b.paid, 'amount', b.amount) order by pl.full_name)
              from individual_bookings b join players pl on pl.id = b.player_id where b.session_id = s.id and is_guardian_of(b.player_id)), '[]'::jsonb),
    null::jsonb
  from individual_sessions s where (public.is_admin_of(s.club_id) or exists (select 1 from public.player_guardians gg join public.players gp on gp.id = gg.player_id where gg.user_id = public.current_user_id() and gp.club_id = s.club_id))  -- 0380: клуб администратора или клуб детей родителя
    and s.starts_at >= now_local and s.starts_at < now_local + interval '60 days'
  union all
  select 'extra', e.id, e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'),
    case when e.ends_time is not null then e.starts_on::timestamp + e.ends_time end, 'Дополнительная тренировка', e.place, extra_session_cap(e.id), e.amount,
    coalesce((select jsonb_agg(pl.full_name order by pl.full_name) from extra_bookings b join players pl on pl.id = b.player_id where b.session_id = e.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('player_id', b.player_id, 'name', pl.full_name, 'paid', b.paid, 'amount', coalesce(b.paid_amount, e.amount), 'waived', waived.player_id is not null) order by pl.full_name)
              from extra_bookings b join players pl on pl.id = b.player_id left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id where b.session_id = e.id and is_guardian_of(b.player_id)), '[]'::jsonb),
    case when not e.targeted then null::jsonb
         else coalesce((select jsonb_agg(g.player_id) from player_guardians g where g.user_id = current_user_id() and parent_access_ok(g.user_id, g.player_id) and extra_eligible(e.id, g.player_id)), '[]'::jsonb) end
  from extra_sessions e where (public.is_admin_of(e.club_id) or exists (select 1 from public.player_guardians gg join public.players gp on gp.id = gg.player_id where gg.user_id = public.current_user_id() and gp.club_id = e.club_id))  -- 0380: клуб администратора или клуб детей родителя
    and e.cancelled_at is null and e.starts_on >= now_local::date and e.starts_on < now_local::date + 60
    and (is_admin() or not e.targeted
         or exists (select 1 from extra_bookings b where b.session_id = e.id and is_guardian_of(b.player_id))
         or exists (select 1 from player_guardians g where g.user_id = current_user_id() and parent_access_ok(g.user_id, g.player_id) and extra_eligible(e.id, g.player_id)))
  order by 3, 1;
end $function$;

CREATE OR REPLACE FUNCTION public.trainer_attendance(p_from date, p_to date)
 RETURNS TABLE(held_on date, coach text, group_label text, kind text, starts_at time without time zone, ends_at time without time zone, location text, held boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if current_user_id() is null or not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'bad period' using errcode = '22023'; end if;
  if p_to - p_from > 400 then raise exception 'period too large' using errcode = '22023'; end if;
  return query
  select l.held_on, l.coach, l.group_label, l.kind, l.starts_at, l.ends_at, l.location, l.held
  from training_log l where l.club_id = public.my_club()  -- 0380: только свой клуб
    and l.held_on between p_from and p_to
  order by l.held_on desc, l.starts_at nulls last, l.coach;
end $function$;

CREATE OR REPLACE FUNCTION public.trainer_stats(p_from date, p_to date)
 RETURNS TABLE(coach text, trainings integer, hours numeric, as_coach integer, as_operator integer, parts integer, reg_pct integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare adm boolean;
begin
  if current_user_id() is null or not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'bad period' using errcode = '22023'; end if;
  if p_to - p_from > 400 then raise exception 'period too large' using errcode = '22023'; end if;
  adm := is_admin();
  return query
  with t as (
    select l.coach as n, count(*)::int as c, sum(coalesce(l.hours, 0)) as h
    from training_log l where l.club_id = public.my_club() and l.held and l.held_on between  -- 0380: только свой клуб
      p_from and p_to group by l.coach
  ), g as (
    select s.coach as n,
      count(*) filter (where s.role = 'Тренер')::int as ac,
      count(*) filter (where s.role = 'Оператор')::int as ao,
      count(*)::int as p,
      count(*) filter (where s.reg)::int as r
    from match_staff s join matches mt on mt.id = s.match_id
    where mt.club_id = public.my_club()  -- 0380: только свой клуб
      and mt.played_on between p_from and p_to group by s.coach
  )
  select coalesce(t.n, g.n), coalesce(t.c, 0), case when adm then round(coalesce(t.h, 0), 1) end,
    coalesce(g.ac, 0), coalesce(g.ao, 0), coalesce(g.p, 0),
    case when coalesce(g.p, 0) > 0 then round(g.r * 100.0 / g.p)::int end
  from t full join g on t.n = g.n
  order by 1;
end $function$;

CREATE OR REPLACE FUNCTION public.first_wave_list()
 RETURNS TABLE(player_id uuid, name text, direction text, parents integer, enabled integer, consent_missing boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select f.player_id, pl.full_name, f.direction,
         (select count(distinct g.user_id)::int from player_guardians g where g.player_id = f.player_id and parent_access_ok(g.user_id, g.player_id)),
         (select count(distinct g.user_id)::int from player_guardians g where g.player_id = f.player_id and parent_access_ok(g.user_id, g.player_id) and notify_direction_enabled(g.user_id, f.direction)),
         not exists (select 1 from player_guardians g where g.player_id = f.player_id and parent_access_ok(g.user_id, g.player_id))
    from first_wave_children f join players pl on pl.id = f.player_id
   where pl.club_id = public.my_club()  -- 0380: только свой клуб
   order by f.direction, pl.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.first_wave_friday(dry boolean DEFAULT true)
 RETURNS TABLE(direction text, recipients integer, sent boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d text; c uuid; pls uuid[]; ref uuid; n int; on_ boolean; head text; lbl text;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  foreach d in array array['ind_sat', 'ind_sun', 'goalkeeper'] loop
    ref := md5('first_wave_friday:' || d)::uuid;
    lbl := case d when 'ind_sat' then 'индивидуальные тренировки в субботу' when 'ind_sun' then 'индивидуальные тренировки в воскресенье' else 'вратарские тренировки' end;
    sent := false;
    recipients := 0;
    for c in select distinct pl.club_id from first_wave_children f join players pl on pl.id = f.player_id where f.direction = d and pl.club_id = public.my_club() loop  -- 0380: только свой клуб
      pls := array(select f.player_id from first_wave_children f join players pl on pl.id = f.player_id
                    where f.direction = d and pl.club_id = c and pl.status = 'active' and not first_wave_has_booking(f.player_id, d));
      select count(distinct g.user_id)::int into n from player_guardians g
       where g.player_id = any(pls) and parent_access_ok(g.user_id, g.player_id) and notify_direction_enabled(g.user_id, d)
         and not exists (select 1 from booking_notice_log l where l.kind = 'first_wave_friday' and l.ref_id = ref and l.user_id = g.user_id);
      recipients := recipients + n;
      if not dry and booking_notify_enabled(c) and n > 0 then
        perform booking_family_notice(c, d, 'first_wave_friday', ref, pls,
          'Запись на ' || lbl || ' теперь в приложении («Расписание» → «Запись на занятия»). Для: ',
          '. Когда откроются места, мы пришлём отдельное сообщение. Настроить уведомления можно в профиле.');
        sent := true;
      end if;
    end loop;
    direction := d;
    return next;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.club_article_save(p_id uuid, p_title text, p_body text, p_audience text, p_status text, p_sort_order integer DEFAULT 100, p_link_url text DEFAULT NULL::text, p_link_label text DEFAULT NULL::text, p_slug text DEFAULT NULL::text, p_section text DEFAULT 'article'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_title text;
  v_body text;
  v_link text;
  v_label text;
  v_slug text;
  v_club uuid;
  a club_articles;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  v_title := btrim(coalesce(p_title, ''));
  if length(v_title) not between 1 and 200 then raise exception 'bad title' using errcode = '22023'; end if;
  v_body := coalesce(p_body, '');
  if length(v_body) > 20000 then raise exception 'bad body' using errcode = '22023'; end if;
  if p_audience is null or p_audience not in ('guest', 'parent', 'both') then raise exception 'bad audience' using errcode = '22023'; end if;
  if p_section is null or p_section not in ('article', 'news', 'tournaments') then raise exception 'bad section' using errcode = '22023'; end if;
  if p_status is null or p_status not in ('draft', 'published') then raise exception 'bad status' using errcode = '22023'; end if;
  if p_status = 'published' and btrim(v_body) = '' then raise exception 'bad article' using errcode = '22023'; end if;
  if coalesce(p_sort_order, 100) not between -1000 and 10000 then raise exception 'bad order' using errcode = '22023'; end if;

  v_link := nullif(btrim(coalesce(p_link_url, '')), '');
  if v_link is not null then
    if length(v_link) > 1000 or v_link !~* '^https?://' or v_link ~ '[[:space:][:cntrl:]]' then
      raise exception 'bad url' using errcode = '22023';
    end if;
  end if;
  v_label := nullif(btrim(coalesce(p_link_label, '')), '');
  if v_label is not null then
    if v_link is null or length(v_label) > 120 then raise exception 'bad link label' using errcode = '22023'; end if;
  end if;
  v_slug := nullif(lower(btrim(coalesce(p_slug, ''))), '');
  if v_slug is not null and v_slug !~ '^[a-z0-9][a-z0-9-]{2,59}$' then raise exception 'bad slug' using errcode = '22023'; end if;

  if p_id is null then
    v_club := public.my_club();  -- 0380: статья в клубе администратора, не в первом клубе базы
    if v_club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    select * into a from club_articles where id = p_id for update;
    if a.id is null then raise exception 'article not found' using errcode = 'P0002'; end if;
    perform public.assert_my_club(a.club_id);  -- 0380: правка только статьи своего клуба
    v_club := a.club_id;
  end if;

  if v_slug is not null and exists (
    select 1 from club_articles
    where club_id = v_club and slug = v_slug and id is distinct from p_id
  ) then
    raise exception 'slug busy' using errcode = '23505';
  end if;

  if p_id is null then
    insert into club_articles (club_id, slug, section, title, body, audience, status, sort_order, link_url, link_label)
    values (v_club, v_slug, p_section, v_title, v_body, p_audience, p_status, coalesce(p_sort_order, 100), v_link, v_label)
    returning * into a;
  else
    update club_articles
       set slug = v_slug,
           title = v_title,
           body = v_body,
           audience = p_audience,
           status = p_status,
           sort_order = coalesce(p_sort_order, 100),
           link_url = v_link,
           link_label = v_label
     where id = p_id
     returning * into a;
  end if;

  return a.id;
end $function$;

CREATE OR REPLACE FUNCTION public.is_match_staff(c uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.current_user_id() is not null and (public.is_admin_of(c) or public.is_coach_of_club(c))
$function$;

reset check_function_bodies;
