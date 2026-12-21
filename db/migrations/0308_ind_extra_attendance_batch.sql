-- #700 PR-1: server snapshots and one attendance transaction, no data backfill.
begin;
alter table public.individual_bookings add column if not exists attendance_version uuid;
alter table public.extra_bookings add column if not exists attendance_version uuid;

create or replace function public.booking_attendance_version() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then new.attendance_version := gen_random_uuid();
  elsif (new.player_id, new.session_id, new.attended) is distinct from (old.player_id, old.session_id, old.attended) then
    new.attendance_version := gen_random_uuid();
  else new.attendance_version := old.attendance_version;
  end if;
  return new;
end $$;
revoke execute on function public.booking_attendance_version() from public, anon, authenticated;
drop trigger if exists ind_attendance_version on public.individual_bookings;
create trigger ind_attendance_version before insert or update of attended, attendance_version, player_id, session_id
  on public.individual_bookings for each row execute function public.booking_attendance_version();
drop trigger if exists extra_attendance_version on public.extra_bookings;
create trigger extra_attendance_version before insert or update of attended, attendance_version, player_id, session_id
  on public.extra_bookings for each row execute function public.booking_attendance_version();

create or replace function public.assert_training_attendance_session(p_kind text, p_session uuid, p_lock boolean) returns void
language plpgsql set search_path = '' as $$
declare c uuid; st timestamp; d date; cancelled timestamptz;
begin
  if public.current_user_id() is null or not (public.is_admin() or public.is_any_coach()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind = 'ind' then
    if p_lock then
      select x.starts_at into st from public.individual_sessions x where x.id = p_session and x.club_id = c for update;
    else
      select x.starts_at into st from public.individual_sessions x where x.id = p_session and x.club_id = c;
    end if;
    if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
    if p_lock and not public.is_admin() and st > (now() at time zone 'Asia/Tbilisi') then
      raise exception 'date in the future' using errcode = '22023';
    end if;
  elsif p_kind = 'extra' then
    if p_lock then
      select x.starts_on, x.cancelled_at into d,cancelled from public.extra_sessions x where x.id = p_session and x.club_id = c for update;
    else
      select x.starts_on, x.cancelled_at into d,cancelled from public.extra_sessions x where x.id = p_session and x.club_id = c;
    end if;
    if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
    if cancelled is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
    if p_lock and not public.is_admin() and d > (now() at time zone 'Asia/Tbilisi')::date then
      raise exception 'date in the future' using errcode = '22023';
    end if;
  else raise exception 'invalid attendance kind' using errcode = '22023';
  end if;
end $$;
revoke execute on function public.assert_training_attendance_session(text, uuid, boolean) from public, anon, authenticated;

create or replace function public.training_attendance_snapshot(p_kind text, p_session uuid)
returns table(player_id uuid, full_name text, attended boolean, version uuid)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_training_attendance_session(p_kind, p_session, false);
  if p_kind = 'ind' then
    return query select b.player_id, p.full_name, b.attended, b.attendance_version
      from public.individual_bookings b join public.players p on p.id = b.player_id
      where b.session_id = p_session order by b.player_id;
  else
    return query select b.player_id, p.full_name, b.attended, b.attendance_version
      from public.extra_bookings b join public.players p on p.id = b.player_id
      where b.session_id = p_session order by b.player_id;
  end if;
end $$;

create or replace function public.training_attendance_save_batch(p_kind text, p_session uuid, p_updates jsonb)
returns table(player_id uuid, full_name text, attended boolean, version uuid)
language plpgsql security definer set search_path = '' as $$
declare r record; current_version uuid; current_mark boolean; changed uuid[] := '{}';
begin
  perform public.assert_training_attendance_session(p_kind, p_session, true);
  if coalesce(jsonb_typeof(p_updates), '') <> 'array' then raise exception 'invalid attendance batch' using errcode = '22023'; end if;
  if jsonb_array_length(p_updates) = 0 or exists (
    select 1 from jsonb_array_elements(p_updates) v
    where jsonb_typeof(v) <> 'object'
       or not (v ?& array['player_id','version','was'])
       or jsonb_typeof(v->'player_id') <> 'string'
       or jsonb_typeof(v->'version') not in ('string','null')
       or jsonb_typeof(v->'was') not in ('boolean','null')
  ) then raise exception 'invalid attendance batch' using errcode = '22023'; end if;
  if (select count(distinct x.player_id) from jsonb_to_recordset(p_updates) x(player_id uuid)) <> jsonb_array_length(p_updates)
    then raise exception 'invalid attendance batch' using errcode = '22023'; end if;

  -- Validate and lock every changed row before calling any setter. Other
  -- writes to these bookings (including the existing single-mark RPCs)
  -- serialize on these locks; session cancellation takes the same parent lock.
  for r in select * from jsonb_to_recordset(p_updates) x(player_id uuid, version uuid, was boolean) order by x.player_id loop
    if p_kind = 'ind' then
      select b.attendance_version, b.attended into current_version,current_mark
        from public.individual_bookings b where b.session_id = p_session and b.player_id = r.player_id for update;
    else
      select b.attendance_version, b.attended into current_version,current_mark
        from public.extra_bookings b where b.session_id = p_session and b.player_id = r.player_id for update;
    end if;
    if not found or current_version is distinct from r.version then
      raise exception 'attendance snapshot conflict' using errcode = '40001';
    end if;
    if current_mark is distinct from r.was then changed := array_append(changed, r.player_id); end if;
  end loop;

  for r in select * from jsonb_to_recordset(p_updates) x(player_id uuid, version uuid, was boolean)
           where x.player_id = any(changed) order by x.player_id loop
    if p_kind = 'ind' then perform public.ind_set_attended(p_session, r.player_id, r.was);
    else perform public.extra_set_attended(p_session, r.player_id, r.was); end if;
  end loop;
  return query select * from public.training_attendance_snapshot(p_kind, p_session);
exception when invalid_text_representation then
  raise exception 'invalid attendance batch' using errcode = '22023';
end $$;

revoke execute on function public.training_attendance_snapshot(text, uuid),
  public.training_attendance_save_batch(text, uuid, jsonb) from public, anon;
grant execute on function public.training_attendance_snapshot(text, uuid),
  public.training_attendance_save_batch(text, uuid, jsonb) to authenticated;
commit;
