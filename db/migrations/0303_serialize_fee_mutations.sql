-- #878: shared fee-row ordering for mutations, alongside 0232/0282 payment.
-- Separate lock/read statements ensure history predicates use a fresh READ COMMITTED snapshot.
-- Preserve endpoint ACLs and existing amount, payment, discount and club rules.
-- Tournament metadata uses NO KEY UPDATE to stay compatible with payment FK locks.

create or replace function public.event_discount(t uuid, pid uuid, due numeric, why text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare old_due numeric;
begin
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
end $$;

create or replace function public.match_discount(m uuid, pid uuid, due numeric, why text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare old_due numeric;
begin
  perform public.event_assert_admin();
  if due is null or due < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if length(trim(coalesce(why, ''))) < 3 then raise exception 'discount needs reason' using errcode = '22023'; end if;
  select amount into old_due from public.match_fees where match_id = m and player_id = pid for update;
  if not found then raise exception 'player not in match fees' using errcode = 'P0002'; end if;
  if old_due = due then return; end if;
  update public.match_fees set amount = due where match_id = m and player_id = pid;
  insert into public.fee_discount_log (kind, ref_id, player_id, old_amount, new_amount, reason, created_by)
    values ('match', m, pid, old_due, due, trim(why), public.current_user_id());
  perform public.match_fee_recalc(m, pid);
end $$;

create or replace function public.event_cancel_payment(payid uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.tournament_payments;
begin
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
end $$;

create or replace function public.match_cancel_payment(payid uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.match_payments;
begin
  perform public.event_assert_admin();
  select * into p from public.match_payments where id = payid;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  perform 1 from public.match_fees f where f.match_id = p.match_id and f.player_id = p.player_id for update;
  if not found then raise exception 'not cancellable' using errcode = '22023'; end if;
  if p.amount <= 0 or p.cancels is not null or exists (select 1 from public.match_payments where cancels = payid) then
    raise exception 'not cancellable' using errcode = '22023';
  end if;
  insert into public.match_payments (match_id, player_id, amount, paid_on, comment, cancels)
    values (p.match_id, p.player_id, -p.amount, current_date, 'Отмена оплаты', payid);
  perform public.match_fee_recalc(p.match_id, p.player_id);
end $$;

create or replace function public.event_set_fee(t uuid, amt numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare old numeric;
begin
  perform public.event_assert_admin();
  if amt is null or amt < 0 then raise exception 'invalid fee'; end if;
  select t0.fee into old from public.tournaments t0 where t0.id = t for no key update;
  if not found then raise exception 'event not found'; end if;
  perform 1 from public.tournament_fees f where f.tournament_id = t order by f.player_id for update;
  update public.tournaments set fee = amt where id = t;
  update public.tournament_fees f set amount = amt
   where f.tournament_id = t and f.amount = old and not f.paid
     and not exists (select 1 from public.tournament_payments p where p.tournament_id = t and p.player_id = f.player_id);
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

create or replace function public.event_roster_remove(t uuid, pid uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.event_assert_staff();
  -- 0281: оплата отменяется строкой с минусом, поэтому смотрим на итог, а не на наличие строк; флаг paid (импорт) тоже запрещает.
  perform 1 from public.tournament_fees f where f.tournament_id = t and f.player_id = pid for update;
  if exists (select 1 from public.tournament_fees where tournament_id = t and player_id = pid and paid)
     or coalesce((select sum(x.amount) from public.tournament_payments x where x.tournament_id = t and x.player_id = pid), 0) <> 0 then
    raise exception 'fee already paid';
  end if;
  delete from public.tournament_fees where tournament_id = t and player_id = pid;
end $$;

create or replace function public.match_fee_remove(m uuid, pid uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.event_assert_admin();
  perform 1 from public.match_fees f where f.match_id = m and f.player_id = pid for update;
  if public.mp_paid(m, pid) > 0 or exists (select 1 from public.match_payments where match_id = m and player_id = pid) then
    raise exception 'fee already paid';
  end if;
  delete from public.match_fees where match_id = m and player_id = pid;
end $$;

create or replace function public.rsvp_fee_drop(m uuid, p_players uuid[] default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from public.match_fees f
   where f.match_id = m and (p_players is null or f.player_id = any (p_players))
   order by f.player_id for update;
  delete from public.match_fees f
   where f.match_id = m and (p_players is null or f.player_id = any (p_players))
     and not f.paid
     and f.amount = (select x.fee from matches x where x.id = m)
     and not exists (select 1 from public.match_payments p where p.match_id = m and p.player_id = f.player_id)
     and not exists (select 1 from public.fee_discount_log l where l.kind = 'match' and l.ref_id = m and l.player_id = f.player_id);
end $$;

create or replace function public.rsvp_fee_resync(m uuid, old_fee numeric, new_fee numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old_fee is not null then
    perform 1 from public.match_fees f where f.match_id = m order by f.player_id for update;
    if new_fee is null or new_fee = 0 then
      delete from public.match_fees f
       where f.match_id = m and not f.paid and f.amount = old_fee
         and not exists (select 1 from public.match_payments p where p.match_id = m and p.player_id = f.player_id)
         and not exists (select 1 from public.fee_discount_log l where l.kind = 'match' and l.ref_id = m and l.player_id = f.player_id);
    else
      update public.match_fees f set amount = new_fee
       where f.match_id = m and not f.paid and f.amount = old_fee
         and not exists (select 1 from public.match_payments p where p.match_id = m and p.player_id = f.player_id)
         and not exists (select 1 from public.fee_discount_log l where l.kind = 'match' and l.ref_id = m and l.player_id = f.player_id);
    end if;
  end if;
  perform public.rsvp_fee_assign(m);
end $$;
