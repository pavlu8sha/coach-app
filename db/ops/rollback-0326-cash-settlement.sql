-- Откат 0326 (#719 этап 2б): убирает погашения обязательства. ВНИМАНИЕ: стирает записи repayment и repayment_void из
-- owner_private.cash_settlement_entries (после отката обязательство снова равно сумме частей Димы). Перед откатом выгрузить:
--   select * from owner_private.cash_settlement_entries where kind in ('repayment', 'repayment_void');
begin;
drop function if exists public.cash_settlement_repay(numeric, text, uuid);
drop function if exists public.cash_settlement_void(uuid, text, uuid);
drop function if exists public.cash_settlement_overview();
alter table owner_private.cash_settlement_entries disable trigger cash_settlement_guard;
delete from owner_private.cash_settlement_entries where kind = 'repayment_void';
delete from owner_private.cash_settlement_entries where kind = 'repayment';
alter table owner_private.cash_settlement_entries enable trigger cash_settlement_guard;
drop index if exists owner_private.cash_settlement_entries_ref_uq;
drop index if exists owner_private.cash_settlement_entries_req_idx;
alter table owner_private.cash_settlement_entries drop constraint if exists cash_settlement_entries_ref_chk;
alter table owner_private.cash_settlement_entries drop constraint if exists cash_settlement_entries_kind_chk;
alter table owner_private.cash_settlement_entries drop column if exists ref_entry_id;
alter table owner_private.cash_settlement_entries add constraint cash_settlement_entries_kind_check check (kind in ('obligation', 'void', 'repayment'));
alter table owner_private.cash_settlement_entries add constraint cash_settlement_entries_check check ((kind in ('obligation', 'void')) = (funding_id is not null));
create or replace function owner_private.cash_settlement_open(p_club uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case e.kind when 'obligation' then e.amount else -e.amount end), 0) from owner_private.cash_settlement_entries e where e.club_id = p_club
$$;
create or replace function public.cash_refund_void(p_funding_id uuid, p_reason text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; club uuid; is_recv boolean; why text; fp text; f owner_private.cash_refund_fundings; g owner_private.cash_refund_fundings; src record;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  is_recv := owner_private.cash_is_owner();
  if is_recv then club := owner_private.cash_receiver_club(); else club := owner_private.cash_admin_club(); end if;
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  why := nullif(btrim(coalesce(p_reason, '')), '');
  if why is null or char_length(why) > 500 then raise exception 'reason required' using errcode = '22023'; end if;
  select * into f from owner_private.cash_refund_fundings x where x.id = p_funding_id and x.club_id = club;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if not (f.registered_by = uid or is_recv) then raise exception 'forbidden' using errcode = '42501'; end if;
  fp := md5('void|' || p_funding_id::text || '|' || why);
  -- L1
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  if exists (select 1 from owner_private.cash_refund_fundings x where x.registered_by = uid and x.request_id = p_request) then
    raise exception 'request id reused' using errcode = '22023';
  end if;
  select * into g from owner_private.cash_refund_fundings x where x.voided_by = uid and x.void_request_id = p_request;
  if found then
    if g.id = p_funding_id and g.void_fingerprint = fp then return owner_private.cash_funding_json(g); end if;
    raise exception 'request id reused' using errcode = '22023';
  end if;
  -- L2: держатель части
  perform pg_advisory_xact_lock(hashtextextended('cash_holder:' || f.holder_id::text, 719));
  -- L3: возврат
  perform pg_advisory_xact_lock(hashtextextended('cash_ret:' || f.refund_type || ':' || f.refund_id::text, 719));
  -- L4: источники распределения
  for src in select distinct a.source_type as st, a.source_id as si from owner_private.cash_refund_allocations a
              where a.funding_id = f.id and a.kind = 'source' order by 1, 2 loop
    perform pg_advisory_xact_lock(hashtextextended(src.st || ':' || src.si::text, 719));
  end loop;
  -- L5
  select * into f from owner_private.cash_refund_fundings x where x.id = p_funding_id for update;
  if f.status = 'voided' then raise exception 'already voided' using errcode = '22023'; end if;
  if f.holder_kind = 'receiver' then
    if owner_private.cash_settlement_open(club) - f.amount < 0 then raise exception 'obligation settled' using errcode = '22023'; end if;
    insert into owner_private.cash_settlement_entries (club_id, kind, funding_id, amount, comment, recorded_by, request_id)
      values (club, 'void', f.id, f.amount, why, uid, p_request);
  end if;
  update owner_private.cash_refund_fundings x set status = 'voided', void_reason = why, voided_at = now(), voided_by = uid,
         void_request_id = p_request, void_fingerprint = fp where x.id = f.id returning * into f;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'cash_refund.void', 'cash_refund_funding', f.id, owner_private.cash_funding_json(f));
  return owner_private.cash_funding_json(f);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'owner_private' and p.proname like 'cash\_%')
               or (n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
commit;
