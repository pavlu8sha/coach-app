-- Откат 0286 (#719 этап 2a): стирает выдачи возвратов, их распределения и журнал обязательства Дима и клуб.
-- Перед откатом выгрузить owner_private.cash_refund_fundings, cash_refund_allocations, cash_settlement_entries.
-- Возвращает тела функций этапа 1 (0284), в том числе прежнюю cash_handover_cancel(uuid) без ключа; фронтенд при откате тоже откатывать.
drop function if exists public.cash_refund_registry();
drop function if exists public.cash_refund_void(uuid, text, uuid);
drop function if exists public.cash_refund_issue(text, uuid, numeric, text, uuid);
drop function if exists public.cash_handover_cancel(uuid, uuid);
drop function if exists owner_private.cash_funding_json(owner_private.cash_refund_fundings);
drop function if exists owner_private.cash_settlement_open(uuid);
drop function if exists owner_private.cash_receiver_free(uuid);
drop function if exists owner_private.cash_admin_free(uuid, uuid);
drop table if exists owner_private.cash_settlement_entries;
drop table if exists owner_private.cash_refund_allocations;
drop table if exists owner_private.cash_refund_fundings;
drop function if exists owner_private.cash_refund_guard();
drop function if exists owner_private.cash_state(uuid);
drop function if exists owner_private.cash_sources(uuid);
drop function if exists owner_private.cash_returns(uuid);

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

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'owner_private' and p.proname like 'cash\_%') or (n.nspname = 'public' and p.proname like 'cash\_handover\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
