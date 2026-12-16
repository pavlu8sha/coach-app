-- New marks are present/absent; historical excused rows stay untouched.
begin;

create or replace function public.attendance_no_new_excused() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'excused' then raise exception 'invalid status' using errcode = '22023'; end if;
  elsif old.status = 'excused' then
    if row(old.status, old.session_id, old.player_id, old.marked_by, old.marked_at)
      is distinct from row(new.status, new.session_id, new.player_id, new.marked_by, new.marked_at) then
      raise exception 'historical attendance is read-only' using errcode = '22023';
    end if;
  elsif new.status = 'excused' then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.attendance_no_new_excused() from public, anon, authenticated, service_role;
drop trigger if exists attendance_no_new_excused on public.attendance;
create trigger attendance_no_new_excused before insert or update on public.attendance
for each row execute function public.attendance_no_new_excused();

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
end $$;

commit;
