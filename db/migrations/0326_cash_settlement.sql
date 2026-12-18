-- 0326: #719 этап 2б. Погашение обязательства Дима и клуб: записи repayment / repayment_void, RPC cash_settlement_repay,
-- cash_settlement_void, cash_settlement_overview. Условия: docs/acceptance/cash-handover-719-stage2b-2026-12-17.md (Б1-Б11).
-- Требует 0325 (журнал cash_settlement_entries). Откат: db/ops/rollback-0326-cash-settlement.sql.
-- Порядок блокировок: L1 ключ < L2 держатель < L2s обязательство клуба < L3 возврат < L4 источники < L5 строка.

-- 1. Журнал: новый вид repayment_void со ссылкой на погашение -------------------------------------------------------------
alter table owner_private.cash_settlement_entries add column if not exists ref_entry_id uuid references owner_private.cash_settlement_entries(id) on delete restrict;
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'owner_private.cash_settlement_entries'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%obligation%' loop
    execute format('alter table owner_private.cash_settlement_entries drop constraint %I', c.conname);
  end loop;
end $$;
alter table owner_private.cash_settlement_entries add constraint cash_settlement_entries_kind_chk
  check (kind in ('obligation', 'void', 'repayment', 'repayment_void'));
alter table owner_private.cash_settlement_entries add constraint cash_settlement_entries_ref_chk
  check ((kind in ('obligation', 'void')) = (funding_id is not null) and (kind = 'repayment_void') = (ref_entry_id is not null));
create unique index if not exists cash_settlement_entries_ref_uq on owner_private.cash_settlement_entries (ref_entry_id) where kind = 'repayment_void';
create index if not exists cash_settlement_entries_req_idx on owner_private.cash_settlement_entries (recorded_by, request_id) where request_id is not null;

-- 2. Остаток обязательства -----------------------------------------------------------------------------------------------
create or replace function owner_private.cash_settlement_open(p_club uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case e.kind when 'obligation' then e.amount when 'repayment_void' then e.amount else -e.amount end), 0)
    from owner_private.cash_settlement_entries e where e.club_id = p_club
$$;

-- 3. Отмена части возврата: добавлена блокировка L2s для части Димы ---------------------------------------------------------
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
  -- L2s: обязательство клуба (часть Димы меняет open, как и погашения)
  if f.holder_kind = 'receiver' then perform pg_advisory_xact_lock(hashtextextended('cash_settle:' || club::text, 719)); end if;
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

-- 4. Погашение -----------------------------------------------------------------------------------------------------------------
create or replace function public.cash_settlement_repay(p_amount numeric, p_comment text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; club uuid; amt numeric; com text; e owner_private.cash_settlement_entries;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not owner_private.cash_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  club := owner_private.cash_receiver_club();
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  if p_amount is null or round(p_amount, 2) <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  amt := round(p_amount, 2);
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  -- L1
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  select * into e from owner_private.cash_settlement_entries x where x.recorded_by = uid and x.request_id = p_request order by x.created_at, x.id limit 1;
  if found then
    if e.kind = 'repayment' and e.amount = amt and e.comment is not distinct from com then
      return jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'comment', e.comment, 'created_at', e.created_at, 'open', owner_private.cash_settlement_open(club));
    end if;
    raise exception 'request id reused' using errcode = '22023';
  end if;
  if exists (select 1 from owner_private.cash_refund_fundings x where (x.registered_by = uid and x.request_id = p_request) or (x.voided_by = uid and x.void_request_id = p_request)) then
    raise exception 'request id reused' using errcode = '22023';
  end if;
  -- L2s
  perform pg_advisory_xact_lock(hashtextextended('cash_settle:' || club::text, 719));
  if owner_private.cash_settlement_open(club) <= 0 then raise exception 'nothing to repay' using errcode = '22023'; end if;
  if amt > owner_private.cash_settlement_open(club) then raise exception 'amount exceeds open' using errcode = '22023'; end if;
  insert into owner_private.cash_settlement_entries (club_id, kind, amount, comment, recorded_by, request_id)
    values (club, 'repayment', amt, com, uid, p_request) returning * into e;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'cash_settlement.repay', 'cash_settlement_entry', e.id, jsonb_build_object('amount', e.amount, 'comment', e.comment));
  return jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'comment', e.comment, 'created_at', e.created_at, 'open', owner_private.cash_settlement_open(club));
end $$;

create or replace function public.cash_settlement_void(p_entry_id uuid, p_reason text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; club uuid; why text; r owner_private.cash_settlement_entries; e owner_private.cash_settlement_entries;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not owner_private.cash_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  club := owner_private.cash_receiver_club();
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  why := nullif(btrim(coalesce(p_reason, '')), '');
  if why is null or char_length(why) > 500 then raise exception 'reason required' using errcode = '22023'; end if;
  -- L1
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  select * into e from owner_private.cash_settlement_entries x where x.recorded_by = uid and x.request_id = p_request order by x.created_at, x.id limit 1;
  if found then
    if e.kind = 'repayment_void' and e.ref_entry_id = p_entry_id and e.comment is not distinct from why then
      return jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'comment', e.comment, 'ref_entry_id', e.ref_entry_id, 'created_at', e.created_at, 'open', owner_private.cash_settlement_open(club));
    end if;
    raise exception 'request id reused' using errcode = '22023';
  end if;
  if exists (select 1 from owner_private.cash_refund_fundings x where (x.registered_by = uid and x.request_id = p_request) or (x.voided_by = uid and x.void_request_id = p_request)) then
    raise exception 'request id reused' using errcode = '22023';
  end if;
  -- L2s
  perform pg_advisory_xact_lock(hashtextextended('cash_settle:' || club::text, 719));
  select * into r from owner_private.cash_settlement_entries x where x.id = p_entry_id and x.club_id = club;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if r.kind <> 'repayment' then raise exception 'not a repayment' using errcode = '22023'; end if;
  if exists (select 1 from owner_private.cash_settlement_entries x where x.kind = 'repayment_void' and x.ref_entry_id = r.id) then
    raise exception 'already voided' using errcode = '22023';
  end if;
  insert into owner_private.cash_settlement_entries (club_id, kind, ref_entry_id, amount, comment, recorded_by, request_id)
    values (club, 'repayment_void', r.id, r.amount, why, uid, p_request) returning * into e;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'cash_settlement.void', 'cash_settlement_entry', e.id, jsonb_build_object('ref_entry_id', r.id, 'amount', r.amount, 'reason', why));
  return jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'comment', e.comment, 'ref_entry_id', e.ref_entry_id, 'created_at', e.created_at, 'open', owner_private.cash_settlement_open(club));
end $$;

create or replace function public.cash_settlement_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; club uuid;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not owner_private.cash_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  club := owner_private.cash_receiver_club();
  return jsonb_build_object(
    'open', owner_private.cash_settlement_open(club),
    'obligations', coalesce((select sum(e.amount) from owner_private.cash_settlement_entries e where e.club_id = club and e.kind = 'obligation'), 0),
    'repaid', coalesce((select sum(e.amount) from owner_private.cash_settlement_entries e where e.club_id = club and e.kind = 'repayment'), 0)
            - coalesce((select sum(e.amount) from owner_private.cash_settlement_entries e where e.club_id = club and e.kind = 'repayment_void'), 0),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'amount', t.amount, 'comment', t.comment, 'created_at', t.created_at,
        'by', (select u.display_name from public.users u where u.id = t.recorded_by),
        'player_name', (select pl.full_name from owner_private.cash_refund_fundings f join public.players pl on pl.id = (select r.player_id from owner_private.cash_returns(club) r where r.rtype = f.refund_type and r.rid = f.refund_id limit 1) where f.id = t.funding_id),
        'voided', t.kind = 'repayment' and exists (select 1 from owner_private.cash_settlement_entries v where v.kind = 'repayment_void' and v.ref_entry_id = t.id))
        order by t.created_at desc, t.id)
      from (select * from owner_private.cash_settlement_entries x where x.club_id = club order by x.created_at desc, x.id limit 200) t), '[]'::jsonb));
end $$;

-- Права: внутренние функции закрыты, RPC только authenticated.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'owner_private' and p.proname like 'cash\_%')
               or (n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%' or p.proname like 'cash\_settlement\_%')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
