-- #998: explicit per-match guest fee and provenance. No backfill of existing data.
alter table matches add column if not exists guest_fee numeric(10,2) check (guest_fee > 0);
alter table match_fees add column if not exists is_champ_guest boolean not null default false;

-- Initial legacy grants allow direct match/match_fee DML. Preserve normal
-- admin operations; the new configuration and competition fee creation can
-- only be changed by their controlled RPC. Technical imports are unaffected.
create or replace function guard_champ_guest_match_input() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon') and
     (case when tg_op = 'INSERT' then new.guest_fee is not null
           else new.guest_fee is distinct from old.guest_fee end) then
    raise exception 'use guest fee assignment' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists guard_champ_guest_match_input on matches;
create trigger guard_champ_guest_match_input before insert or update of guest_fee on matches
  for each row execute function guard_champ_guest_match_input();

create or replace function guard_champ_guest_fee_input() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon') and
    ((case when tg_op = 'INSERT' then new.is_champ_guest
           else new.is_champ_guest is distinct from old.is_champ_guest or old.is_champ_guest end)
     or exists (select 1 from matches m join tournaments t on t.id = m.tournament_id
         where (m.id = new.match_id or (tg_op = 'UPDATE' and m.id = old.match_id))
           and m.kind is distinct from 'friendly' and t.kind in ('championship', 'festival'))) then
    raise exception 'use guest fee assignment' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists guard_champ_guest_fee_input on match_fees;
create trigger guard_champ_guest_fee_input before insert or update on match_fees
  for each row execute function guard_champ_guest_fee_input();
revoke execute on function guard_champ_guest_match_input(), guard_champ_guest_fee_input() from public, anon, authenticated;

create or replace function champ_guest_scope(m uuid, active_only boolean) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from matches x join tournaments t on t.id = x.tournament_id and t.club_id = x.club_id
     where x.id = m and x.kind is distinct from 'friendly' and t.kind in ('championship', 'festival')
       and (not active_only or (t.status = 'active' and x.lifecycle_status is distinct from 'cancelled'
                                and x.lifecycle_status is distinct from 'draft'))
  )
$$;

create or replace function champ_guest_eligible(m uuid)
returns table(player_id uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.player_id from match_players p
  join matches x on x.id = p.match_id
  join players who on who.id = p.player_id and who.club_id = x.club_id
  join tournaments t on t.id = x.tournament_id
  where p.match_id = m and p.played and champ_guest_scope(m, true) and not exists (
    select 1 from tournaments r join tournament_fees f on f.tournament_id = r.id
     where r.club_id = t.club_id and r.kind = t.kind and r.name is not distinct from t.name
       and r.status = 'active' and f.player_id = p.player_id
  )
$$;

create or replace function champ_guest_sync(m uuid, assign_new boolean default true) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int := 0; amount numeric;
begin
  -- Callers serialize participation and assignment on the match row. Fee locks
  -- use the same order as #878 and must precede the fresh history recheck.
  select guest_fee into amount from matches where id = m for update;
  perform 1 from match_fees f where f.match_id = m and f.is_champ_guest
    order by f.player_id for update;
  delete from match_fees f where f.match_id = m and f.is_champ_guest and not f.paid
    and not exists (select 1 from fee_discount_log l where l.kind = 'match' and l.ref_id = m and l.player_id = f.player_id)
    and not exists (select 1 from match_players p where p.match_id = m and p.player_id = f.player_id and p.played)
    and not exists (select 1 from match_payments p where p.match_id = m and p.player_id = f.player_id);
  if assign_new and amount is not null then
    insert into match_fees (match_id, player_id, amount, is_champ_guest)
      select m, e.player_id, amount, true from champ_guest_eligible(m) e order by e.player_id
      on conflict (match_id, player_id) do nothing;
    get diagnostics n = row_count;
  end if;
  return n;
end $$;

create or replace function champ_guest_ids(m uuid) returns table(player_id uuid)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform club_event_assert_admin();
  if not exists (select 1 from matches x where x.id = m and x.club_id = club_event_current_club()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query select e.player_id from champ_guest_eligible(m) e;
end $$;

create or replace function match_guest_fee_status(m uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c uuid; mt matches;
begin
  c := club_event_assert_admin();
  select * into mt from matches where id = m and club_id = c;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object('amount', mt.guest_fee, 'can_assign', champ_guest_scope(m, true),
    'can_configure', champ_guest_scope(m, true) or (mt.lifecycle_status = 'draft' and champ_guest_scope(m, false)
      and exists (select 1 from tournaments t where t.id = mt.tournament_id and t.status = 'active')));
end $$;
revoke execute on function match_guest_fee_status(uuid) from public, anon;
grant execute on function match_guest_fee_status(uuid) to authenticated;

create or replace function valid_champ_guest_fee(f numeric) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select f > 0 and f < 100000000 and f = round(f, 2)
$$;

create or replace function match_rsvp_create_guest_draft(p_club uuid, p_kind text, p_team text, p_opponent text,
  p_starts_at timestamptz, p_venue text, p_address text, p_notes text, p_tournament uuid, p_guest_fee numeric) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  v_id := match_rsvp_create_draft(p_club, p_kind, p_team, p_opponent, p_starts_at, p_venue, p_address, p_notes, p_tournament);
  if valid_champ_guest_fee(p_guest_fee) is not true or not champ_guest_scope(v_id, false) then
    raise exception 'invalid guest fee' using errcode = '22023';
  end if;
  update matches set guest_fee = p_guest_fee where matches.id = v_id;
  return v_id;
end $$;

create or replace function match_rsvp_create_guest_series(p_club uuid, p_tournament uuid, p_items jsonb, p_guest_fee numeric)
returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare ids uuid[];
begin
  if valid_champ_guest_fee(p_guest_fee) is not true then raise exception 'invalid guest fee' using errcode = '22023'; end if;
  ids := match_rsvp_create_series(p_club, p_tournament, p_items);
  if exists (select 1 from unnest(ids) v(id) where not champ_guest_scope(v.id, false)) then
    raise exception 'invalid guest fee' using errcode = '22023';
  end if;
  update matches set guest_fee = p_guest_fee where id = any(ids);
  return ids;
end $$;
revoke execute on function match_rsvp_create_guest_series(uuid, uuid, jsonb, numeric) from public, anon;
grant execute on function match_rsvp_create_guest_series(uuid, uuid, jsonb, numeric) to authenticated;

create or replace function match_guest_fee_assign(m uuid, p_guest_fee numeric) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare c uuid; mt matches;
begin
  c := club_event_assert_admin();
  select * into mt from matches where id = m and club_id = c for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if not champ_guest_scope(m, true) and not (mt.lifecycle_status is not distinct from 'draft'
      and champ_guest_scope(m, false)
      and exists (select 1 from tournaments t where t.id = mt.tournament_id and t.status = 'active')) then
    raise exception 'guest fee unavailable' using errcode = '55000';
  end if;
  if valid_champ_guest_fee(p_guest_fee) is not true then raise exception 'invalid guest fee' using errcode = '22023'; end if;
  update matches set guest_fee = p_guest_fee where id = m;
  if mt.lifecycle_status = 'draft' then return 0; end if;
  return champ_guest_sync(m);
end $$;

revoke execute on function champ_guest_scope(uuid, boolean), champ_guest_eligible(uuid), champ_guest_sync(uuid, boolean),
  valid_champ_guest_fee(numeric) from public, anon, authenticated;
revoke execute on function match_guest_fee_assign(uuid, numeric),
  match_rsvp_create_guest_draft(uuid, text, text, text, timestamptz, text, text, text, uuid, numeric) from public, anon;
grant execute on function match_guest_fee_assign(uuid, numeric),
  match_rsvp_create_guest_draft(uuid, text, text, text, timestamptz, text, text, text, uuid, numeric) to authenticated;

create or replace function save_match(m uuid, g uuid, d date, opp text, gf int, ga int, roster jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare grp groups; mt matches; el jsonb; pid uuid; v_played boolean; v_goals int; v_best boolean; bests int := 0; v_rating int; v_has_rating boolean;
        club uuid; uclub uuid; adm boolean := is_admin();
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if g is not null then
    select * into grp from groups where id = g;
    if grp.id is null then raise exception 'group not found'; end if;
    club := grp.club_id;
  end if;
  if m is not null then
    select * into mt from matches where id = m;
    if mt.id is null then raise exception 'match not found'; end if;
    club := mt.club_id;
  elsif g is null then
    raise exception 'group required';
  end if;
  if not adm and not (g is not null and is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- 0225: клуб матча (или группы нового матча) должен быть клубом пользователя; администратор с неопределимым клубом работает как раньше
  uclub := club_event_current_club();
  if uclub is distinct from club and (uclub is not null or not adm) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- 0227: строка матча блокируется до проверки статуса: запись результата сериализуется с match_rsvp_cancel/reschedule (они берут ту же блокировку)
  if m is not null then
    select * into mt from matches where id = m for update;
    if mt.id is null then raise exception 'match not found'; end if;
  end if;
  -- 0227: результат не принимается у черновика и отменённого матча с подтверждением (клуб проверен выше)
  if m is not null and mt.lifecycle_status = 'draft' then raise exception 'match is a draft' using errcode = '55000'; end if;
  if m is not null and mt.lifecycle_status = 'cancelled' then raise exception 'match is cancelled' using errcode = '55000'; end if;
  if (gf is null) <> (ga is null) then raise exception 'score incomplete'; end if;
  if gf < 0 or ga < 0 then raise exception 'invalid score'; end if;
  if gf is not null and d > tbilisi_day(now()) then raise exception 'result for future match'; end if;
  if jsonb_typeof(roster) <> 'array' then raise exception 'roster must be an array'; end if;

  if m is null then
    insert into matches (club_id, played_on, team, opponent, goals_for, goals_against)
      values (club, d, regexp_replace(grp.name, '-[A-Z]$', ''), nullif(trim(opp), ''), gf, ga) returning * into mt;
  else
    if not adm and mt.club_id <> grp.club_id then raise exception 'match is not of this group' using errcode = '42501'; end if;
    update matches set played_on = d, opponent = nullif(trim(opp), ''), goals_for = gf, goals_against = ga where id = m returning * into mt;
  end if;

  -- лучший игрок один: прежнего снимаем, если в составе назван новый
  if exists (select 1 from jsonb_array_elements(roster) e where coalesce((e->>'best')::boolean, false)) then
    update match_players set best = false where match_id = mt.id and best;
  end if;

  for el in select * from jsonb_array_elements(roster) loop
    pid := (el->>'player_id')::uuid;
    v_played := coalesce((el->>'played')::boolean, false);
    v_goals := coalesce((el->>'goals')::int, 0);
    v_best := coalesce((el->>'best')::boolean, false);
    -- 0223: оценка тренера 1-5; без ключа performance_rating прежняя оценка строки остаётся (старый клиент её не стирает)
    v_has_rating := el ? 'performance_rating';
    v_rating := nullif(el->>'performance_rating', '')::int;
    if v_rating is not null and v_rating not between 1 and 5 then raise exception 'invalid rating'; end if;
    if v_rating is not null and not v_played then raise exception 'rating without playing'; end if;
    if v_goals < 0 then raise exception 'invalid goals'; end if;
    if v_goals > 0 and not v_played then raise exception 'goals without playing'; end if;
    if v_best and not v_played then raise exception 'best player must have played'; end if;
    if v_best then bests := bests + 1; end if;
    if bests > 1 then raise exception 'only one best player'; end if;
    if adm or is_any_coach() then
      if not exists (select 1 from players where id = pid and club_id = club) then raise exception 'player not in club'; end if;
    elsif not (exists (select 1 from players where id = pid and group_id = g) or exists (select 1 from match_fees where match_id = mt.id and player_id = pid)) then
      raise exception 'player not in group';
    end if;
    insert into match_players (match_id, player_id, played, goals, best, performance_rating) values (mt.id, pid, v_played, v_goals, v_best, v_rating)
      on conflict (match_id, player_id) do update set played = excluded.played, goals = excluded.goals, best = excluded.best,
        performance_rating = case when v_has_rating then excluded.performance_rating else match_players.performance_rating end;
  end loop;

  if gf is not null and (select coalesce(sum(goals), 0) from match_players where match_id = mt.id and played) > gf then
    raise exception 'goals exceed team score';
  end if;
  perform champ_guest_sync(mt.id);
  -- 0233: взнос только с игравших: неигравшие без оплат снимаются, игравшим без строки назначается сумма матча
  perform match_fees_apply_played(mt.id);
  perform apply_match_points(mt.id);
  return mt.id;
end $$;

create or replace function remove_match_player(m uuid, p uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare was_best boolean; mclub uuid; uclub uuid;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select club_id into mclub from matches where id = m for update;
  if not found then raise exception 'match not found'; end if;
  uclub := club_event_current_club();
  if uclub is distinct from mclub and (uclub is not null or not is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from match_players where match_id = m and player_id = p) then raise exception 'player not in match'; end if;
  select best into was_best from match_players where match_id = m and player_id = p;
  if coalesce(was_best, false) then perform set_config('app.match_best_removed', m::text, true); end if;
  update match_players set played = false, goals = 0, best = false, performance_rating = null where match_id = m and player_id = p;
  delete from match_players where match_id = m and player_id = p;
  perform champ_guest_sync(m, false);
end $$;

create or replace function match_fee_add(m uuid, ids uuid[], amt numeric) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt matches; n int;
begin
  perform match_assert_fees(m);
  if amt is null or amt < 0 then raise exception 'invalid fee'; end if;
  select * into mt from matches where id = m for update;
  if mt.id is null then raise exception 'match not found'; end if;
  if champ_guest_scope(m, false) then raise exception 'use guest fee assignment' using errcode = '22023'; end if;
  insert into match_fees (match_id, player_id, amount)
    select m, p.id, amt from players p where p.id = any (ids) and p.club_id = mt.club_id
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.match_set_fee(m uuid, amt numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.match_assert_fees(m);
  if amt is null or amt < 0 then raise exception 'invalid fee'; end if;
  perform 1 from public.matches where id = m for update;
  if champ_guest_scope(m, false) then raise exception 'use guest fee assignment' using errcode = '22023'; end if;
  perform 1 from public.match_fees f where f.match_id = m order by f.player_id for update;
  update public.match_fees f set amount = amt
   where f.match_id = m and not f.paid
     and not exists (select 1 from public.match_payments p where p.match_id = m and p.player_id = f.player_id);
end $$;
