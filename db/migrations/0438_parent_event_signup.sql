-- 0438 (#1353): родитель сам записывает ребенка на мероприятие клуба и отменяет запись.
-- День и время считаются по часам клуба: сначала примените 0429 (public.club_tz()).
-- Условия: docs/acceptance/parent-event-signup-1353.md (Р1-Р10). Тесты: db/tests/rls_parent_event_signup_test.sql, db/tests/concurrency_parent_event_signup.sh.
-- Откат: db/ops/rollback-0438-parent-event-signup.sql. Требует 0204.
--  * club_events: parent_signup (по умолчанию false) и cancel_deadline. Меняет администратор через club_event_signup_set.
--  * parent_events: мероприятия для детей вошедшего родителя; parent_event_join / parent_event_leave: запись и отмена в той же club_event_participants.
--  * Блокировка строки мероприятия первой, как в club_event_participant_add (0204): лимит мест общий для родителей и администратора.
-- Оплаты, возвраты и действующие функции мероприятий не меняются. Данные не меняются. Применять целиком, сначала db/ops/preflight.sql.
begin;

alter table public.club_events add column if not exists parent_signup boolean not null default false;
alter table public.club_events add column if not exists cancel_deadline timestamp without time zone;

create or replace function public.club_event_signup_set(p_id uuid, p_open boolean, p_cancel_deadline timestamp without time zone) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.club_event_assert_admin(); ev public.club_events; extra jsonb;
begin
  if p_open is null then raise exception 'bad value' using errcode = '22023'; end if;
  select * into ev from public.club_events e where e.id = p_id for update;
  if ev.id is null or ev.status = 'deleted' then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ev.club_id <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  if ev.parent_signup = p_open and ev.cancel_deadline is not distinct from p_cancel_deadline then return jsonb_build_object('changed', false); end if;
  extra := jsonb_build_object('parent_signup', ev.parent_signup, 'cancel_deadline', ev.cancel_deadline);
  update public.club_events e set parent_signup = p_open, cancel_deadline = p_cancel_deadline, updated_at = now(), updated_by = public.current_user_id() where e.id = p_id;
  perform public.club_event_log_add(p_id, 'updated', public.club_event_snapshot(p_id) || extra,
    public.club_event_snapshot(p_id) || jsonb_build_object('parent_signup', p_open, 'cancel_deadline', p_cancel_deadline));
  return jsonb_build_object('changed', true);
end $$;

-- Почему действие недоступно родителю; null — доступно. Одно определение для списка и для самих действий.
create or replace function public.parent_event_block(ev public.club_events, act text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare local_now timestamp := now() at time zone (select public.club_tz()); until_ timestamp;
begin
  if ev.status <> 'active' then return 'event not active'; end if;
  if not ev.parent_signup then return 'signup closed'; end if;
  if local_now >= ev.starts_on + coalesce(ev.starts_time, time '00:00') then return 'event started'; end if;
  until_ := case when act = 'leave' then coalesce(ev.cancel_deadline, ev.signup_deadline) else ev.signup_deadline end;
  if until_ is not null and local_now >= until_ then return 'deadline passed'; end if;
  return null;
end $$;

create or replace function public.parent_events() returns table (
  event_id uuid, name text, description text, starts_on date, starts_time time, place text, event_status text, price numeric,
  signup_deadline timestamp, cancel_deadline timestamp, free_places int, player_id uuid, player_name text,
  state text, can_join boolean, can_leave boolean, block text)
-- plpgsql: тело проверяется при вызове, поэтому откаты старых миграций на базе без 0429 не ломаются
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  return query
  with kids as (
    select pl.id, pl.full_name, pl.group_id, pl.club_id, pl.status
      from public.player_guardians g join public.players pl on pl.id = g.player_id
     where g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, pl.id)
       and pl.club_id = public.club_event_current_club()
  ), rows_ as (
    select e, k.id as kid, k.full_name, k.status as kid_status, pt.status as pt_status, coalesce(pt.individual_price, e.base_price) as price,
           case when e.capacity is null then null else greatest(e.capacity - (select count(*)::int from public.club_event_participants x where x.event_id = e.id and x.status = 'active'), 0) end as free,
           -- последнюю отмену сделал не родитель этого ребенка: вернуть запись может только администратор
           coalesce(pt.status = 'cancelled', false) and not coalesce(public.parent_access_ok(pt.updated_by, k.id), false) as by_club,
           public.parent_event_block(e, 'join') as jb, public.parent_event_block(e, 'leave') as lb
      from kids k
      join public.club_events e on e.club_id = k.club_id and e.parent_signup and e.status in ('active', 'cancelled') and e.starts_on >= public.tbilisi_day((select public.club_tz()), now())
      left join public.club_event_participants pt on pt.event_id = e.id and pt.player_id = k.id
     where pt.status = 'active'
        or (e.status = 'active' and k.status = 'active'
            and (pt.id is not null or not exists (select 1 from public.club_event_groups g where g.event_id = e.id)
                 or exists (select 1 from public.club_event_groups g where g.event_id = e.id and g.group_id = k.group_id)))
  )
  select (r.e).id, (r.e).name, (r.e).description, (r.e).starts_on, (r.e).starts_time, (r.e).place, (r.e).status, r.price,
         (r.e).signup_deadline, coalesce((r.e).cancel_deadline, (r.e).signup_deadline), r.free, r.kid, r.full_name,
         case when r.pt_status = 'active' then 'joined' when r.by_club then 'cancelled_by_club' when r.pt_status = 'cancelled' then 'left' else 'none' end,
         r.pt_status is distinct from 'active' and not r.by_club and r.jb is null and coalesce(r.free, 1) > 0,
         coalesce(r.pt_status = 'active' and r.lb is null, false),
         case when r.pt_status = 'active' then r.lb when r.by_club then 'cancelled by club' else coalesce(r.jb, case when r.free = 0 then 'event full' end) end
    from rows_ r
   order by (r.e).starts_on, (r.e).starts_time nulls first, (r.e).name, (r.e).id, r.full_name;
end $$;

create or replace function public.parent_event_join(p_event uuid, p_player uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); ev public.club_events; pl public.players; pt public.club_event_participants; why text; n int; pid uuid;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.parent_access_ok(me, p_player) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ev from public.club_events e where e.id = p_event for update;
  select * into pl from public.players p where p.id = p_player;
  -- мероприятие другого клуба не отличается от несуществующего
  if ev.id is null or ev.club_id is distinct from pl.club_id or ev.club_id is distinct from public.club_event_current_club() then
    raise exception 'event not found' using errcode = 'P0002';
  end if;
  select * into pt from public.club_event_participants x where x.event_id = p_event and x.player_id = p_player for update;
  if pt.status = 'active' then return jsonb_build_object('applied', false, 'participant_id', pt.id); end if;  -- повтор запроса
  why := public.parent_event_block(ev, 'join');
  if why is not null then raise exception '%', why using errcode = '55000'; end if;
  if pl.status <> 'active' then raise exception 'player not active' using errcode = '22023'; end if;
  if pt.id is null and exists (select 1 from public.club_event_groups g where g.event_id = p_event)
     and not exists (select 1 from public.club_event_groups g where g.event_id = p_event and g.group_id = pl.group_id) then
    raise exception 'not in group' using errcode = '55000';
  end if;
  if pt.status = 'cancelled' and not coalesce(public.parent_access_ok(pt.updated_by, p_player), false) then
    raise exception 'cancelled by club' using errcode = '55000';
  end if;
  select count(*) into n from public.club_event_participants x where x.event_id = p_event and x.status = 'active';
  if ev.capacity is not null and n >= ev.capacity then raise exception 'event full' using errcode = '55000'; end if;
  if pt.id is null then
    insert into public.club_event_participants (event_id, player_id, created_by, updated_by) values (p_event, p_player, me, me) returning id into pid;
  else
    pid := pt.id;
    update public.club_event_participants x set status = 'active', updated_at = now(), updated_by = me where x.id = pid;
  end if;
  insert into public.club_event_participant_log (participant_id, event_id, actor_id, from_status, to_status) values (pid, p_event, me, pt.status, 'active');
  return jsonb_build_object('applied', true, 'participant_id', pid);
end $$;

create or replace function public.parent_event_leave(p_event uuid, p_player uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); ev public.club_events; pt public.club_event_participants; why text;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.parent_access_ok(me, p_player) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ev from public.club_events e where e.id = p_event for update;
  if ev.id is null or ev.club_id is distinct from public.club_event_current_club() then raise exception 'event not found' using errcode = 'P0002'; end if;
  select * into pt from public.club_event_participants x where x.event_id = p_event and x.player_id = p_player for update;
  if pt.id is null then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if pt.status = 'cancelled' then return jsonb_build_object('applied', false, 'participant_id', pt.id); end if;
  why := public.parent_event_block(ev, 'leave');
  if why is not null then raise exception '%', why using errcode = '55000'; end if;
  update public.club_event_participants x set status = 'cancelled', updated_at = now(), updated_by = me where x.id = pt.id;
  insert into public.club_event_participant_log (participant_id, event_id, actor_id, from_status, to_status) values (pt.id, p_event, me, 'active', 'cancelled');
  return jsonb_build_object('applied', true, 'participant_id', pt.id);
end $$;

revoke all on function public.parent_event_block(public.club_events, text) from public, anon, authenticated, service_role;
revoke all on function public.club_event_signup_set(uuid, boolean, timestamp without time zone), public.parent_events(),
  public.parent_event_join(uuid, uuid), public.parent_event_leave(uuid, uuid) from public, anon, service_role;
grant execute on function public.club_event_signup_set(uuid, boolean, timestamp without time zone), public.parent_events(),
  public.parent_event_join(uuid, uuid), public.parent_event_leave(uuid, uuid) to authenticated;

commit;
