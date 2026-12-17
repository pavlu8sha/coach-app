-- Never hide a recorded refund. After first use, roll back the frontend only or roll forward.
begin;
lock table public.service_payments in share row exclusive mode;
do $$ begin if exists(select 1 from public.service_payments where kind='event' and op='refund') then raise exception 'event refunds exist; rollback refused'; end if; end $$;

-- Replace only the verified event clauses, never reset an existing function's ACL or search_path.
do $patch$
declare q record; ddl text;
begin
  for q in select * from (values
('public.parent_dues_with_payment_status()'::regprocedure,$old$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op in ('payment','refund')$old$,$new$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment'$new$,1),
('public.parent_dues()'::regprocedure,$old$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op in ('payment','refund')$old$,$new$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment'$new$,1),
('public.club_dues()'::regprocedure,$old$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op in ('payment','refund')$old$,$new$x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment'$new$,1),
('public.club_event_get(uuid)'::regprocedure,$old$from (select coalesce(x.individual_price, e.base_price) as price, x.status='cancelled' as cancelled,
                  coalesce((select sum(sp.amount) from service_payments sp where sp.kind='event' and sp.ref_id=e.id and sp.player_id=x.player_id and sp.op='payment'),0) as gross,$old$,$new$from (select coalesce(x.individual_price, e.base_price) as price,$new$,1),
('public.club_event_get(uuid)'::regprocedure,$old$greatest(b.price - case when b.cancelled then b.gross else b.counted end, 0)$old$,$new$greatest(b.price - b.counted, 0)$new$,1),
('public.club_event_get(uuid)'::regprocedure,$old$sp.op in ('payment','refund')$old$,$new$sp.op = 'payment'$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$coalesce(pt.individual_price, ev.base_price) > case when pt.status='cancelled' then b.gross else b.counted end$old$,$new$coalesce(pt.individual_price, ev.base_price) > b.counted$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$coalesce(pt.individual_price, ev.base_price) - case when pt.status='cancelled' then b.gross else b.counted end$old$,$new$coalesce(pt.individual_price, ev.base_price) - b.counted$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$'counted', b.counted, 'gross', b.gross, 'refunded', b.refunded,$old$,$new$'counted', b.counted,$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$as counted, coalesce(sum(sp.amount) filter(where sp.op='payment'),0) as gross, coalesce(-sum(sp.amount) filter(where sp.op='refund'),0) as refunded from service_payments sp$old$,$new$as counted from service_payments sp$new$,1),
('public.club_event_participants_list(uuid,text)'::regprocedure,$old$sp.op in ('payment','refund')$old$,$new$sp.op = 'payment'$new$,1),
('public.club_event_participant_set_price(uuid,numeric,text)'::regprocedure,$old$sp.op in ('payment','refund')$old$,$new$sp.op = 'payment'$new$,1),
('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,$old$'debt', greatest(price - (case when pt.status='cancelled' then coalesce((select sum(sp.amount) from service_payments sp where sp.kind='event' and sp.ref_id=p_event and sp.player_id=p_player and sp.op='payment'),0) else counted end), 0), 'overpay', greatest(counted - price, 0), 'overpay_added', null$old$,$new$'debt', greatest(price - counted, 0), 'overpay', greatest(counted - price, 0), 'overpay_added', null$new$,1),
('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,$old$sp.op in ('payment','refund')$old$,$new$sp.op = 'payment'$new$,2)) as t(fn,old_clause,new_clause,expected) loop
    ddl:=pg_get_functiondef(q.fn);
    if (length(ddl)-length(replace(ddl,q.old_clause,'')))/length(q.old_clause)<>q.expected then
      raise exception 'unexpected definition of %',q.fn; end if;
    execute replace(ddl,q.old_clause,q.new_clause);
  end loop;
end $patch$;

drop policy event_payment_same_club on public.service_payments;
drop trigger service_payments_event_refund_guard on public.service_payments;
drop trigger service_payments_event_guard on public.service_payments;
create trigger service_payments_event_guard before insert on public.service_payments for each row execute function public.service_payments_event_guard();
drop function public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean), public.event_refund_guard(), public.club_event_refund_cash_limit(uuid), public.club_event_refund_cash_ready();
drop index public.service_payments_single_reversal, public.service_payments_event_refund_source;
alter table public.service_payments drop constraint service_payments_event_op_check, drop constraint service_payments_op_kind_check;
alter table public.service_payments add constraint service_payments_cancels_key unique(cancels),
  add constraint service_payments_event_op_check check(kind <> 'event' or (op='payment' and cancels is null and note is null)),
  add constraint service_payments_op_kind_check check((op not in ('opening_balance','refund') or kind='equipment') and (op <> 'refund' or cancels is null));
commit;
