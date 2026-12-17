-- 0286: #719 этап 2a. Выдача возвратов из остатков держателей наличных.
-- Условия: docs/acceptance/cash-handover-719-stage2a-2026-12-12.md (А1-А19). Контракт: docs/design/cash-handover-719-stage2-contract.md.
-- Зависит от 0284 (передача наличных). Применяется Павлом по свежему preflight (строка 0286_cash_refund_issue) после 0284.
-- Что делает:
--  * закрытые таблицы owner_private.cash_refund_fundings (часть возврата, выданная одним держателем), cash_refund_allocations
--    (автораспределение по поступлениям), cash_settlement_entries (журнал обязательства Дима и клуб; погашения и экран в 2б);
--  * owner_private.cash_returns(club): единый resolver возвратных строк пяти журналов, классы A (наличный), B (не наличный), C (неподдерживаемый);
--  * cash_sources/cash_state: спорность по классификации (cash_disputed), «подтверждено» = передано + возвращено из остатка держателя;
--  * RPC cash_refund_issue, cash_refund_void, cash_refund_registry;
--  * cash_handover_create/cancel/decide/assign берут блокировки в порядке L1 ключ, L2 держатели, L3 возврат, L4 источники, L5 строки;
--    cash_handover_cancel(uuid) заменена на cash_handover_cancel(uuid, uuid) с обязательным ключом (старая перегрузка удаляется).

-- 1. Таблицы -------------------------------------------------------------------------------------------------------
create table if not exists owner_private.cash_refund_fundings (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  refund_type text not null check (refund_type in ('payments', 'camp_payments', 'match_payments', 'tournament_payments', 'service_payments')),
  refund_id uuid not null,
  holder_kind text not null check (holder_kind in ('admin', 'receiver')),
  holder_id uuid not null references public.users(id) on delete restrict,
  amount numeric(10,2) not null check (amount > 0),
  status text not null default 'issued' check (status in ('issued', 'voided')),
  comment text check (comment is null or char_length(comment) <= 500),
  registered_by uuid not null references public.users(id) on delete restrict,
  issued_at timestamptz not null default now(),
  request_id uuid not null,
  fingerprint text not null,
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 500),
  voided_at timestamptz,
  voided_by uuid references public.users(id) on delete restrict,
  void_request_id uuid,
  void_fingerprint text,
  check ((status = 'voided') = (voided_at is not null and void_reason is not null and voided_by is not null and void_request_id is not null))
);
create unique index if not exists cash_refund_fundings_request_uq on owner_private.cash_refund_fundings (registered_by, request_id);
create unique index if not exists cash_refund_fundings_void_request_uq on owner_private.cash_refund_fundings (voided_by, void_request_id) where void_request_id is not null;
create index if not exists cash_refund_fundings_return_idx on owner_private.cash_refund_fundings (refund_type, refund_id);
create index if not exists cash_refund_fundings_holder_idx on owner_private.cash_refund_fundings (holder_id, status);

create table if not exists owner_private.cash_refund_allocations (
  id uuid primary key default gen_random_uuid(),
  funding_id uuid not null references owner_private.cash_refund_fundings(id) on delete restrict,
  kind text not null check (kind in ('source', 'item')),
  source_type text check (source_type in ('payments', 'camp_payments', 'match_payments', 'tournament_payments', 'service_payments')),
  source_id uuid,
  item_id uuid references owner_private.cash_handover_items(id) on delete restrict,
  amount numeric(10,2) not null check (amount > 0),
  check ((kind = 'source' and source_type is not null and source_id is not null and item_id is null)
      or (kind = 'item' and item_id is not null and source_type is null and source_id is null))
);
create index if not exists cash_refund_allocations_funding_idx on owner_private.cash_refund_allocations (funding_id);
create index if not exists cash_refund_allocations_source_idx on owner_private.cash_refund_allocations (source_type, source_id) where kind = 'source';
create index if not exists cash_refund_allocations_item_idx on owner_private.cash_refund_allocations (item_id) where kind = 'item';

create table if not exists owner_private.cash_settlement_entries (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  kind text not null check (kind in ('obligation', 'void', 'repayment')),
  funding_id uuid references owner_private.cash_refund_fundings(id) on delete restrict,
  amount numeric(10,2) not null check (amount > 0),
  comment text check (comment is null or char_length(comment) <= 500),
  recorded_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  request_id uuid,
  check ((kind in ('obligation', 'void')) = (funding_id is not null))
);
create index if not exists cash_settlement_entries_club_idx on owner_private.cash_settlement_entries (club_id, created_at);

alter table owner_private.cash_refund_fundings enable row level security;
alter table owner_private.cash_refund_allocations enable row level security;
alter table owner_private.cash_settlement_entries enable row level security;
revoke all on owner_private.cash_refund_fundings, owner_private.cash_refund_allocations, owner_private.cash_settlement_entries
  from public, anon, authenticated, service_role;

create or replace function owner_private.cash_refund_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'cash history is immutable' using errcode = '42501'; end if;
  if tg_table_name = 'cash_refund_fundings' then
    if old.status <> 'issued' or new.status <> 'voided' then raise exception 'funding is immutable' using errcode = '42501'; end if;
    if new.id <> old.id or new.club_id <> old.club_id or new.refund_type <> old.refund_type or new.refund_id <> old.refund_id
       or new.holder_kind <> old.holder_kind or new.holder_id <> old.holder_id or new.amount <> old.amount
       or new.comment is distinct from old.comment or new.registered_by <> old.registered_by or new.issued_at <> old.issued_at
       or new.request_id <> old.request_id or new.fingerprint <> old.fingerprint then
      raise exception 'funding fields are immutable' using errcode = '42501';
    end if;
  else
    raise exception 'history record is immutable' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists cash_refund_fundings_guard on owner_private.cash_refund_fundings;
create trigger cash_refund_fundings_guard before update or delete on owner_private.cash_refund_fundings for each row execute function owner_private.cash_refund_guard();
drop trigger if exists cash_refund_fundings_guard_t on owner_private.cash_refund_fundings;
create trigger cash_refund_fundings_guard_t before truncate on owner_private.cash_refund_fundings for each statement execute function owner_private.cash_refund_guard();
drop trigger if exists cash_refund_alloc_guard on owner_private.cash_refund_allocations;
create trigger cash_refund_alloc_guard before update or delete on owner_private.cash_refund_allocations for each row execute function owner_private.cash_refund_guard();
drop trigger if exists cash_refund_alloc_guard_t on owner_private.cash_refund_allocations;
create trigger cash_refund_alloc_guard_t before truncate on owner_private.cash_refund_allocations for each statement execute function owner_private.cash_refund_guard();
drop trigger if exists cash_settlement_guard on owner_private.cash_settlement_entries;
create trigger cash_settlement_guard before update or delete on owner_private.cash_settlement_entries for each row execute function owner_private.cash_refund_guard();
drop trigger if exists cash_settlement_guard_t on owner_private.cash_settlement_entries;
create trigger cash_settlement_guard_t before truncate on owner_private.cash_settlement_entries for each statement execute function owner_private.cash_refund_guard();

-- 2. Resolver возвратных строк (контракт §2a) -------------------------------------------------------------------------
-- Каждая отрицательная или отменяющая строка пяти журналов: класс A (наличный возврат, финансируется), B (способ не «Наличные»),
-- C (неподдерживаемая или неоднозначная: нет способа оплаты, нет привязки, неверный знак или вид). link_key связывает возврат с источником.
drop function if exists owner_private.cash_returns(uuid);
create function owner_private.cash_returns(p_club uuid)
returns table (rtype text, rid uuid, club_id uuid, player_id uuid, amt numeric, paid_on date, recorded_by uuid,
               cls text, reason text, src_type text, src_id uuid, link_key text, funded numeric, unfunded numeric)
language sql stable security definer set search_path = '' as $$
  select x.rtype, x.rid, x.club_id, x.player_id, x.amt, x.paid_on, x.recorded_by, x.cls, x.reason, x.src_type, x.src_id, x.link_key,
         x.funded, case when x.cls = 'A' then x.amt - x.funded else x.amt end
    from (
      select r.*,
             case when not r.neg or not r.kind_ok then 'C' when r.link_key is null then 'C' when r.method is null then 'C'
                  when r.method <> 'Наличные' then 'B' else 'A' end as cls,
             case when not r.neg then 'bad_sign' when not r.kind_ok then 'bad_kind' when r.link_key is null then 'unlinked_negative'
                  when r.method is null then 'method_missing' when r.method <> 'Наличные' then 'non_cash' else null end as reason,
             coalesce((select sum(f.amount) from owner_private.cash_refund_fundings f
                        where f.refund_type = r.rtype and f.refund_id = r.rid and f.status = 'issued'), 0) as funded
        from (
          select 'payments'::text as rtype, p.id as rid, pl.club_id, p.player_id, abs(p.amount) as amt, p.paid_on, p.recorded_by, p.method,
                 p.amount < 0 as neg, true as kind_ok,
                 case when p.cancels is not null then 'payments' end as src_type, p.cancels as src_id,
                 case when p.cancels is not null then 'S:payments:' || p.cancels::text end as link_key
            from public.payments p join public.players pl on pl.id = p.player_id
           where p.cancels is not null or p.amount < 0
          union all
          select 'match_payments', p.id, m.club_id, p.player_id, abs(p.amount), p.paid_on, p.recorded_by, p.method, p.amount < 0, true,
                 case when p.cancels is not null then 'match_payments' end, p.cancels,
                 case when p.cancels is not null then 'S:match_payments:' || p.cancels::text end
            from public.match_payments p join public.matches m on m.id = p.match_id
           where p.cancels is not null or p.amount < 0
          union all
          select 'tournament_payments', p.id, t.club_id, p.player_id, abs(p.amount), p.paid_on, p.recorded_by, p.method, p.amount < 0, true,
                 case when p.cancels is not null then 'tournament_payments' end, p.cancels,
                 case when p.cancels is not null then 'S:tournament_payments:' || p.cancels::text end
            from public.tournament_payments p join public.tournaments t on t.id = p.tournament_id
           where p.cancels is not null or p.amount < 0
          union all
          select 'service_payments', p.id, pl.club_id, p.player_id, abs(p.amount), p.paid_on, p.recorded_by, p.method, p.amount < 0,
                 p.op in ('reversal', 'refund'),
                 case when p.cancels is not null then 'service_payments' end, p.cancels,
                 case when p.cancels is not null then 'S:service_payments:' || p.cancels::text
                      else 'V:' || p.kind || ':' || coalesce(p.ref_id::text, '') || ':' || p.player_id::text end
            from public.service_payments p join public.players pl on pl.id = p.player_id
           where p.cancels is not null or p.amount < 0 or p.op in ('reversal', 'refund')
          union all
          select 'camp_payments', p.id, c.club_id, p.player_id, abs(p.amount), p.paid_on, p.recorded_by, p.method, p.amount < 0, p.kind = 'refund',
                 case when p.legacy_ref ~ '^cancel:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'camp_payments' end,
                 case when p.legacy_ref ~ '^cancel:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then substr(p.legacy_ref, 8)::uuid end,
                 'P:' || p.participant_id::text
            from public.camp_payments p join public.camps c on c.id = p.camp_id
           where p.amount < 0
        ) r
       where r.club_id = p_club
    ) x
$$;

-- 3. Источники: спорность по классификации, ключи связи ---------------------------------------------------------------
drop function if exists owner_private.cash_state(uuid);
drop function if exists owner_private.cash_sources(uuid);
create function owner_private.cash_sources(p_club uuid)
returns table (stype text, sid uuid, club_id uuid, player_id uuid, player_name text, kind text, amount numeric, paid_on date,
               location text, recorded_by uuid, holder_id uuid, disputed boolean, dkeys text[])
language sql stable security definer set search_path = '' as $$
  with ret as (select r.link_key, r.cls, r.unfunded from owner_private.cash_returns(p_club) r where r.link_key is not null)
  select s.stype, s.sid, s.club_id, s.player_id, pl.full_name, s.kind, s.amount, s.paid_on, g.location, s.recorded_by,
         coalesce(s.recorded_by, a.holder_id),
         exists (select 1 from ret where ret.link_key = any (s.dkeys) and (ret.cls <> 'A' or ret.unfunded > 0)),
         s.dkeys
    from (
      select 'payments'::text as stype, p.id as sid, pl0.club_id, p.player_id, null::text as kind, p.amount, p.paid_on, p.recorded_by,
             array['S:payments:' || p.id::text] as dkeys
        from public.payments p join public.players pl0 on pl0.id = p.player_id
       where p.method = 'Наличные' and p.amount > 0 and p.cancels is null
      union all
      select 'camp_payments', cp.id, c.club_id, cp.player_id, cp.kind, cp.amount, cp.paid_on, cp.recorded_by,
             array['P:' || cp.participant_id::text]
        from public.camp_payments cp join public.camps c on c.id = cp.camp_id
       where cp.method = 'Наличные' and cp.amount > 0 and cp.player_id is not null
      union all
      select 'match_payments', mp.id, m.club_id, mp.player_id, null, mp.amount, mp.paid_on, mp.recorded_by,
             array['S:match_payments:' || mp.id::text]
        from public.match_payments mp join public.matches m on m.id = mp.match_id
       where mp.method = 'Наличные' and mp.amount > 0 and mp.cancels is null
      union all
      select 'tournament_payments', tp.id, t.club_id, tp.player_id, null, tp.amount, tp.paid_on, tp.recorded_by,
             array['S:tournament_payments:' || tp.id::text]
        from public.tournament_payments tp join public.tournaments t on t.id = tp.tournament_id
       where tp.method = 'Наличные' and tp.amount > 0 and tp.cancels is null
      union all
      select 'service_payments', sp.id, pl1.club_id, sp.player_id, sp.kind, sp.amount, sp.paid_on, sp.recorded_by,
             array['S:service_payments:' || sp.id::text, 'V:' || sp.kind || ':' || coalesce(sp.ref_id::text, '') || ':' || sp.player_id::text]
        from public.service_payments sp join public.players pl1 on pl1.id = sp.player_id
       where sp.method = 'Наличные' and sp.amount > 0 and sp.op in ('payment', 'opening_balance') and sp.cancels is null
    ) s
    join public.players pl on pl.id = s.player_id
    left join public.groups g on g.id = pl.group_id
    left join owner_private.cash_holder_assignments a on a.source_type = s.stype and a.source_id = s.sid
   where s.club_id = p_club
$$;

-- «confirmed» = передано владельцу + возвращено из остатка держателя (все потребители этапа 1 читают остаток как amount - confirmed - reserved).
create function owner_private.cash_state(p_club uuid)
returns table (stype text, sid uuid, player_id uuid, player_name text, kind text, amount numeric, paid_on date, location text,
               recorded_by uuid, holder_id uuid, disputed boolean, confirmed numeric, reserved numeric, handed numeric, refunded numeric, dkeys text[])
language sql stable security definer set search_path = '' as $$
  select x.stype, x.sid, x.player_id, x.player_name, x.kind, x.amount, x.paid_on, x.location, x.recorded_by, x.holder_id, x.disputed,
         x.handed + x.refunded, x.reserved, x.handed, x.refunded, x.dkeys
    from (
      select s.stype, s.sid, s.player_id, s.player_name, s.kind, s.amount, s.paid_on, s.location, s.recorded_by, s.holder_id, s.disputed, s.dkeys,
             coalesce((select sum(i.confirmed) from owner_private.cash_handover_items i join owner_private.cash_handovers h on h.id = i.handover_id
                        where i.source_type = s.stype and i.source_id = s.sid and h.status = 'confirmed'), 0) as handed,
             coalesce((select sum(i.declared) from owner_private.cash_handover_items i join owner_private.cash_handovers h on h.id = i.handover_id
                        where i.source_type = s.stype and i.source_id = s.sid and h.status = 'pending'), 0) as reserved,
             coalesce((select sum(a.amount) from owner_private.cash_refund_allocations a join owner_private.cash_refund_fundings f on f.id = a.funding_id
                        where a.kind = 'source' and a.source_type = s.stype and a.source_id = s.sid and f.status = 'issued'), 0) as refunded
        from owner_private.cash_sources(p_club) s
    ) x
$$;

-- Свободный остаток администратора для выдачи возврата: все его платежи, включая спорные (наличные физически у него).
create or replace function owner_private.cash_admin_free(p_club uuid, p_holder uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(greatest(s.amount - s.confirmed - s.reserved, 0)), 0) from owner_private.cash_state(p_club) s where s.holder_id = p_holder
$$;

-- Свободный остаток получателя: подтверждённые позиции передач минус то, что он уже выдал на возвраты.
create or replace function owner_private.cash_receiver_free(p_club uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(i.confirmed) from owner_private.cash_handover_items i join owner_private.cash_handovers h on h.id = i.handover_id
                    where h.club_id = p_club and h.status = 'confirmed'), 0)
       - coalesce((select sum(a.amount) from owner_private.cash_refund_allocations a join owner_private.cash_refund_fundings f on f.id = a.funding_id
                    where a.kind = 'item' and f.club_id = p_club and f.status = 'issued'), 0)
$$;

-- Открытое обязательство Дима и клуб.
create or replace function owner_private.cash_settlement_open(p_club uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case e.kind when 'obligation' then e.amount else -e.amount end), 0) from owner_private.cash_settlement_entries e where e.club_id = p_club
$$;

create or replace function owner_private.cash_funding_json(f owner_private.cash_refund_fundings) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', f.id, 'refund_type', f.refund_type, 'refund_id', f.refund_id, 'holder_kind', f.holder_kind,
    'holder_id', f.holder_id, 'holder_name', (select u.display_name from public.users u where u.id = f.holder_id),
    'amount', f.amount, 'status', f.status, 'comment', f.comment, 'issued_at', f.issued_at, 'registered_by', f.registered_by,
    'void_reason', f.void_reason, 'voided_at', f.voided_at)
$$;

-- 4. Выдача части возврата ---------------------------------------------------------------------------------------------
create or replace function public.cash_refund_issue(p_type text, p_id uuid, p_amount numeric, p_comment text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; club uuid; is_recv boolean; com text; amt numeric; fp text; f owner_private.cash_refund_fundings; r record; free numeric;
        c record; it record; rem numeric; take numeric; src record;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  is_recv := owner_private.cash_is_owner();
  if is_recv then club := owner_private.cash_receiver_club(); else club := owner_private.cash_admin_club(); end if;
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  if p_type is null or p_type not in ('payments', 'camp_payments', 'match_payments', 'tournament_payments', 'service_payments') or p_id is null then
    raise exception 'bad refund' using errcode = '22023';
  end if;
  amt := round(p_amount, 2);
  if amt is null or amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  fp := md5('issue|' || p_type || '|' || p_id::text || '|' || amt::text || '|' || coalesce(com, ''));
  -- L1: ключ запроса
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  select * into f from owner_private.cash_refund_fundings x where x.registered_by = uid and x.request_id = p_request;
  if found then
    if f.fingerprint <> fp then raise exception 'request id reused' using errcode = '22023'; end if;
    return owner_private.cash_funding_json(f);
  end if;
  if exists (select 1 from owner_private.cash_refund_fundings x where x.voided_by = uid and x.void_request_id = p_request) then
    raise exception 'request id reused' using errcode = '22023';
  end if;
  -- L2: держатель
  perform pg_advisory_xact_lock(hashtextextended('cash_holder:' || uid::text, 719));
  -- L3: возврат
  perform pg_advisory_xact_lock(hashtextextended('cash_ret:' || p_type || ':' || p_id::text, 719));
  -- L4: источники администратора в порядке (тип, id)
  if not is_recv then
    for src in select s.stype, s.sid from owner_private.cash_state(club) s where s.holder_id = uid and s.amount - s.confirmed - s.reserved > 0 order by s.stype, s.sid loop
      perform pg_advisory_xact_lock(hashtextextended(src.stype || ':' || src.sid::text, 719));
    end loop;
  end if;
  select * into r from owner_private.cash_returns(club) x where x.rtype = p_type and x.rid = p_id;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if r.cls <> 'A' then raise exception 'return not supported' using errcode = '22023'; end if;
  if amt > r.unfunded then raise exception 'amount exceeds unfunded' using errcode = '22023'; end if;
  if is_recv then free := owner_private.cash_receiver_free(club); else free := owner_private.cash_admin_free(club, uid); end if;
  if amt > free then raise exception 'insufficient free balance' using errcode = '22023'; end if;
  insert into owner_private.cash_refund_fundings (club_id, refund_type, refund_id, holder_kind, holder_id, amount, comment, registered_by, request_id, fingerprint)
    values (club, p_type, p_id, case when is_recv then 'receiver' else 'admin' end, uid, amt, com, uid, p_request, fp) returning * into f;
  rem := amt;
  if is_recv then
    for it in select i.id as item_id,
                     i.confirmed - coalesce((select sum(a.amount) from owner_private.cash_refund_allocations a join owner_private.cash_refund_fundings g on g.id = a.funding_id
                                              where a.kind = 'item' and a.item_id = i.id and g.status = 'issued'), 0) as avail,
                     exists (select 1 from owner_private.cash_sources(club) s where s.stype = i.source_type and s.sid = i.source_id and r.link_key = any (s.dkeys)) as pr,
                     h.decided_at
                from owner_private.cash_handover_items i join owner_private.cash_handovers h on h.id = i.handover_id
               where h.club_id = club and h.status = 'confirmed' and i.confirmed > 0
               order by 3 desc, h.decided_at, i.id loop
      exit when rem <= 0;
      continue when it.avail <= 0;
      take := least(rem, it.avail);
      insert into owner_private.cash_refund_allocations (funding_id, kind, item_id, amount) values (f.id, 'item', it.item_id, take);
      rem := rem - take;
    end loop;
    insert into owner_private.cash_settlement_entries (club_id, kind, funding_id, amount, recorded_by, request_id) values (club, 'obligation', f.id, amt, uid, p_request);
  else
    for c in select s.stype, s.sid, s.amount - s.confirmed - s.reserved as avail, (r.link_key = any (s.dkeys)) as pr, s.paid_on
               from owner_private.cash_state(club) s where s.holder_id = uid and s.amount - s.confirmed - s.reserved > 0
              order by 4 desc, s.paid_on, s.stype, s.sid loop
      exit when rem <= 0;
      take := least(rem, c.avail);
      insert into owner_private.cash_refund_allocations (funding_id, kind, source_type, source_id, amount) values (f.id, 'source', c.stype, c.sid, take);
      rem := rem - take;
    end loop;
  end if;
  if rem > 0 then raise exception 'insufficient free balance' using errcode = '22023'; end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'cash_refund.issue', 'cash_refund_funding', f.id, owner_private.cash_funding_json(f));
  return owner_private.cash_funding_json(f);
end $$;

-- 5. Отмена части возврата ---------------------------------------------------------------------------------------------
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

-- 6. Реестр возвратов -----------------------------------------------------------------------------------------------
create or replace function public.cash_refund_registry() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; club uuid; is_recv boolean; free numeric;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  is_recv := owner_private.cash_is_owner();
  if is_recv then club := owner_private.cash_receiver_club(); free := owner_private.cash_receiver_free(club);
  else club := owner_private.cash_admin_club(); free := owner_private.cash_admin_free(club, uid); end if;
  return jsonb_build_object(
    'free', free,
    'open_obligation', case when is_recv then owner_private.cash_settlement_open(club) end,
    'returns', coalesce((select jsonb_agg(jsonb_build_object('type', r.rtype, 'id', r.rid, 'player_name', pl.full_name, 'amount', r.amt,
          'funded', r.funded, 'unfunded', r.unfunded, 'class', r.cls, 'reason', r.reason, 'paid_on', r.paid_on) order by r.paid_on, r.rtype, r.rid)
        from owner_private.cash_returns(club) r join public.players pl on pl.id = r.player_id
       where (r.cls <> 'A' or r.unfunded > 0)
         and (is_recv or exists (select 1 from owner_private.cash_sources(club) s where s.holder_id = uid and r.link_key = any (s.dkeys)))), '[]'::jsonb),
    'fundings', coalesce((select jsonb_agg(owner_private.cash_funding_json(f) order by f.issued_at desc, f.id)
        from (select * from owner_private.cash_refund_fundings x where x.club_id = club and (is_recv or x.holder_id = uid)
               order by x.issued_at desc, x.id limit 200) f), '[]'::jsonb));
end $$;

-- 7. Передача: порядок блокировок L1-L5 ----------------------------------------------------------------------------
-- Создание: L1 ключ, L2 держатель (автор), L4 источники, остальное без изменений этапа 1.
create or replace function public.cash_handover_create(p_items jsonb, p_comment text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; com text; h owner_private.cash_handovers; it record; st record; same boolean; norm jsonb;
begin
  club := owner_private.cash_admin_club();
  uid := public.current_user_id();
  if owner_private.cash_is_owner() then raise exception 'owner cannot hand over' using errcode = '42501'; end if;
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'bad items' using errcode = '22023';
  end if;
  begin
    select jsonb_agg(jsonb_build_object('t', e ->> 'type', 'i', e ->> 'id', 'a', round((e ->> 'amount')::numeric, 2)) order by e ->> 'type', e ->> 'id')
      into norm from jsonb_array_elements(p_items) e;
    perform (x ->> 'i')::uuid from jsonb_array_elements(norm) x;
  exception when others then raise exception 'bad items' using errcode = '22023';
  end;
  if exists (select 1 from jsonb_array_elements(norm) x where x ->> 't' is null or x ->> 'i' is null or (x ->> 'a')::numeric is null or (x ->> 'a')::numeric <= 0)
     or (select count(distinct (x ->> 't') || (x ->> 'i')) from jsonb_array_elements(norm) x) <> jsonb_array_length(norm) then
    raise exception 'bad items' using errcode = '22023';
  end if;
  select * into h from owner_private.cash_handovers x where x.sender_id = uid and x.request_id = p_request;
  if found then
    select (select count(*) from owner_private.cash_handover_items i where i.handover_id = h.id) = jsonb_array_length(norm)
       and not exists (select 1 from jsonb_array_elements(norm) c left join owner_private.cash_handover_items i
                          on i.handover_id = h.id and i.source_type = c ->> 't' and i.source_id = (c ->> 'i')::uuid and i.declared = (c ->> 'a')::numeric
                        where i.id is null)
      into same;
    if not same then raise exception 'request id reused' using errcode = '22023'; end if;
    return owner_private.cash_handover_json(h);
  end if;
  -- L2: держатель
  perform pg_advisory_xact_lock(hashtextextended('cash_holder:' || uid::text, 719));
  -- L4: источники по порядку
  for it in select x ->> 't' as stype, (x ->> 'i')::uuid as sid from jsonb_array_elements(norm) x order by 1, 2 loop
    perform pg_advisory_xact_lock(hashtextextended(it.stype || ':' || it.sid::text, 719));
  end loop;
  select * into h from owner_private.cash_handovers x where x.sender_id = uid and x.request_id = p_request;
  if found then return owner_private.cash_handover_json(h); end if;
  for it in select x ->> 't' as stype, (x ->> 'i')::uuid as sid, (x ->> 'a')::numeric as amt from jsonb_array_elements(norm) x loop
    select * into st from owner_private.cash_state(club) s where s.stype = it.stype and s.sid = it.sid;
    if not found or st.holder_id is distinct from uid then raise exception 'not your payment' using errcode = '42501'; end if;
    if st.disputed then raise exception 'payment disputed' using errcode = '22023'; end if;
    if it.amt > st.amount - st.confirmed - st.reserved then raise exception 'amount exceeds available' using errcode = '22023'; end if;
  end loop;
  insert into owner_private.cash_handovers (club_id, sender_id, comment, request_id) values (club, uid, com, p_request) returning * into h;
  insert into owner_private.cash_handover_items (handover_id, source_type, source_id, declared)
    select h.id, x ->> 't', (x ->> 'i')::uuid, (x ->> 'a')::numeric from jsonb_array_elements(norm) x;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'cash_handover.create', 'cash_handover', h.id, owner_private.cash_handover_json(h));
  return owner_private.cash_handover_json(h);
end $$;

-- Отмена: новая сигнатура с ключом; старая перегрузка (uuid) удаляется (иначе обход порядка блокировок).
drop function if exists public.cash_handover_cancel(uuid);
create or replace function public.cash_handover_cancel(p_id uuid, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; h owner_private.cash_handovers; fp text; src record;
begin
  club := owner_private.cash_admin_club();
  uid := public.current_user_id();
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  fp := md5('cancel|' || coalesce(p_id::text, ''));
  select * into h from owner_private.cash_handovers x where x.id = p_id and x.club_id = club and x.sender_id = uid;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  -- L1
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  if exists (select 1 from owner_private.cash_handovers x where x.decided_by = uid and x.decision_request_id = p_request and x.id <> p_id) then
    raise exception 'request id reused' using errcode = '22023';
  end if;
  -- L2
  perform pg_advisory_xact_lock(hashtextextended('cash_holder:' || uid::text, 719));
  -- L4
  for src in select distinct i.source_type as st, i.source_id as si from owner_private.cash_handover_items i where i.handover_id = p_id order by 1, 2 loop
    perform pg_advisory_xact_lock(hashtextextended(src.st || ':' || src.si::text, 719));
  end loop;
  -- L5
  select * into h from owner_private.cash_handovers x where x.id = p_id and x.club_id = club and x.sender_id = uid for update;
  if h.status = 'cancelled' then return owner_private.cash_handover_json(h); end if;
  if h.status <> 'pending' then raise exception 'not pending' using errcode = '22023'; end if;
  update owner_private.cash_handovers x set status = 'cancelled', decided_at = now(), decided_by = uid,
         decision_request_id = p_request, decision_fingerprint = fp where x.id = p_id returning * into h;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'cash_handover.cancel', 'cash_handover', h.id, owner_private.cash_handover_json(h));
  return owner_private.cash_handover_json(h);
end $$;

-- Решение получателя: порядок L1-L5, остальное без изменений этапа 1.
create or replace function public.cash_handover_decide(p_id uuid, p_confirm boolean, p_actuals jsonb, p_comment text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; h owner_private.cash_handovers; com text; it record; act numeric; total numeric := 0; want text;
        fp text; parts text := '';
begin
  club := owner_private.cash_receiver_club();
  uid := public.current_user_id();
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  -- Идемпотентный ключ сериализуется независимо от набора платежей и передачи: параллельные запросы с одним ключом идут по очереди.
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  want := case when coalesce(p_confirm, false) then 'confirmed' else 'rejected' end;
  if p_actuals is not null and jsonb_typeof(p_actuals) <> 'array' then raise exception 'bad actuals' using errcode = '22023'; end if;
  select * into h from owner_private.cash_handovers x where x.id = p_id and x.club_id = club;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  -- Нормализованный отпечаток решения: тип, суммы по позициям (по умолчанию заявленные), комментарий.
  if want = 'confirmed' then
    for it in select * from owner_private.cash_handover_items i where i.handover_id = p_id order by i.id loop
      if p_actuals is null then
        act := it.declared;
      else
        select round((e ->> 'amount')::numeric, 2) into act from jsonb_array_elements(p_actuals) e where (e ->> 'item_id') = it.id::text;
        act := coalesce(act, it.declared);
      end if;
      parts := parts || it.id::text || '=' || act::text || ';';
    end loop;
  end if;
  fp := md5(want || '|' || parts || '|' || coalesce(com, ''));
  -- L1: ключ запроса; L2: держатели (получатель и отправитель, по возрастанию id); L4: источники по порядку; затем L5.
  perform pg_advisory_xact_lock(hashtextextended('cash_req:' || uid::text || ':' || p_request::text, 719));
  for it in select hid from (select uid::text as hid union select h.sender_id::text) q order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended('cash_holder:' || it.hid, 719));
  end loop;
  for it in select distinct i.source_type as st, i.source_id as si from owner_private.cash_handover_items i where i.handover_id = p_id order by 1, 2 loop
    perform pg_advisory_xact_lock(hashtextextended(it.st || ':' || it.si::text, 719));
  end loop;
  select * into h from owner_private.cash_handovers x where x.id = p_id and x.club_id = club for update;
  if h.status <> 'pending' then
    if h.decision_request_id is not distinct from p_request then
      if h.decision_fingerprint is distinct from fp then raise exception 'request id reused' using errcode = '22023'; end if;
      return owner_private.cash_handover_json(h);
    end if;
    raise exception 'not pending' using errcode = '22023';
  end if;
  if exists (select 1 from owner_private.cash_handovers x where x.decided_by = uid and x.decision_request_id = p_request) then
    raise exception 'request id reused' using errcode = '22023';
  end if;
  if want = 'rejected' then
    if com is null then raise exception 'comment required' using errcode = '22023'; end if;
    update owner_private.cash_handovers x set status = 'rejected', decided_at = now(), decided_by = uid, decision_comment = com,
           decision_request_id = p_request, decision_fingerprint = fp where x.id = p_id returning * into h;
  else
    for it in select * from owner_private.cash_handover_items i where i.handover_id = p_id loop
      if p_actuals is null then
        act := it.declared;
      else
        select round((e ->> 'amount')::numeric, 2) into act from jsonb_array_elements(p_actuals) e where (e ->> 'item_id') = it.id::text;
        act := coalesce(act, it.declared);
      end if;
      if act < 0 or act > it.declared then raise exception 'actual exceeds declared' using errcode = '22023'; end if;
      total := total + act;
      update owner_private.cash_handover_items i set confirmed = act where i.id = it.id;
    end loop;
    if total <= 0 then raise exception 'zero confirmation' using errcode = '22023'; end if;
    update owner_private.cash_handovers x set status = 'confirmed', decided_at = now(), decided_by = uid, decision_comment = com,
           decision_request_id = p_request, decision_fingerprint = fp where x.id = p_id returning * into h;
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'cash_handover.' || want, 'cash_handover', h.id, owner_private.cash_handover_json(h));
  return owner_private.cash_handover_json(h);
end $$;


-- Баланс: добавлено поле refundable (свободно для выдачи возврата, включая спорные платежи).
create or replace function public.cash_handover_my_balance() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; uid uuid; items jsonb; tot jsonb;
begin
  club := owner_private.cash_admin_club();
  uid := public.current_user_id();
  select coalesce(jsonb_agg(jsonb_build_object('type', s.stype, 'id', s.sid, 'player_name', s.player_name, 'kind', s.kind, 'paid_on', s.paid_on,
           'amount', s.amount, 'confirmed', s.confirmed, 'reserved', s.reserved, 'available', s.amount - s.confirmed - s.reserved, 'disputed', s.disputed)
           order by s.paid_on, s.stype, s.sid), '[]'::jsonb)
    into items from owner_private.cash_state(club) s
   where s.holder_id = uid and (s.amount - s.confirmed > 0);
  select jsonb_build_object(
      'unhanded', coalesce(sum(s.amount - s.confirmed) filter (where not s.disputed), 0),
      'reserved', coalesce(sum(s.reserved) filter (where not s.disputed), 0),
      'available', coalesce(sum(s.amount - s.confirmed - s.reserved) filter (where not s.disputed), 0),
      'disputed_count', count(*) filter (where s.disputed),
      'refundable', owner_private.cash_admin_free(club, uid))
    into tot from owner_private.cash_state(club) s where s.holder_id = uid and (s.amount - s.confirmed > 0);
  return jsonb_build_object('items', items, 'totals', tot);
end $$;


-- Ручное назначение: порядок блокировок L2, L4.
create or replace function public.cash_handover_assign(p_type text, p_id uuid, p_holder uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; why text; s record; a owner_private.cash_holder_assignments;
begin
  club := owner_private.cash_receiver_club();
  uid := public.current_user_id();
  why := nullif(btrim(coalesce(p_reason, '')), '');
  if why is null or char_length(why) > 500 then raise exception 'reason required' using errcode = '22023'; end if;
  -- L2: новый держатель, затем L4: источник.
  perform pg_advisory_xact_lock(hashtextextended('cash_holder:' || coalesce(p_holder::text, ''), 719));
  perform pg_advisory_xact_lock(hashtextextended(coalesce(p_type, '') || ':' || coalesce(p_id::text, ''), 719));
  select * into s from owner_private.cash_sources(club) x where x.stype = p_type and x.sid = p_id;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if s.recorded_by is not null then raise exception 'already attributed' using errcode = '22023'; end if;
  if exists (select 1 from owner_private.cash_holder_assignments x where x.source_type = p_type and x.source_id = p_id) then
    raise exception 'already assigned' using errcode = '22023';
  end if;
  if p_holder is null or not exists (
       select 1 from public.users u where u.id = p_holder and u.club_id = club
          and (u.is_admin or exists (select 1 from public.location_admins la where la.user_id = u.id))) then
    raise exception 'bad holder' using errcode = '22023';
  end if;
  insert into owner_private.cash_holder_assignments (source_type, source_id, club_id, holder_id, assigned_by, reason)
    values (p_type, p_id, club, p_holder, uid, why) returning * into a;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'cash_handover.assign', 'cash_payment', p_id, to_jsonb(a));
  return jsonb_build_object('type', a.source_type, 'id', a.source_id, 'holder_id', a.holder_id, 'reason', a.reason, 'assigned_at', a.assigned_at);
end $$;


-- Права: внутренние функции закрыты, RPC только authenticated (в том числе новые cash_refund_*).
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
