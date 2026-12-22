-- 0377 #1236 этап 3д: функции турниров сверяют клуб турнира (#772; docs/CLUB_ISOLATION_EVENTS_ACCEPTANCE.md, Т1–Т7).
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0376) и дополнены только
-- проверкой клуба (строка «0377:» через assert_my_club из 0376), фильтром списка и клубом нового турнира (event_create).
-- Откат: db/ops/rollback-0377-club-isolation-events.sql. Требует 0376 (assert_my_club).

CREATE OR REPLACE FUNCTION public.event_roster_add(t uuid, ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ev tournaments;
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform event_assert_staff();
  select * into ev from tournaments where id = t;
  if ev.id is null then raise exception 'event not found'; end if;
  insert into tournament_fees (tournament_id, player_id, amount)
    select t, p.id, ev.fee from players p where p.id = any (ids) and p.club_id = ev.club_id
    on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.event_roster_remove(t uuid, pid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform public.event_assert_staff();
  -- 0281: оплата отменяется строкой с минусом, поэтому смотрим на итог, а не на наличие строк; флаг paid (импорт) тоже запрещает.
  perform 1 from public.tournament_fees f where f.tournament_id = t and f.player_id = pid for update;
  if exists (select 1 from public.tournament_fees where tournament_id = t and player_id = pid and paid)
     or coalesce((select sum(x.amount) from public.tournament_payments x where x.tournament_id = t and x.player_id = pid), 0) <> 0 then
    raise exception 'fee already paid';
  end if;
  delete from public.tournament_fees where tournament_id = t and player_id = pid;
end $function$;

CREATE OR REPLACE FUNCTION public.event_add_game(t uuid, d date, opp text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ev tournaments; mid uuid;
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform event_assert_staff();
  select * into ev from tournaments where id = t;
  if ev.id is null then raise exception 'event not found'; end if;
  insert into matches (club_id, played_on, team, opponent, kind, tournament_id)
    values (ev.club_id, d, ev.team, nullif(trim(opp), ''), 'game', t) returning id into mid;
  return mid;
end $function$;

CREATE OR REPLACE FUNCTION public.event_set_fee(t uuid, amt numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare old numeric;
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform public.event_assert_admin();
  if amt is null or amt < 0 then raise exception 'invalid fee'; end if;
  select t0.fee into old from public.tournaments t0 where t0.id = t for no key update;
  if not found then raise exception 'event not found'; end if;
  perform 1 from public.tournament_fees f where f.tournament_id = t order by f.player_id for update;
  update public.tournaments set fee = amt where id = t;
  update public.tournament_fees f set amount = amt
   where f.tournament_id = t and f.amount = old and not f.paid
     and not exists (select 1 from public.tournament_payments p where p.tournament_id = t and p.player_id = f.player_id);
end $function$;

CREATE OR REPLACE FUNCTION public.event_fees(t uuid)
 RETURNS TABLE(player_id uuid, full_name text, group_name text, due numeric, paid numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform event_assert_admin();
  return query
    select f.player_id, p.full_name, g.name, f.amount, tp_paid(t, f.player_id)
      from tournament_fees f join players p on p.id = f.player_id left join groups g on g.id = p.group_id
     where f.tournament_id = t
     order by p.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.event_payments(t uuid)
 RETURNS TABLE(id uuid, player_id uuid, full_name text, amount numeric, paid_on date, method text, comment text, cancelled boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform event_assert_admin();
  return query
    select x.id, x.player_id, p.full_name, x.amount, x.paid_on, x.method, x.comment,
           (x.cancels is not null or exists (select 1 from tournament_payments c where c.cancels = x.id))
      from tournament_payments x join players p on p.id = x.player_id
     where x.tournament_id = t
     order by x.paid_on desc, x.created_at desc;
end $function$;

CREATE OR REPLACE FUNCTION public.event_pay(t uuid, ids uuid[], amt numeric, d date, mth text, cmt text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare uids uuid[]; pid uuid; f public.tournament_fees; a numeric; n int := 0;
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform public.event_assert_admin();
  if ids is null or cardinality(ids) = 0 or cardinality(ids) > 60 then raise exception 'bad selection' using errcode = '22023'; end if;
  if amt is not null and amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct x order by x), '{}') into uids from unnest(ids) x;
  foreach pid in array uids loop
    select * into f from public.tournament_fees where tournament_id = t and player_id = pid for update;
    if not found then raise exception 'player not in event' using errcode = 'P0002'; end if;
    a := coalesce(amt, f.amount - public.tp_paid(t, pid));
    if a > 0 then
      if f.paid and f.amount > 0 and not exists (select 1 from public.tournament_payments x where x.tournament_id = t and x.player_id = pid) then
        insert into public.tournament_payments (tournament_id, player_id, amount, paid_on, method, comment)
          values (t, pid, f.amount, current_date, 'import', 'Оплата из импорта');
      end if;
      insert into public.tournament_payments (tournament_id, player_id, amount, paid_on, method, comment)
        values (t, pid, a, coalesce(d, current_date), nullif(trim(mth), ''), nullif(trim(cmt), ''));
      perform public.event_fee_recalc(t, pid);
      n := n + 1;
    end if;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.event_pay_req(req uuid, t uuid, ids uuid[], amt numeric, d date, mth text, cmt text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform public.event_assert_admin();
  return public.fee_pay_request_run(req, 'event', t, ids, amt, d, mth, cmt);
end $function$;

CREATE OR REPLACE FUNCTION public.event_cancel_payment(payid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare p public.tournament_payments;
begin
  perform public.assert_my_club(public.club_of_tournament((select tournament_id from public.tournament_payments where id = payid)));  -- 0377: строка своего клуба
  perform public.event_assert_admin();
  select * into p from public.tournament_payments where id = payid;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  perform 1 from public.tournament_fees f where f.tournament_id = p.tournament_id and f.player_id = p.player_id for update;
  if not found then raise exception 'not cancellable' using errcode = '22023'; end if;
  if p.amount <= 0 or p.cancels is not null or exists (select 1 from public.tournament_payments where cancels = payid) then
    raise exception 'not cancellable' using errcode = '22023';
  end if;
  insert into public.tournament_payments (tournament_id, player_id, amount, paid_on, comment, cancels)
    values (p.tournament_id, p.player_id, -p.amount, current_date, 'Отмена оплаты', payid);
  perform public.event_fee_recalc(p.tournament_id, p.player_id);
end $function$;

CREATE OR REPLACE FUNCTION public.event_roster(t uuid)
 RETURNS TABLE(player_id uuid, full_name text, group_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform event_assert_staff();
  return query
    select p.id, p.full_name, g.name
      from tournament_fees f join players p on p.id = f.player_id left join groups g on g.id = p.group_id
     where f.tournament_id = t
     order by p.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.event_set_status(t uuid, s text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare cur text;
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if s not in ('active', 'finished') then raise exception 'invalid status'; end if;
  select status into cur from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if cur = 'cancelled' then raise exception 'event cancelled'; end if;
  update public.tournaments set status = s where id = t;
end $function$;

CREATE OR REPLACE FUNCTION public.event_discount(t uuid, pid uuid, due numeric, why text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare old_due numeric;
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  perform public.event_assert_admin();
  if due is null or due < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if length(trim(coalesce(why, ''))) < 3 then raise exception 'discount needs reason' using errcode = '22023'; end if;
  select amount into old_due from public.tournament_fees where tournament_id = t and player_id = pid for update;
  if not found then raise exception 'player not in event' using errcode = 'P0002'; end if;
  if old_due = due then return; end if;
  update public.tournament_fees set amount = due where tournament_id = t and player_id = pid;
  insert into public.fee_discount_log (kind, ref_id, player_id, old_amount, new_amount, reason, created_by)
    values ('event', t, pid, old_due, due, trim(why), public.current_user_id());
  perform public.event_fee_recalc(t, pid);
end $function$;

CREATE OR REPLACE FUNCTION public.event_cancel(t uuid, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare cur text; r text := nullif(trim(coalesce(reason, '')), '');
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if r is null then raise exception 'reason required'; end if;
  if char_length(r) > 200 then raise exception 'reason too long'; end if;
  select status into cur from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if cur = 'cancelled' then raise exception 'already cancelled'; end if;
  update public.tournaments set status = 'cancelled', cancel_reason = r, cancelled_at = now() where id = t;
end $function$;

CREATE OR REPLACE FUNCTION public.event_restore(t uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare cur text;
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select status into cur from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if cur <> 'cancelled' then raise exception 'not cancelled'; end if;
  update public.tournaments set status = 'active', cancel_reason = null, cancelled_at = null where id = t;
end $function$;

CREATE OR REPLACE FUNCTION public.event_delete(t uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform public.assert_my_club(public.club_of_tournament(t));  -- 0377: строка своего клуба
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if exists (select 1 from public.matches where tournament_id = t)
     or exists (select 1 from public.tournament_payments where tournament_id = t)
     or exists (select 1 from public.tournament_fees where tournament_id = t and paid) then
    raise exception 'event not empty';
  end if;
  delete from public.tournaments where id = t;
end $function$;

CREATE OR REPLACE FUNCTION public.set_match_team_group(m uuid, g uuid, exact boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mt matches; grp groups;
begin
  perform public.assert_my_club(public.club_of_match(m));
  perform public.assert_my_club(public.club_of_group(g));  -- 0377: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into mt from matches where id = m for update;
  if mt.id is null then raise exception 'match not found'; end if;
  select * into grp from groups where id = g;
  if grp.id is null then raise exception 'group not found'; end if;
  if mt.tournament_id is not null then raise exception 'tournament match'; end if;
  if grp.club_id <> mt.club_id or regexp_replace(grp.name, '-[A-Z]$', '') <> regexp_replace(mt.team, '-[A-Z]$', '')
     or (mt.team ~ '-[A-Z]$' and mt.team <> grp.name) then
    raise exception 'group not in match team';
  end if;
  update matches set team = case when exact then grp.name else regexp_replace(grp.name, '-[A-Z]$', '') end where id = m;
end $function$;

CREATE OR REPLACE FUNCTION public.event_create(k text, tm text, nm text, d date, fee numeric, copy_from uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare club uuid; tid uuid; amount numeric(10,2) := 0;
begin
  perform public.assert_my_club(public.club_of_tournament(copy_from));  -- 0377: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if k not in ('championship', 'festival', 'cup') then raise exception 'invalid kind'; end if;
  if nullif(trim(tm), '') is null then raise exception 'team required'; end if;
  club := public.my_club();  -- 0377: турнир в клубе администратора, не по имени группы и не в первом клубе базы
  if club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if fee is not null then
    if fee < 0 then raise exception 'invalid fee'; end if;
    amount := fee;
  end if;
  insert into tournaments (club_id, team, kind, name, fee, starts_on)
    values (club, trim(tm), k, nullif(trim(nm), ''), amount, d) returning id into tid;
  if copy_from is not null then
    insert into tournament_fees (tournament_id, player_id, amount)
      select tid, f.player_id, amount from tournament_fees f where f.tournament_id = copy_from
      on conflict do nothing;
  end if;
  return tid;
end $function$;

CREATE OR REPLACE FUNCTION public.event_list()
 RETURNS TABLE(id uuid, team text, kind text, name text, starts_on date, players integer, games integer, status text, cancel_reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform event_assert_staff();
  return query
    select t.id, t.team, t.kind, t.name, t.starts_on,
           (select count(*)::int from tournament_fees f where f.tournament_id = t.id),
           (select count(*)::int from matches m where m.tournament_id = t.id),
           t.status, t.cancel_reason
      from tournaments t
     where t.club_id = public.my_club()  -- 0377: только турниры своего клуба
     order by t.starts_on desc nulls last, t.name;
end $function$;
