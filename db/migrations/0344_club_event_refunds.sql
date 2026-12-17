-- #1228. A refund records money already returned. No data backfill, transfer or automatic refund.
begin;
-- cancels is the original receipt reference understood by the #719 resolver. Historical
-- reversals stay one-per-original; event partial refunds are many per original.
alter table public.service_payments drop constraint service_payments_cancels_key;
create unique index service_payments_single_reversal on public.service_payments(cancels)
  where cancels is not null and not(kind='event' and op='refund');
create index service_payments_event_refund_source on public.service_payments(cancels) where kind='event' and op='refund';
alter table public.service_payments drop constraint service_payments_event_op_check, drop constraint service_payments_op_kind_check;
alter table public.service_payments add constraint service_payments_event_op_check check(kind <> 'event' or
  (op='payment' and cancels is null and note is null) or
  (op='refund' and cancels is not null and note is not null and length(btrim(note)) between 3 and 200 and request_id is not null)),
  add constraint service_payments_op_kind_check check(
  (op not in ('opening_balance','refund') or kind='equipment' or (op='refund' and kind='event'))
  and (op <> 'refund' or kind='event' or cancels is null));

-- Cash needs the separate #719 funding / settlement workflow (0325/0326).
-- Recording does not guess which holder actually paid, or confirm any movement for them.
create function public.club_event_refund_cash_ready() returns boolean language sql stable security invoker set search_path='' as $$
  select to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') is not null
     and to_regprocedure('public.cash_settlement_overview()') is not null
$$;
revoke all on function public.club_event_refund_cash_ready() from public, anon, authenticated, service_role;
grant execute on function public.club_event_refund_cash_ready() to authenticated;

-- Expose only the amount this caller can return from this undisputed receipt.
-- Do not return the aggregate balance, identity or any other holder's eligibility.
create function public.club_event_refund_cash_limit(p_payment uuid) returns numeric
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_user_id(); c uuid; recv boolean; available numeric; received numeric; refunded numeric;
begin
  if actor is null or not public.is_admin() or not public.club_event_refund_cash_ready() then return 0; end if;
  c:=public.club_event_current_club();
  if c is null then return 0; end if;
  select sp.amount into received from public.service_payments sp
    join public.club_events ce on ce.id=sp.ref_id and ce.club_id=c and ce.status<>'deleted'
    join public.players pl on pl.id=sp.player_id and pl.club_id=c
    where sp.id=p_payment and sp.kind='event' and sp.op='payment' and sp.method='Наличные';
  if not found then return 0; end if;

  recv:=owner_private.cash_is_owner();
  if recv then
    if owner_private.cash_receiver_club() is distinct from c then return 0; end if;
  else
    -- Event access has a legacy single-club fallback; cash custody requires the
    -- explicit same-club assignment used by cash_admin_club().
    if not exists(select 1 from public.users u where u.id=actor and u.club_id=c) then return 0; end if;
    if owner_private.cash_admin_club() is distinct from c then return 0; end if;
  end if;
  if not exists(select 1 from owner_private.cash_sources(c) s
     where s.stype='service_payments' and s.sid=p_payment and not s.disputed and (recv or s.holder_id=actor))
  then return 0; end if;

  select coalesce(-sum(amount),0) into refunded from public.service_payments
    where kind='event' and op='refund' and cancels=p_payment;
  if recv then available:=owner_private.cash_receiver_free(c);
  else available:=owner_private.cash_admin_free(c,actor); end if;
  return greatest(0,least(received-refunded,coalesce(available,0)));
end $$;
revoke all on function public.club_event_refund_cash_limit(uuid) from public,anon,authenticated,service_role;
grant execute on function public.club_event_refund_cash_limit(uuid) to authenticated;

-- Keep the established payment guard unchanged: split trigger branches. The new guard
-- also protects direct internal writers; never accept a caller-supplied total.
drop trigger service_payments_event_guard on public.service_payments;
create trigger service_payments_event_guard before insert on public.service_payments
  for each row when(new.kind='event' and new.op is distinct from 'refund') execute function public.service_payments_event_guard();
create function public.event_refund_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare c uuid:=public.club_event_assert_admin(); src public.service_payments; previously numeric;
begin
  -- The aggregate below needs a fresh snapshot after the source lock. PostgREST's normal
  -- READ COMMITTED provides one; reject frozen snapshots rather than risk a double return.
  if current_setting('transaction_isolation') not in ('read committed','read uncommitted') then
    raise exception 'refund requires read committed' using errcode='25001'; end if;
  if new.request_id is null or new.cancels is null or new.paid_on is null or length(btrim(coalesce(new.note,''))) not between 3 and 200
     or new.amount is null or new.amount::text in ('NaN','Infinity','-Infinity') or new.amount >= 0 then raise exception 'bad refund' using errcode='22023'; end if;
  perform public.service_method_ok(new.method);
  perform 1 from public.club_events where id=new.ref_id and club_id=c and status<>'deleted' for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from public.club_event_participants where event_id=new.ref_id and player_id=new.player_id for share;
  if not found then raise exception 'participant not found' using errcode='P0002'; end if;
  perform 1 from public.players where id=new.player_id and club_id=c for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select * into src from public.service_payments where id=new.cancels and kind='event' and op='payment'
    and ref_id=new.ref_id and player_id=new.player_id for update;
  if not found then raise exception 'refund source unavailable' using errcode='22023'; end if;
  if new.paid_on<src.paid_on or new.paid_on>public.tbilisi_day(now()) then raise exception 'bad refund date' using errcode='22023'; end if;
  if src.method is distinct from new.method then raise exception 'refund method mismatch' using errcode='22023'; end if;
  if new.method='Наличные' and not public.club_event_refund_cash_ready() then
    raise exception 'cash funding unavailable' using errcode='55000'; end if;
  select coalesce(-sum(amount),0) into previously from public.service_payments where kind='event' and op='refund' and cancels=src.id;
  if -new.amount>src.amount-previously then raise exception 'refund exceeds remainder' using errcode='22023'; end if;
  return new;
end $$;
revoke all on function public.event_refund_guard() from public,anon,authenticated,service_role;
create trigger service_payments_event_refund_guard before insert on public.service_payments for each row
  when(new.kind='event' and new.op='refund') execute function public.event_refund_guard();

-- #719 separates the financial fact from confirmation of which holder funded it.
-- Never infer the actual payer from the original payment or the staff recording it.
create policy event_payment_same_club on public.service_payments as restrictive for select to authenticated
  using (kind<>'event' or exists(select 1 from public.club_events e where e.id=ref_id and e.club_id=public.club_event_current_club()));
create function public.club_event_record_refund(p_event uuid,p_player uuid,p_payment uuid,p_amount numeric,p_method text,p_date date,p_reason text,p_request uuid,p_cash_issued_by_me boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare c uuid:=public.club_event_assert_admin(); actor uuid:=public.current_user_id(); src public.service_payments; old public.service_payments; rid uuid; cash_limit numeric;
begin
  if p_request is null or p_payment is null or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity')
     or p_amount<=0 or p_amount>=100000000 or p_amount<>round(p_amount,2) then raise exception 'bad amount' using errcode='22023'; end if;
  p_reason:=btrim(p_reason); p_method:=btrim(p_method);
  if length(coalesce(p_reason,'')) not between 3 and 200 then raise exception 'refund reason required' using errcode='22023'; end if;
  perform public.service_method_ok(p_method);
  perform 1 from public.club_events where id=p_event and club_id=c and status<>'deleted' for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from public.club_event_participants where event_id=p_event and player_id=p_player for update;
  if not found then raise exception 'participant not found' using errcode='P0002'; end if;
  select * into src from public.service_payments where id=p_payment and kind='event' and op='payment' and ref_id=p_event and player_id=p_player for update;
  if not found then raise exception 'refund source unavailable' using errcode='22023'; end if;
  if src.method is distinct from p_method then raise exception 'refund method mismatch' using errcode='22023'; end if;
  if p_method='Наличные' and p_cash_issued_by_me is not true then
    raise exception 'cash issuer confirmation required' using errcode='22023'; end if;
  select * into old from public.service_payments where recorded_by=actor and request_id=p_request;
  if found then
    if old.kind='event' and old.op='refund' and old.cancels=p_payment and old.ref_id=p_event and old.player_id=p_player and old.amount=-p_amount
       and old.paid_on=p_date and old.method=p_method and old.note=p_reason then return old.id; end if;
    raise exception 'request id reused' using errcode='22023';
  end if;
  -- Replays return above without funding again, even after the holder's balance reaches zero.
  if p_method='Наличные' then
    if not public.club_event_refund_cash_ready() then raise exception 'cash funding unavailable' using errcode='55000'; end if;
    cash_limit:=public.club_event_refund_cash_limit(p_payment);
    if cash_limit<=0 then raise exception 'cash issuer unavailable' using errcode='55000'; end if;
    if p_amount>cash_limit then raise exception 'insufficient free balance' using errcode='22023'; end if;
  end if;
  insert into public.service_payments(kind,ref_id,player_id,op,amount,cancels,paid_on,method,note,request_id)
    values ('event',p_event,p_player,'refund',-p_amount,p_payment,p_date,p_method,p_reason,p_request) returning id into rid;
  if p_method='Наличные' then
    -- Same transaction. The canonical #719 routine locks/rechecks funds, uses this
    -- authenticated holder and creates the allocation/settlement. A failure leaves neither row.
    perform public.cash_refund_issue('service_payments',rid,p_amount,p_reason,p_request);
  end if;
  insert into public.audit_log(actor_id,action,entity,entity_id,after) values
    (actor,'club_event.refund','service_payments',rid,jsonb_build_object('original',p_payment,'amount',p_amount,'paid_on',p_date,'method',p_method));
  return rid;
end $$;
revoke all on function public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean) to authenticated;


-- Replace only the verified event clauses, never reset an existing function's ACL or search_path.
do $patch$
declare q record; ddl text;
begin
  for q in select * from (values
('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,$old$sp.op = 'payment'$old$,$new$sp.op in ('payment','refund')$new$,2),
('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,$old$'debt', greatest(price - counted, 0), 'overpay', greatest(counted - price, 0), 'overpay_added', null$old$,$new$'debt', greatest(price - (case when pt.status='cancelled' then coalesce((select sum(sp.amount) from service_payments sp where sp.kind='event' and sp.ref_id=p_event and sp.player_id=p_player and sp.op='payment'),0) else counted end), 0), 'overpay', greatest(counted - price, 0), 'overpay_added', null$new$,1),
('public.club_event_participant_set_price(uuid,numeric,text)'::regprocedure,$old$sp.op = 'payment'$old$,$new$sp.op in ('payment','refund')$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$sp.op = 'payment'$old$,$new$sp.op in ('payment','refund')$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$as counted from service_payments sp$old$,$new$as counted, coalesce(sum(sp.amount) filter(where sp.op='payment'),0) as gross, coalesce(-sum(sp.amount) filter(where sp.op='refund'),0) as refunded from service_payments sp$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$'counted', b.counted,$old$,$new$'counted', b.counted, 'gross', b.gross, 'refunded', b.refunded,$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$coalesce(pt.individual_price, ev.base_price) - b.counted$old$,$new$coalesce(pt.individual_price, ev.base_price) - case when pt.status='cancelled' then b.gross else b.counted end$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$coalesce(pt.individual_price, ev.base_price) > b.counted$old$,$new$coalesce(pt.individual_price, ev.base_price) > case when pt.status='cancelled' then b.gross else b.counted end$new$,1),
('public.club_event_get(uuid)'::regprocedure,$old$sp.op = 'payment'$old$,$new$sp.op in ('payment','refund')$new$,1),
('public.club_event_get(uuid)'::regprocedure,$old$greatest(b.price - b.counted, 0)$old$,$new$greatest(b.price - case when b.cancelled then b.gross else b.counted end, 0)$new$,1),
('public.club_event_get(uuid)'::regprocedure,$old$from (select coalesce(x.individual_price, e.base_price) as price,$old$,$new$from (select coalesce(x.individual_price, e.base_price) as price, x.status='cancelled' as cancelled,
                  coalesce((select sum(sp.amount) from service_payments sp where sp.kind='event' and sp.ref_id=e.id and sp.player_id=x.player_id and sp.op='payment'),0) as gross,$new$,1),
('public.club_dues()'::regprocedure,$old$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment'$old$,$new$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op in ('payment','refund')$new$,1),
('public.parent_dues()'::regprocedure,$old$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment'$old$,$new$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op in ('payment','refund')$new$,1),
('public.parent_dues_with_payment_status()'::regprocedure,$old$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment'$old$,$new$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op in ('payment','refund')$new$,1)) as t(fn,old_clause,new_clause,expected) loop
    ddl:=pg_get_functiondef(q.fn);
    if (length(ddl)-length(replace(ddl,q.old_clause,'')))/length(q.old_clause)<>q.expected then
      raise exception 'unexpected definition of %',q.fn; end if;
    execute replace(ddl,q.old_clause,q.new_clause);
  end loop;
end $patch$;

commit;
