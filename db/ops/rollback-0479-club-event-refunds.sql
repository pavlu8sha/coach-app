-- Откат 0479 (#1228): возвраты за мероприятия. Отказывает, если записан хотя бы один возврат: деньги и выдачи #719 не стираются.
-- Если применена 0484, сначала db/ops/rollback-0484-club-event-refund-key.sql.
-- После первого возврата откатывается только экран либо выпускается исправление вперед.
begin;
set local lock_timeout = '5s';
lock table public.service_payments in share row exclusive mode;
do $m$ begin
  if to_regclass('public.club_event_refund_cancellations') is not null then raise exception 'rollback 0479 blocked: roll back 0484 first' using errcode = '55000'; end if;
  if exists (select 1 from public.service_payments where kind = 'event' and op = 'refund') then raise exception 'rollback 0479 blocked: event refunds are recorded' using errcode = '55000'; end if;
end $m$;
do $m$
declare r record; f oid; def text; n int; acl aclitem[];
begin
  for r in select * from (values
    ('public.payment_method_change(text,uuid,text,text)', 1, $q$where v.session_id = s.ref and v.player_id = s.player for update;
  elsif s.kind = 'event' then
    perform 1 from public.club_event_participants p where p.event_id = s.ref and p.player_id = s.player for update;
  end if;$q$, $q$where v.session_id = s.ref and v.player_id = s.player for update;
  end if;$q$),
    ('public.payment_method_source(text,uuid)', 1, $q$and r.amount < 0 and (r.cancels is null or (r.op = 'refund' and r.cancels = x.id)))$q$, $q$and r.amount < 0 and r.cancels is null)$q$),
    ('public.payment_method_source(text,uuid)', 1, $q$exists (select 1 from public.service_payments r where r.cancels = x.id and r.op <> 'refund')$q$, $q$exists (select 1 from public.service_payments r where r.cancels = x.id)$q$),
    ('public.parent_dues_with_payment_status()', 1, $q$and x.player_id = pt.player_id and x.op in ('payment', 'refund')) pm on true$q$, $q$and x.player_id = pt.player_id and x.op = 'payment') pm on true$q$),
    ('public.parent_dues()', 1, $q$and x.player_id = pt.player_id and x.op in ('payment', 'refund')) pm on true$q$, $q$and x.player_id = pt.player_id and x.op = 'payment') pm on true$q$),
    ('public.club_dues()', 1, $q$and x.player_id = pt.player_id and x.op in ('payment', 'refund')) pm on true$q$, $q$and x.player_id = pt.player_id and x.op = 'payment') pm on true$q$),
    ('public.club_event_participants_list(uuid,text)', 1, $q$sp.player_id = pt.player_id and sp.op in ('payment', 'refund')) b$q$, $q$sp.player_id = pt.player_id and sp.op = 'payment') b$q$),
    ('public.club_event_participants_list(uuid,text)', 1, $q$select coalesce(sum(sp.amount), 0) as counted, coalesce(sum(sp.amount) filter (where sp.op = 'payment'), 0) as gross from$q$, $q$select coalesce(sum(sp.amount), 0) as counted from$q$),
    ('public.club_event_participants_list(uuid,text)', 1, $q$'counted', b.counted, 'gross', b.gross, 'refunded', b.gross - b.counted,$q$, $q$'counted', b.counted,$q$),
    ('public.club_event_get(uuid)', 1, $q$sp.player_id = x.player_id and sp.op in ('payment', 'refund')), 0) as counted$q$, $q$sp.player_id = x.player_id and sp.op = 'payment'), 0) as counted$q$),
    ('public.club_event_participant_set_price(uuid,numeric,text)', 1, $q$sp.player_id = pt.player_id and sp.op in ('payment', 'refund')), 0)$q$, $q$sp.player_id = pt.player_id and sp.op = 'payment'), 0)$q$),
    ('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)', 2, $q$sp.player_id = p_player and sp.op in ('payment', 'refund')), 0)$q$, $q$sp.player_id = p_player and sp.op = 'payment'), 0)$q$)
  ) v(sig, cnt, was, now_) loop
    f := to_regprocedure(r.sig);
    if f is null then raise exception 'rollback 0479: нет функции %', r.sig using errcode = '55000'; end if;
    def := pg_get_functiondef(f);
    if position(r.now_ in def) > 0 and position(r.was in replace(def, r.now_, '')) = 0 then continue; end if;
    n := (length(def) - length(replace(def, r.was, ''))) / length(r.was);
    if n <> r.cnt then raise exception 'rollback 0479: % изменена, место найдено % раз вместо %', r.sig, n, r.cnt using errcode = '55000'; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    execute replace(def, r.was, r.now_);
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception 'rollback 0479: права % изменились', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
drop trigger if exists service_payments_event_refund_guard on public.service_payments;
drop trigger if exists service_payments_event_guard on public.service_payments;
create trigger service_payments_event_guard before insert on public.service_payments for each row execute function public.service_payments_event_guard();
drop function if exists public.club_event_record_refund(uuid, uuid, uuid, numeric, text, date, text, uuid, boolean);
drop function if exists public.club_event_refund_sources(uuid, uuid);
drop function if exists public.club_event_refund_state(uuid, uuid, uuid);
drop function if exists public.service_payments_event_refund_guard();
drop index if exists public.service_payments_single_reversal, public.service_payments_refund_source;
alter table public.service_payments drop constraint if exists service_payments_cancels_key;
alter table public.service_payments add constraint service_payments_cancels_key unique (cancels);
alter table public.service_payments drop constraint if exists service_payments_event_op_check;
alter table public.service_payments add constraint service_payments_event_op_check check (kind <> 'event' or (op = 'payment' and cancels is null and note is null));
alter table public.service_payments drop constraint if exists service_payments_op_kind_check;
alter table public.service_payments add constraint service_payments_op_kind_check check ((op not in ('opening_balance', 'refund') or kind = 'equipment') and (op <> 'refund' or cancels is null));
commit;
