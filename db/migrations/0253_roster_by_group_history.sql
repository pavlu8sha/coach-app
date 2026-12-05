-- 0253: состав «Отметок» по истории групп (#895, вторая часть). Условия: docs/ROSTER_BY_GROUP_HISTORY_ACCEPTANCE.md.
-- Игрок, переведённый в группу сегодня, не должен быть в её отметках за дни до перевода, а в прежней группе остаётся за прошлые дни.
-- 1) group_roster_on_date(g, d): кандидаты в список отметок (группа на день по player_group_history, дата добавления по player_added_day, плюс уже отмеченные);
-- 2) mark_attendance: «игрок в группе» и полнота состава по группе на день занятия (points_group_at), а не по текущей группе; правка уже сохранённой отметки не блокируется.
-- Тело mark_attendance взято из последнего определения 0181 (grep -lEi "function +(public\.)?mark_attendance *\(" db/migrations/*.sql). Данные не меняет.
-- Откат: db/ops/rollback-0253-roster-by-group-history.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

create or replace function group_roster_on_date(g uuid, d date) returns table (id uuid, full_name text, status text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if g is null or d is null then raise exception 'group and date required' using errcode = '22023'; end if;
  return query
  select p.id, p.full_name, p.status
  from players p
  where points_group_at(p.id, d) = g
    and (player_added_day(p.id) is null or d >= player_added_day(p.id))
  union
  select p.id, p.full_name, p.status
  from attendance a
  join sessions s on s.id = a.session_id and s.group_id = g and tbilisi_day(s.starts_at) = d
  join players p on p.id = a.player_id
  order by 2;
end $$;
revoke execute on function group_roster_on_date(uuid, date) from public, anon;
grant execute on function group_roster_on_date(uuid, date) to authenticated;

create or replace function mark_attendance(s uuid, marks jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare sess sessions; m jsonb; pid uuid; st text; rl rules; day date; club uuid;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into sess from sessions where id = s;
  if sess.id is null then raise exception 'session not found'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if jsonb_typeof(marks) <> 'array' then raise exception 'marks must be an array'; end if;
  day := tbilisi_day(sess.starts_at);
  select club_id into club from groups where id = sess.group_id;
  select * into rl from rules
   where club_id = club and code = 'attendance_present' and active_from <= day and (active_to is null or active_to >= day)
   order by version desc limit 1;
  if rl.id is null then raise exception 'rule attendance_present not found'; end if;

  for m in select * from jsonb_array_elements(marks) loop
    pid := (m->>'player_id')::uuid;
    st := m->>'status';
    if st not in ('present', 'absent', 'excused') then raise exception 'invalid status'; end if;
    if not (points_group_at(pid, day) is not distinct from sess.group_id or exists (select 1 from attendance x where x.session_id = s and x.player_id = pid)) then raise exception 'player not in group'; end if;
    insert into attendance (session_id, player_id, status, marked_by, marked_at)
      values (s, pid, st, current_user_id(), now())
      on conflict (session_id, player_id) do update set status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at;
    if st = 'present' then
      if rl.points <> 0 then
        insert into point_events (player_id, rule_id, points, source_type, source_id, occurred_on, explanation)
          values (pid, rl.id, rl.points, 'session', s, day, rl.explanation)
          on conflict (player_id, rule_id, source_type, source_id) do nothing;
      end if;
    else
      delete from point_events where player_id = pid and rule_id = rl.id and source_type = 'session' and source_id = s;
    end if;
  end loop;

  -- с даты вступления правил баллов должны быть отмечены все игроки группы, которые были активны в дату занятия
  -- (как на экране «Занятия»); игроки, вступившие или вернувшиеся позже, не требуются; при ошибке сохранение откатывается
  if (points_rules_for(club, day)).id is not null and exists (
       select 1 from players p where points_group_at(p.id, day) is not distinct from sess.group_id and points_player_on_roster(p.id, day)
          and not exists (select 1 from attendance a where a.session_id = s and a.player_id = p.id)) then
    raise exception 'roster incomplete' using errcode = '22023';
  end if;
end $$;

commit;
