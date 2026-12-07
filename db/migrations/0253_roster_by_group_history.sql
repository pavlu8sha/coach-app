-- 0253: состав «Отметок» по истории групп (#895, вторая часть). Условия: docs/ROSTER_BY_GROUP_HISTORY_ACCEPTANCE.md.
-- Игрок, переведённый в группу сегодня, не должен быть в её отметках за дни до перевода, а в прежней группе остаётся за прошлые дни.
-- 1) group_roster_on_date(g, d): кандидаты в список отметок (группа на день по player_group_history, дата добавления по player_added_day, плюс уже отмеченные);
-- 2) mark_attendance: «игрок в группе» и полнота состава по группе на день занятия (points_group_at), а не по текущей группе; новая отметка до даты вступления (player_added_day) отклоняется; правка уже сохранённой отметки не блокируется;
-- 3) roster_access_ok(g): служебная проверка клуба (администратор своего клуба, тренер групп своего клуба); её используют group_roster_on_date и mark_attendance.
-- Тело mark_attendance взято из последнего определения 0181 (grep -lEi "function +(public\.)?mark_attendance *\(" db/migrations/*.sql). Данные не меняет.
-- Откат: db/ops/rollback-0253-roster-by-group-history.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

-- Служебная: может ли вошедший работать с составом/отметками группы g. Администратор: клуб группы совпадает с его клубом
-- (club_event_current_club(); если клуб не определён, как раньше без ограничения). Тренер: группа его клуба (решение владельца 2026-10-24:
-- тренеры ведут посещаемость всех групп своего клуба, 0042), чужого клуба нельзя. Снаружи недоступна.
create or replace function roster_access_ok(g uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare gc uuid; cc uuid;
begin
  if public.current_user_id() is null or g is null then return false; end if;
  select gr.club_id into gc from public.groups gr where gr.id = g;
  if gc is null then return false; end if;
  if public.is_admin() then
    cc := public.club_event_current_club();
    return cc is null or cc = gc;
  end if;
  if public.is_any_coach() then
    return exists (select 1 from public.coach_groups cg join public.groups mine on mine.id = cg.group_id
                    where cg.user_id = public.current_user_id() and mine.club_id = gc);
  end if;
  return false;
end $$;
revoke execute on function roster_access_ok(uuid) from public, anon, authenticated, service_role;

create or replace function group_roster_on_date(g uuid, d date) returns table (id uuid, full_name text, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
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
end $$;
revoke execute on function group_roster_on_date(uuid, date) from public, anon;
grant execute on function group_roster_on_date(uuid, date) to authenticated;

create or replace function public.mark_attendance(s uuid, marks jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare sess public.sessions; m jsonb; pid uuid; st text; rl public.rules; day date; club uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into sess from public.sessions where id = s;
  if sess.id is null then raise exception 'session not found'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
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
    if st not in ('present', 'absent', 'excused') then raise exception 'invalid status'; end if;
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
end $$;

commit;
