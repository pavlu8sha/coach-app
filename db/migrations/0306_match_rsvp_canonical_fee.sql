-- #844: ordinary RSVP fee from locked matches.fee. Keep 0304 competition paths and 0303 lock order.
begin;

create or replace function match_fee_add(m uuid, ids uuid[], amt numeric) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt matches; n int; effective_fee numeric := amt;
begin
  perform match_assert_fees(m);
  select * into mt from matches where id = m for update;
  if mt.id is null then raise exception 'match not found'; end if;
  if champ_guest_scope(m, false) then raise exception 'use guest fee assignment' using errcode = '22023'; end if;
  if mt.lifecycle_status <> 'legacy' or exists (select 1 from match_invitations i where i.match_id = m) then
    if mt.lifecycle_status in ('draft', 'cancelled') or rsvp_fee_allowed(mt.kind, mt.tournament_id) is not true
       or mt.fee is null or mt.fee = 'NaN'::numeric or mt.fee <= 0 then return 0; end if;
    effective_fee := mt.fee;
  elsif amt is null or amt < 0 then
    raise exception 'invalid fee';
  end if;
  insert into match_fees (match_id, player_id, amount)
    select m, p.id, effective_fee from players p where p.id = any (ids) and p.club_id = mt.club_id
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.match_set_fee(m uuid, amt numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt public.matches;
begin
  perform public.match_assert_fees(m);
  select * into mt from public.matches where id = m for update;
  if champ_guest_scope(m, false) then raise exception 'use guest fee assignment' using errcode = '22023'; end if;
  if mt.lifecycle_status <> 'legacy' or exists (select 1 from public.match_invitations i where i.match_id = m) then
    raise exception 'fee is managed in match details' using errcode = '22023';
  end if;
  if amt is null or amt < 0 then raise exception 'invalid fee'; end if;
  perform 1 from public.match_fees f where f.match_id = m order by f.player_id for update;
  update public.match_fees f set amount = amt
   where f.match_id = m and not f.paid
     and not exists (select 1 from public.match_payments p where p.match_id = m and p.player_id = f.player_id);
end $$;

commit;
