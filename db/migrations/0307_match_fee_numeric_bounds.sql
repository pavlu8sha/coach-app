-- #887: canonical numeric validation before comparison, journaling and assignment.
-- No backfill: an existing invalid legacy fee remains untouched until explicitly corrected.
begin;

create or replace function normalize_ordinary_match_fee(p_fee numeric) returns numeric
language plpgsql immutable strict set search_path = pg_catalog as $$
begin
  if p_fee < 0 then raise exception 'bad fee' using errcode = '22023'; end if;
  if p_fee = 'NaN'::numeric or p_fee >= 100000000 then raise exception 'bad fee amount' using errcode = '22023'; end if;
  p_fee := round(p_fee, 2);
  if p_fee >= 100000000 then raise exception 'bad fee amount' using errcode = '22023'; end if;
  return p_fee;
end $$;
revoke execute on function normalize_ordinary_match_fee(numeric) from public, anon, authenticated;

-- numeric(10,2) already protects scale and bound; only NaN can bypass its
-- storage constraints. Keep existing anomalous rows usable without rewriting.
create or replace function match_fee_finite_guard() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if new.fee = 'NaN'::numeric and
     (case when tg_op = 'INSERT' then true else new.fee is distinct from old.fee end) then
    raise exception 'bad fee amount' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function match_fee_finite_guard() from public, anon, authenticated;
drop trigger if exists match_fee_finite_guard on matches;
create trigger match_fee_finite_guard before insert or update of fee on matches
  for each row execute function match_fee_finite_guard();

create or replace function match_rsvp_create_draft(p_club uuid, p_kind text, p_team text, p_opponent text, p_starts_at timestamptz,
  p_venue text, p_address text, p_notes text, p_tournament uuid default null, p_fee numeric default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt matches;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_club is null or not is_match_staff(p_club) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('game', 'friendly') then raise exception 'bad kind' using errcode = '22023'; end if;
  if nullif(trim(p_team), '') is null then raise exception 'team required' using errcode = '22023'; end if;
  if p_starts_at is null then raise exception 'start time required' using errcode = '22023'; end if;
  p_fee := normalize_ordinary_match_fee(p_fee);
  if p_tournament is not null and not exists (select 1 from tournaments where id = p_tournament and club_id = p_club) then
    raise exception 'tournament is not of this club' using errcode = '42501';
  end if;
  if p_tournament is not null and exists (select 1 from tournaments where id = p_tournament and status <> 'active') then
    raise exception 'event is finished' using errcode = '55000';
  end if;
  if p_fee is not null and not rsvp_fee_allowed(p_kind, p_tournament) then raise exception 'fee not allowed' using errcode = '22023'; end if;
  insert into matches (club_id, played_on, team, opponent, kind, tournament_id, lifecycle_status, starts_at, venue, address, notes, created_by, fee)
    values (p_club, tbilisi_day(p_starts_at), trim(p_team), nullif(trim(p_opponent), ''), p_kind, p_tournament, 'draft', p_starts_at,
            nullif(trim(p_venue), ''), nullif(trim(p_address), ''), nullif(trim(p_notes), ''), current_user_id(), p_fee)
    returning * into mt;
  perform rsvp_log(mt, 'created', jsonb_build_object('kind', p_kind, 'team', mt.team, 'starts_at', p_starts_at));
  return mt.id;
end $$;

create or replace function match_rsvp_update(m uuid, p jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt matches; k text; nw matches; b_ jsonb := '{}'::jsonb; a_ jsonb := '{}'::jsonb; ns timestamptz; fee_given boolean := false;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad payload' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('opponent', 'venue', 'address', 'notes', 'starts_at', 'kind', 'team', 'tournament_id', 'fee') then
      raise exception 'unknown field %', k using errcode = '22023';
    end if;
  end loop;
  mt := rsvp_lock_match(m);
  if mt.lifecycle_status = 'cancelled' then raise exception 'match is cancelled' using errcode = '55000'; end if;
  if mt.lifecycle_status = 'published' then
    if clock_timestamp() >= mt.starts_at then raise exception 'match already started' using errcode = '55000'; end if;
    if p ?| array['kind', 'team', 'tournament_id'] then raise exception 'field is fixed after publish' using errcode = '55000'; end if;
  end if;
  nw := mt;
  if p ? 'opponent' then nw.opponent := nullif(trim(p->>'opponent'), ''); end if;
  if p ? 'venue' then nw.venue := nullif(trim(p->>'venue'), ''); end if;
  if p ? 'address' then nw.address := nullif(trim(p->>'address'), ''); end if;
  if p ? 'notes' then nw.notes := nullif(trim(p->>'notes'), ''); end if;
  if p ? 'kind' then
    if (p->>'kind') is null or p->>'kind' not in ('game', 'friendly') then raise exception 'bad kind' using errcode = '22023'; end if;
    nw.kind := p->>'kind';
  end if;
  if p ? 'team' then
    if nullif(trim(p->>'team'), '') is null then raise exception 'team required' using errcode = '22023'; end if;
    nw.team := trim(p->>'team');
  end if;
  if p ? 'tournament_id' then
    nw.tournament_id := nullif(p->>'tournament_id', '')::uuid;
    if nw.tournament_id is not null and not exists (select 1 from tournaments where id = nw.tournament_id and club_id = mt.club_id) then
      raise exception 'tournament is not of this club' using errcode = '42501';
    end if;
  end if;
  if p ? 'fee' then
    fee_given := true;
    begin
      nw.fee := normalize_ordinary_match_fee(nullif(p->>'fee', '')::numeric);
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'bad fee amount' using errcode = '22023';
    end;
  end if;
  if nw.fee is not null and not rsvp_fee_allowed(nw.kind, nw.tournament_id) then
    -- событие поменяли на чемпионат/фестиваль: взнос матча сбрасывается; явная сумма у такого матча запрещена
    if fee_given then raise exception 'fee not allowed' using errcode = '22023'; end if;
    nw.fee := null;
  end if;
  if p ? 'starts_at' then
    ns := (p->>'starts_at')::timestamptz;
    if ns is null then raise exception 'start time required' using errcode = '22023'; end if;
    -- 0227: время начала опубликованного матча меняет только администратор (у черновика время правит тренер, как раньше)
    if mt.lifecycle_status = 'published' and ns is distinct from mt.starts_at and not is_admin() then
      raise exception 'only admin can cancel or reschedule' using errcode = '42501';
    end if;
    if mt.lifecycle_status = 'published' then
      if ns <= clock_timestamp() then raise exception 'start in the past' using errcode = '22023'; end if;
      if tbilisi_day(ns) <> tbilisi_day(mt.starts_at) then raise exception 'date change requires reschedule' using errcode = '55000'; end if;
    end if;
    nw.starts_at := ns;
  end if;
  if (nw.opponent, nw.venue, nw.address, nw.notes, nw.kind, nw.team, nw.tournament_id, nw.starts_at, nw.fee)
     is not distinct from (mt.opponent, mt.venue, mt.address, mt.notes, mt.kind, mt.team, mt.tournament_id, mt.starts_at, mt.fee) then
    return;
  end if;
  update matches set opponent = nw.opponent, venue = nw.venue, address = nw.address, notes = nw.notes, kind = nw.kind, team = nw.team,
    tournament_id = nw.tournament_id, starts_at = nw.starts_at, played_on = tbilisi_day(nw.starts_at), fee = nw.fee where id = m;
  if nw.fee is distinct from mt.fee and mt.lifecycle_status = 'published' then
    perform rsvp_fee_resync(m, mt.fee, nw.fee);
  elsif nw.fee is null and mt.fee is not null then
    perform rsvp_fee_resync(m, mt.fee, null);
  end if;
  if mt.lifecycle_status = 'published' then
    if nw.opponent is distinct from mt.opponent then b_ := b_ || jsonb_build_object('opponent', mt.opponent); a_ := a_ || jsonb_build_object('opponent', nw.opponent); end if;
    if nw.venue is distinct from mt.venue then b_ := b_ || jsonb_build_object('venue', mt.venue); a_ := a_ || jsonb_build_object('venue', nw.venue); end if;
    if nw.address is distinct from mt.address then b_ := b_ || jsonb_build_object('address', mt.address); a_ := a_ || jsonb_build_object('address', nw.address); end if;
    if nw.notes is distinct from mt.notes then b_ := b_ || jsonb_build_object('notes', mt.notes); a_ := a_ || jsonb_build_object('notes', nw.notes); end if;
    if nw.fee is distinct from mt.fee then b_ := b_ || jsonb_build_object('fee', mt.fee); a_ := a_ || jsonb_build_object('fee', nw.fee); end if;
    if nw.starts_at is distinct from mt.starts_at then
      b_ := b_ || jsonb_build_object('starts_at', mt.starts_at); a_ := a_ || jsonb_build_object('starts_at', nw.starts_at);
      -- дедлайн пересчитан от нового времени (matches.rsvp_deadline_at вычисляется сам), окно ответа — тоже
      update match_invitations set answer_until = match_rsvp_answer_until(nw.starts_at) where match_id = m and status = 'invited';
    end if;
    perform rsvp_log(mt, 'details_changed', jsonb_build_object('before', b_, 'after', a_));
  end if;
end $$;

create or replace function match_fee_set_started(m uuid, p_fee numeric) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt matches; uclub uuid; n int := 0; old_fee numeric;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  -- сумма: не NULL, не NaN, от 0,01 до 99 999 999,99 (numeric(10,2)); округляется до копеек до всех сравнений (ревью тестировщика, D1)
  if p_fee is null or p_fee < 0.01 then raise exception 'bad fee' using errcode = '22023'; end if;
  p_fee := normalize_ordinary_match_fee(p_fee);
  select * into mt from matches where id = m for update;
  if mt.id is null then raise exception 'match not found' using errcode = 'P0002'; end if;
  uclub := club_event_current_club();
  if uclub is distinct from mt.club_id and (uclub is not null or not is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if mt.lifecycle_status is distinct from 'published' then raise exception 'match is not published' using errcode = '55000'; end if;
  if clock_timestamp() < mt.starts_at then raise exception 'match not started' using errcode = '55000'; end if;
  if not rsvp_fee_allowed(mt.kind, mt.tournament_id) then raise exception 'fee not allowed' using errcode = '22023'; end if;
  -- строки взносов блокируются в порядке player_id, как в match_pay (0232): параллельная оплата либо уже зафиксирована и видна проверке «нет оплат», либо ждёт (ревью тестировщика, D2)
  perform 1 from match_fees where match_id = m order by player_id for update;
  old_fee := mt.fee;
  if old_fee is distinct from p_fee then
    update matches set fee = p_fee where id = m;
    if old_fee is not null then
      update match_fees f set amount = p_fee
       where f.match_id = m and not f.paid and f.amount = old_fee
         and not exists (select 1 from match_payments p where p.match_id = m and p.player_id = f.player_id)
         and not exists (select 1 from fee_discount_log l where l.kind = 'match' and l.ref_id = m and l.player_id = f.player_id);
    end if;
  end if;
  insert into match_fees (match_id, player_id, amount)
    select m, mp.player_id, p_fee from match_players mp join players pl on pl.id = mp.player_id
     where mp.match_id = m and mp.played and pl.club_id = mt.club_id
    on conflict do nothing;
  get diagnostics n = row_count;
  if old_fee is distinct from p_fee then
    perform rsvp_log(mt, 'details_changed', jsonb_build_object('before', jsonb_build_object('fee', old_fee), 'after', jsonb_build_object('fee', p_fee), 'after_start', true, 'created', n));
  end if;
  return n;
end $$;

commit;
