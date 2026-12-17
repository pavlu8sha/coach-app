-- Pre-use rollback only. Refuse to lose explicit guest configurations or provenance.
begin;
lock table public.matches, public.match_fees in access exclusive mode;
do $$
begin
  if exists (select 1 from public.matches where guest_fee is not null)
     or exists (select 1 from public.match_fees where is_champ_guest) then
    raise exception '0304 has live data; use a forward fix preserving guest configurations and fees';
  end if;
end $$;

create or replace function save_match(m uuid, g uuid, d date, opp text, gf int, ga int, roster jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare grp groups; mt matches; el jsonb; pid uuid; v_played boolean; v_goals int; v_best boolean; bests int := 0; v_rating int; v_has_rating boolean;
        club uuid; uclub uuid; adm boolean := is_admin(); ev_kind text; gfee numeric;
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
  -- 0155: гость чемпионата или фестиваля (отмечен «Играл», но не заявлен ни в одной команде этого чемпионата) получает разовый взнос за матч.
  -- Взнос события не меняется. Сумма из настройки клуба matches.guestFee. Оплаченные и со скидкой строки не трогаем.
  if mt.tournament_id is not null and mt.kind is distinct from 'friendly' then
    select t.kind into ev_kind from tournaments t where t.id = mt.tournament_id;
    if ev_kind in ('championship', 'festival') then
      gfee := guest_match_fee(mt.club_id);
      for el in select * from jsonb_array_elements(roster) loop
        pid := (el->>'player_id')::uuid;
        if event_player_covered(mt.tournament_id, pid) then continue; end if;
        if coalesce((el->>'played')::boolean, false) then
          insert into match_fees (match_id, player_id, amount) values (mt.id, pid, gfee) on conflict (match_id, player_id) do nothing;
        else
          delete from match_fees f where f.match_id = mt.id and f.player_id = pid and not f.paid and f.amount = gfee
            and not exists (select 1 from match_payments x where x.match_id = mt.id and x.player_id = pid);
        end if;
      end loop;
    end if;
  end if;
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
  select club_id into mclub from matches where id = m;
  if not found then raise exception 'match not found'; end if;
  uclub := club_event_current_club();
  if uclub is distinct from mclub and (uclub is not null or not is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from match_players where match_id = m and player_id = p) then raise exception 'player not in match'; end if;
  select best into was_best from match_players where match_id = m and player_id = p;
  if coalesce(was_best, false) then perform set_config('app.match_best_removed', m::text, true); end if;
  update match_players set played = false, goals = 0, best = false, performance_rating = null where match_id = m and player_id = p;
  delete from match_players where match_id = m and player_id = p;
end $$;

create or replace function match_fee_add(m uuid, ids uuid[], amt numeric) returns int
language plpgsql security definer set search_path = public as $$
declare mt matches; n int;
begin
  perform match_assert_fees(m);
  if amt is null or amt < 0 then raise exception 'invalid fee'; end if;
  select * into mt from matches where id = m;
  if mt.id is null then raise exception 'match not found'; end if;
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
  perform 1 from public.match_fees f where f.match_id = m order by f.player_id for update;
  update public.match_fees f set amount = amt
   where f.match_id = m and not f.paid
     and not exists (select 1 from public.match_payments p where p.match_id = m and p.player_id = f.player_id);
end $$;

create or replace function champ_guest_ids(m uuid) returns table (player_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  perform event_assert_admin();
  return query
    select mp.player_id
      from matches x
      join tournaments t on t.id = x.tournament_id
      join match_players mp on mp.match_id = x.id and mp.played
     where x.id = m and t.kind in ('championship', 'festival') and x.kind is distinct from 'friendly'
       and not event_player_covered(x.tournament_id, mp.player_id);
end $$;

drop trigger if exists guard_champ_guest_fee_input on public.match_fees;
drop trigger if exists guard_champ_guest_match_input on public.matches;
drop function public.guard_champ_guest_fee_input(), public.guard_champ_guest_match_input();
drop function public.match_guest_fee_status(uuid), public.match_guest_fee_assign(uuid, numeric),
  public.match_rsvp_create_guest_draft(uuid, text, text, text, timestamptz, text, text, text, uuid, numeric),
  public.match_rsvp_create_guest_series(uuid, uuid, jsonb, numeric);
drop function public.champ_guest_sync(uuid, boolean), public.champ_guest_eligible(uuid),
  public.champ_guest_scope(uuid, boolean), public.valid_champ_guest_fee(numeric);
alter table public.match_fees drop column is_champ_guest;
alter table public.matches drop column guest_fee;
commit;
