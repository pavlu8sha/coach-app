-- Refs #915: scoped authorization for three legacy training-log RPCs.
-- This does not define a stable event identity, scope other writes/reads, change grants on
-- deployed RPC signatures, or backfill data. See docs/acceptance/training-log-rpc-club-915.md.

-- Called only under existing definer endpoints; no direct API privilege.
create function public.tl_legacy_admin_club() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare c uuid; clubs uuid[];
begin
  select u.club_id into c from public.users u
   where u.id = public.current_user_id() and u.is_admin is true;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if c is not null then return c; end if;

  -- Preserve the established one-club case. Zero clubs or more than one cannot authorize.
  select array(select cl.id from public.clubs cl limit 2) into clubs;
  if cardinality(clubs) = 1 then return clubs[1]; end if;
  raise exception 'forbidden' using errcode = '42501';
end $$;

revoke execute on function public.tl_legacy_admin_club() from public, anon, authenticated, service_role;

create or replace function public.tl_add(d date, coach text, label text, kind text, st time, en time, loc text, is_held boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid; r uuid; n int; base text;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(coach), '') is null or nullif(trim(label), '') is null then raise exception 'fields required' using errcode = '22023'; end if;
  if kind not in ('Групповая', 'Индивидуальная', 'Вратарская') then raise exception 'bad kind' using errcode = '22023'; end if;
  if coalesce(is_held, true) and d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'date in the future' using errcode = '22023'; end if;
  base := public.tl_key(d, trim(coach), trim(label), st);
  select count(*) + 1 into n from public.training_log where club_id = c and external_id like base || '|%';
  insert into public.training_log (club_id, external_id, held_on, weekday, coach, location, group_label, kind, starts_at, ends_at, hours, held)
  values (c, base || '|' || n, d, (array['Пн','Вт','Ср','Чт','Пт','Сб','Вс'])[extract(isodow from d)::int], trim(coach), nullif(trim(loc), ''), trim(label), kind, st, en, public.tl_hours(st, en), coalesce(is_held, true))
  returning id into r;
  return r;
end $$;

create or replace function public.tl_confirm(d date, label text, kind text, st time, en time, loc text, coaches text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid; t text; done int := 0; rid uuid;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(label), '') is null or coaches is null or array_length(coaches, 1) is null then raise exception 'fields required' using errcode = '22023'; end if;
  if d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'date in the future' using errcode = '22023'; end if;
  if exists (select 1 from public.training_log where club_id = c and held_on = d and group_label = trim(label) and starts_at is not distinct from st and held) then return 0; end if;
  foreach t in array coaches loop
    continue when nullif(trim(t), '') is null;
    select id into rid from public.training_log where club_id = c and held_on = d and group_label = trim(label) and starts_at is not distinct from st and coach = trim(t) and not held limit 1;
    if rid is not null then
      update public.training_log set held = true where id = rid and club_id = c;
    else
      perform public.tl_add(d, t, label, kind, st, en, loc, true);
    end if;
    done := done + 1;
  end loop;
  return done;
end $$;

-- Только клубная граница. Определение самого события из прежних параметров остаётся legacy.
create or replace function public.tl_edit_session(d date, label text, old_st time, new_st time, new_en time, new_loc text) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid; done int;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(label), '') is null or new_st is null then raise exception 'fields required' using errcode = '22023'; end if;
  if new_en is not null and new_en <= new_st then raise exception 'bad time' using errcode = '22023'; end if;
  update public.training_log t
     set starts_at = new_st, ends_at = new_en, location = nullif(trim(new_loc), ''), hours = public.tl_hours(new_st, new_en)
   where t.club_id = c and t.held_on = d and t.group_label = trim(label) and t.starts_at is not distinct from old_st;
  get diagnostics done = row_count;
  if done = 0 then raise exception 'not found' using errcode = 'P0002'; end if;
  return done;
end $$;
