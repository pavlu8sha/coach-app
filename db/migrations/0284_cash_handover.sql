-- 0284: #719, этап 1. Передача собранных наличных администратором владельцу (Диме) с распределением по исходным платежам.
-- Условия: docs/acceptance/cash-handover-719-2026-12-12.md (Н1–Н14). Тесты: db/tests/rls_cash_handover_test.sql, db/tests/concurrency_cash_handover.sh.
-- Что делает:
--  * закрытые таблицы owner_private.cash_handovers, cash_handover_items, cash_holder_assignments (прав у public, anon, authenticated, service_role нет);
--  * триггеры: удаление и очистка запрещены, у решённой передачи ничего не меняется, у позиции неизменны источник и заявленная сумма;
--  * внутренние функции owner_private.cash_sources() (наличные из пяти журналов) и cash_state() (остаток, резерв, подтверждено);
--  * публичные RPC (только authenticated): cash_handover_role, cash_handover_my_balance, cash_handover_create, cash_handover_cancel,
--    cash_handover_list, cash_handover_decide, cash_handover_owner_overview, cash_handover_assign.
-- Ответственный = recorded_by, а при его отсутствии назначение Owner (Н2). Передача не доход: журналы платежей и отчёты не меняются (Н13).
-- Спорным (Н14) считается платёж с отменой (cancels), у сбора с возвратом по тому же участнику; спорный платёж в новые передачи не входит.
-- Получатель (Дима) задаётся db/ops/cash-receiver-set-719.sql; до этого подтверждать, отклонять и назначать не может никто (Н7, Н8).
-- Откат: db/ops/rollback-0284-cash-handover.sql (стирает передачи, назначения и получателя: перед откатом выгрузить).

create table if not exists owner_private.cash_handovers (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  sender_id uuid not null references public.users(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected', 'cancelled')),
  comment text check (comment is null or char_length(comment) <= 500),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.users(id) on delete restrict,
  decision_comment text check (decision_comment is null or char_length(decision_comment) <= 500),
  decision_request_id uuid,
  decision_fingerprint text,
  check ((status = 'pending') = (decided_at is null))
);
create unique index if not exists cash_handovers_request_uq on owner_private.cash_handovers (sender_id, request_id);
create unique index if not exists cash_handovers_decision_request_uq on owner_private.cash_handovers (decided_by, decision_request_id) where decision_request_id is not null;
create index if not exists cash_handovers_club_status_idx on owner_private.cash_handovers (club_id, status, created_at desc);

create table if not exists owner_private.cash_handover_items (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references owner_private.cash_handovers(id) on delete restrict,
  source_type text not null check (source_type in ('payments', 'camp_payments', 'match_payments', 'tournament_payments', 'service_payments')),
  source_id uuid not null,
  declared numeric(10,2) not null check (declared > 0),
  confirmed numeric(10,2) check (confirmed >= 0 and confirmed <= declared),
  unique (handover_id, source_type, source_id)
);
create index if not exists cash_handover_items_source_idx on owner_private.cash_handover_items (source_type, source_id);

create table if not exists owner_private.cash_holder_assignments (
  source_type text not null check (source_type in ('payments', 'camp_payments', 'match_payments', 'tournament_payments', 'service_payments')),
  source_id uuid not null,
  club_id uuid not null references public.clubs(id) on delete restrict,
  holder_id uuid not null references public.users(id) on delete restrict,
  assigned_by uuid not null references public.users(id) on delete restrict,
  reason text not null check (char_length(reason) between 1 and 500),
  assigned_at timestamptz not null default now(),
  primary key (source_type, source_id)
);

-- Единственный получатель наличных клуба (Дима): решает и назначает только он (условия #719, роли). Другие Owner прав не получают, делегирования нет.
-- Строку задаёт Павел скриптом db/ops/cash-receiver-set-719.sql; пока её нет, подтверждать и назначать не может никто.
create table if not exists owner_private.cash_receivers (
  club_id uuid primary key references public.clubs(id) on delete restrict,
  user_id uuid not null references public.users(id) on delete restrict,
  set_at timestamptz not null default now(),
  note text
);
alter table owner_private.cash_receivers enable row level security;
revoke all on owner_private.cash_receivers from public, anon, authenticated, service_role;

alter table owner_private.cash_handovers enable row level security;
alter table owner_private.cash_handover_items enable row level security;
alter table owner_private.cash_holder_assignments enable row level security;
revoke all on owner_private.cash_handovers, owner_private.cash_handover_items, owner_private.cash_holder_assignments from public, anon, authenticated, service_role;

create or replace function owner_private.cash_history_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'cash history is immutable' using errcode = '42501'; end if;
  if tg_table_name = 'cash_handovers' then
    if old.status <> 'pending' then raise exception 'handover already decided' using errcode = '42501'; end if;
    if new.id <> old.id or new.club_id <> old.club_id or new.sender_id <> old.sender_id or new.request_id <> old.request_id
       or new.created_at <> old.created_at or new.comment is distinct from old.comment then
      raise exception 'handover fields are immutable' using errcode = '42501';
    end if;
  elsif tg_table_name = 'cash_handover_items' then
    if new.id <> old.id or new.handover_id <> old.handover_id or new.source_type <> old.source_type or new.source_id <> old.source_id
       or new.declared <> old.declared or old.confirmed is not null then
      raise exception 'handover item is immutable' using errcode = '42501';
    end if;
  else
    raise exception 'assignment is immutable' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists cash_handovers_guard on owner_private.cash_handovers;
create trigger cash_handovers_guard before update or delete on owner_private.cash_handovers for each row execute function owner_private.cash_history_guard();
drop trigger if exists cash_handovers_guard_t on owner_private.cash_handovers;
create trigger cash_handovers_guard_t before truncate on owner_private.cash_handovers for each statement execute function owner_private.cash_history_guard();
drop trigger if exists cash_items_guard on owner_private.cash_handover_items;
create trigger cash_items_guard before update or delete on owner_private.cash_handover_items for each row execute function owner_private.cash_history_guard();
drop trigger if exists cash_items_guard_t on owner_private.cash_handover_items;
create trigger cash_items_guard_t before truncate on owner_private.cash_handover_items for each statement execute function owner_private.cash_history_guard();
drop trigger if exists cash_assign_guard on owner_private.cash_holder_assignments;
create trigger cash_assign_guard before update or delete on owner_private.cash_holder_assignments for each row execute function owner_private.cash_history_guard();
drop trigger if exists cash_assign_guard_t on owner_private.cash_holder_assignments;
create trigger cash_assign_guard_t before truncate on owner_private.cash_holder_assignments for each statement execute function owner_private.cash_history_guard();

-- Наличные из пяти журналов: только положительные строки со способом «Наличные» (Н1).
create or replace function owner_private.cash_sources(p_club uuid)
returns table (stype text, sid uuid, club_id uuid, player_id uuid, player_name text, kind text, amount numeric, paid_on date,
               location text, recorded_by uuid, holder_id uuid, disputed boolean)
language sql stable security definer set search_path = '' as $$
  select s.stype, s.sid, s.club_id, s.player_id, pl.full_name, s.kind, s.amount, s.paid_on, g.location, s.recorded_by,
         coalesce(s.recorded_by, a.holder_id), s.disputed
    from (
      select 'payments'::text as stype, p.id as sid, pl0.club_id, p.player_id, null::text as kind, p.amount, p.paid_on, p.recorded_by,
             exists (select 1 from public.payments c where c.cancels = p.id) as disputed
        from public.payments p join public.players pl0 on pl0.id = p.player_id
       where p.method = 'Наличные' and p.amount > 0 and p.cancels is null
      union all
      select 'camp_payments', cp.id, c.club_id, cp.player_id, cp.kind, cp.amount, cp.paid_on, cp.recorded_by,
             exists (select 1 from public.camp_payments r where r.participant_id = cp.participant_id and r.amount < 0)
        from public.camp_payments cp join public.camps c on c.id = cp.camp_id
       where cp.method = 'Наличные' and cp.amount > 0 and cp.player_id is not null
      union all
      select 'match_payments', mp.id, m.club_id, mp.player_id, null, mp.amount, mp.paid_on, mp.recorded_by,
             exists (select 1 from public.match_payments c where c.cancels = mp.id)
        from public.match_payments mp join public.matches m on m.id = mp.match_id
       where mp.method = 'Наличные' and mp.amount > 0 and mp.cancels is null
      union all
      select 'tournament_payments', tp.id, t.club_id, tp.player_id, null, tp.amount, tp.paid_on, tp.recorded_by,
             exists (select 1 from public.tournament_payments c where c.cancels = tp.id)
        from public.tournament_payments tp join public.tournaments t on t.id = tp.tournament_id
       where tp.method = 'Наличные' and tp.amount > 0 and tp.cancels is null
      union all
      select 'service_payments', sp.id, pl1.club_id, sp.player_id, sp.kind, sp.amount, sp.paid_on, sp.recorded_by,
             exists (select 1 from public.service_payments c where c.cancels = sp.id)
        from public.service_payments sp join public.players pl1 on pl1.id = sp.player_id
       where sp.method = 'Наличные' and sp.amount > 0 and sp.op in ('payment', 'opening_balance') and sp.cancels is null
    ) s
    join public.players pl on pl.id = s.player_id
    left join public.groups g on g.id = pl.group_id
    left join owner_private.cash_holder_assignments a on a.source_type = s.stype and a.source_id = s.sid
   where s.club_id = p_club
$$;

-- Остаток по источнику: подтверждено и резерв ожидающих передач (Н3).
create or replace function owner_private.cash_state(p_club uuid)
returns table (stype text, sid uuid, player_id uuid, player_name text, kind text, amount numeric, paid_on date, location text,
               recorded_by uuid, holder_id uuid, disputed boolean, confirmed numeric, reserved numeric)
language sql stable security definer set search_path = '' as $$
  select s.stype, s.sid, s.player_id, s.player_name, s.kind, s.amount, s.paid_on, s.location, s.recorded_by, s.holder_id, s.disputed,
         coalesce((select sum(i.confirmed) from owner_private.cash_handover_items i join owner_private.cash_handovers h on h.id = i.handover_id
                    where i.source_type = s.stype and i.source_id = s.sid and h.status = 'confirmed'), 0),
         coalesce((select sum(i.declared) from owner_private.cash_handover_items i join owner_private.cash_handovers h on h.id = i.handover_id
                    where i.source_type = s.stype and i.source_id = s.sid and h.status = 'pending'), 0)
    from owner_private.cash_sources(p_club) s
$$;

-- Клуб администратора (не Owner): users.club_id, только is_admin() или локальный админ.
create or replace function owner_private.cash_admin_club() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; c uuid;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select u.club_id into c from public.users u where u.id = uid;
  if c is null or not (public.is_admin() or public.has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return c;
end $$;

-- Получатель наличных: назначенный аккаунт с активной ролью Owner своего клуба (Н7). Любой другой Owner получателем не считается.
create or replace function owner_private.cash_is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from owner_private.cash_receivers r
                  join owner_private.grants g on g.user_id = r.user_id and g.club_id = r.club_id and g.role = 'owner' and g.revoked_at is null
                 where r.user_id = public.current_user_id())
$$;

create or replace function owner_private.cash_receiver_club() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; c uuid;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select r.club_id into c from owner_private.cash_receivers r
    join owner_private.grants g on g.user_id = r.user_id and g.club_id = r.club_id and g.role = 'owner' and g.revoked_at is null
   where r.user_id = uid;
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return c;
end $$;

create or replace function owner_private.cash_handover_json(h owner_private.cash_handovers) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', h.id, 'status', h.status, 'comment', h.comment, 'created_at', h.created_at, 'decided_at', h.decided_at,
    'decision_comment', h.decision_comment, 'sender_id', h.sender_id,
    'sender_name', (select u.display_name from public.users u where u.id = h.sender_id),
    'declared_total', coalesce((select sum(i.declared) from owner_private.cash_handover_items i where i.handover_id = h.id), 0),
    'confirmed_total', coalesce((select sum(i.confirmed) from owner_private.cash_handover_items i where i.handover_id = h.id), 0),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'type', i.source_type, 'source_id', i.source_id,
        'declared', i.declared, 'confirmed', i.confirmed,
        'player_name', (select s.player_name from owner_private.cash_sources(h.club_id) s where s.stype = i.source_type and s.sid = i.source_id),
        'paid_on', (select s.paid_on from owner_private.cash_sources(h.club_id) s where s.stype = i.source_type and s.sid = i.source_id),
        'kind', (select s.kind from owner_private.cash_sources(h.club_id) s where s.stype = i.source_type and s.sid = i.source_id))
        order by i.source_type, i.source_id) from owner_private.cash_handover_items i where i.handover_id = h.id), '[]'::jsonb))
$$;

create or replace function public.cash_handover_role() returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if owner_private.cash_is_owner() then return 'owner'; end if;
  if public.is_admin() or public.has_location_admin() then return 'admin'; end if;
  raise exception 'forbidden' using errcode = '42501';
end $$;

-- Мой остаток: платежи, где ответственный я (Н10).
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
      'disputed_count', count(*) filter (where s.disputed))
    into tot from owner_private.cash_state(club) s where s.holder_id = uid and (s.amount - s.confirmed > 0);
  return jsonb_build_object('items', items, 'totals', tot);
end $$;

-- Создание передачи: p_items = [{type, id, amount}] (Н5, Н11).
create or replace function public.cash_handover_create(p_items jsonb, p_comment text, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; com text; h owner_private.cash_handovers; it record; st record; same boolean; norm jsonb;
begin
  club := owner_private.cash_admin_club();
  uid := public.current_user_id();
  if owner_private.cash_is_owner() then raise exception 'owner cannot hand over' using errcode = '42501'; end if;
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  -- Идемпотентный ключ сериализуется независимо от набора платежей и передачи: параллельные запросы с одним ключом идут по очереди.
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
  -- Повтор запроса: тот же ключ и те же позиции возвращают первую передачу.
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
  -- Блокировки по источникам в фиксированном порядке, затем проверка остатка.
  for it in select x ->> 't' as stype, (x ->> 'i')::uuid as sid, (x ->> 'a')::numeric as amt from jsonb_array_elements(norm) x order by 1, 2 loop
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

-- Отмена автором, пока «Ожидает» (Н6).
create or replace function public.cash_handover_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; h owner_private.cash_handovers;
begin
  club := owner_private.cash_admin_club();
  uid := public.current_user_id();
  select * into h from owner_private.cash_handovers x where x.id = p_id and x.club_id = club and x.sender_id = uid for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if h.status = 'cancelled' then return owner_private.cash_handover_json(h); end if;
  if h.status <> 'pending' then raise exception 'not pending' using errcode = '22023'; end if;
  update owner_private.cash_handovers x set status = 'cancelled', decided_at = now(), decided_by = uid where x.id = p_id returning * into h;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'cash_handover.cancel', 'cash_handover', h.id, owner_private.cash_handover_json(h));
  return owner_private.cash_handover_json(h);
end $$;

-- Список: администратор видит свои, Owner все передачи клуба (Н10).
create or replace function public.cash_handover_list(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; uid uuid; owner boolean;
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_status is not null and p_status not in ('pending', 'confirmed', 'rejected', 'cancelled') then raise exception 'bad status' using errcode = '22023'; end if;
  owner := owner_private.cash_is_owner();
  if owner then club := owner_private.cash_receiver_club(); else club := owner_private.cash_admin_club(); end if;
  return coalesce((select jsonb_agg(owner_private.cash_handover_json(h) order by h.created_at desc, h.id)
    from (select * from owner_private.cash_handovers x
           where x.club_id = club and (owner or x.sender_id = uid) and (p_status is null or x.status = p_status)
           order by x.created_at desc, x.id limit 200) h), '[]'::jsonb);
end $$;

-- Решение Owner: подтвердить фактические суммы или отклонить (Н7, Н11).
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
  select * into h from owner_private.cash_handovers x where x.id = p_id and x.club_id = club for update;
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

-- Сводка Owner: остатки по ответственным и платежи без ответственного; фильтр по локации (Н10, Н12).
create or replace function public.cash_handover_owner_overview(p_location text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.cash_receiver_club();
  return jsonb_build_object(
    'holders', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.holder_id, 'name', coalesce(u.display_name, 'не указан'),
        'unhanded', x.unhanded, 'reserved', x.reserved, 'available', x.unhanded - x.reserved, 'disputed_count', x.disputed_count)
        order by u.display_name, x.holder_id)
      from (select s.holder_id,
                   coalesce(sum(s.amount - s.confirmed) filter (where not s.disputed), 0) as unhanded,
                   coalesce(sum(s.reserved) filter (where not s.disputed), 0) as reserved,
                   count(*) filter (where s.disputed and s.amount - s.confirmed > 0) as disputed_count
              from owner_private.cash_state(club) s
             where s.holder_id is not null and s.amount - s.confirmed > 0 and (p_location is null or s.location = p_location)
             group by s.holder_id) x left join public.users u on u.id = x.holder_id), '[]'::jsonb),
    'unattributed', coalesce((select jsonb_agg(jsonb_build_object('type', s.stype, 'id', s.sid, 'player_name', s.player_name, 'kind', s.kind,
        'paid_on', s.paid_on, 'amount', s.amount, 'location', s.location) order by s.paid_on, s.stype, s.sid)
      from owner_private.cash_state(club) s where s.holder_id is null and (p_location is null or s.location = p_location)), '[]'::jsonb),
    'locations', coalesce((select jsonb_agg(l order by l) from (select distinct s.location as l from owner_private.cash_state(club) s where s.location is not null) q), '[]'::jsonb),
    'admins', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', coalesce(u.display_name, 'не указан')) order by u.display_name, u.id)
      from public.users u where u.club_id = club and (u.is_admin or exists (select 1 from public.location_admins la where la.user_id = u.id))), '[]'::jsonb));
end $$;

-- Ручное назначение ответственного историческому платежу (Н8).
create or replace function public.cash_handover_assign(p_type text, p_id uuid, p_holder uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; why text; s record; a owner_private.cash_holder_assignments;
begin
  club := owner_private.cash_receiver_club();
  uid := public.current_user_id();
  why := nullif(btrim(coalesce(p_reason, '')), '');
  if why is null or char_length(why) > 500 then raise exception 'reason required' using errcode = '22023'; end if;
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

-- Права: внутренние функции закрыты, RPC только authenticated.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'owner_private' and p.proname like 'cash\_%') or (n.nspname = 'public' and p.proname like 'cash\_handover\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
