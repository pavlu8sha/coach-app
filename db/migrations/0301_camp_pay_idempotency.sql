-- #725 / #870: explicit operation key for new callers, without changing old clients or refund.
-- The 6-argument camp_pay remains intact until a separate, coordinated removal.
create function public.camp_pay(pid uuid, amt numeric, k text, d date, mth text, cmt text, req uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.current_user_id(); adm boolean := public.is_admin();
  cp public.camp_participants; ex public.camp_payments; cid uuid; loc text; rid uuid;
  a numeric; method_norm text := nullif(btrim(mth), ''); comment_norm text := nullif(btrim(cmt), '');
begin
  if actor is null or not (adm or exists (
    select 1 from public.location_admins la where la.user_id = actor
  )) then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.camp_id into cid from public.camp_participants p where p.id = pid;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  select c.location into loc from public.camps c where c.id = cid for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if not adm and not exists (
    select 1 from public.location_admins la where la.user_id = actor and la.location = loc
  ) then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.* into cp from public.camp_participants p where p.id = pid and p.camp_id = cid for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  if d is null then raise exception 'paid date required' using errcode = '22023'; end if;
  if k is null or k not in ('booking', 'payment') then raise exception 'bad kind' using errcode = '22023'; end if;
  a := round(amt, 2);
  if a is null or a <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;

  -- A retry can succeed after the participation changes status. Only a fresh write requires registered.
  select p.* into ex from public.camp_payments p where p.recorded_by = actor and p.request_id = req;
  if not found then
    if cp.status <> 'registered' then raise exception 'not registered' using errcode = '22023'; end if;
    insert into public.camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method, comment, request_id)
    values (cid, pid, cp.player_id, a, d, k, method_norm, comment_norm, req)
    on conflict (recorded_by, request_id) where request_id is not null do nothing
    returning id into rid;
    if rid is not null then return jsonb_build_object('id', rid, 'duplicate', false); end if;
    -- A concurrent request on another camp can win the same actor-scoped key.
    select p.* into ex from public.camp_payments p where p.recorded_by = actor and p.request_id = req;
    if not found then raise exception 'request id conflict' using errcode = '40001'; end if;
  end if;
  if ex.camp_id = cid and ex.participant_id = pid and ex.amount = a and ex.paid_on = d and ex.kind = k
     and ex.method is not distinct from method_norm and ex.comment is not distinct from comment_norm then
    return jsonb_build_object('id', ex.id, 'duplicate', true);
  end if;
  raise exception 'request id reused' using errcode = '22023';
end $$;

revoke execute on function public.camp_pay(uuid,numeric,text,date,text,text,uuid) from public, anon, service_role;
grant execute on function public.camp_pay(uuid,numeric,text,date,text,text,uuid) to authenticated;
