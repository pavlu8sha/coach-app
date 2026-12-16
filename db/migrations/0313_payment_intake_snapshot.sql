-- #727: immutable payment intake and scoped cash reporting, without backfill or RLS changes.
begin;
alter table public.payments add column if not exists intake_branch text;
comment on column public.payments.intake_branch is 'Branch at actual intake; null means not established. Historical rows are not inferred from the current group.';

-- The choices are configured group locations of the player's club. Existing exact location permissions
-- apply to local staff; eligibility to write a payment still comes from the existing payment INSERT RLS.
create or replace function public.payment_intake_branches(pid uuid) returns text[]
language plpgsql stable security invoker set search_path = '' as $$
begin
  if not public.is_admin() and not public.is_location_admin(public.player_location(pid)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select array_agg(distinct g.location order by g.location)
      from public.players p join public.groups g on g.club_id = p.club_id
     where p.id = pid and nullif(btrim(g.location), '') is not null
       and (public.is_admin() or public.is_location_admin(g.location))
  ), '{}'::text[]);
end $$;

-- Validate non-null snapshots even on direct inserts. Corrections linked to the original do
-- not acquire a branch from the correcting employee or the player's current group.
create or replace function public.payments_set_intake_branch() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare original_branch text;
begin
  if new.cancels is not null then
    select p.intake_branch into original_branch from public.payments p where p.id = new.cancels;
    if not found then raise exception 'cancelled payment not found' using errcode = '22023'; end if;
    new.intake_branch := original_branch;
  elsif new.intake_branch is not null and not (new.intake_branch = any(public.payment_intake_branches(new.player_id))) then
    raise exception 'invalid intake branch' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists payments_intake_branch on public.payments;
create trigger payments_intake_branch before insert on public.payments
  for each row execute function public.payments_set_intake_branch();

-- For a lost response after a transfer, the existing report already permits the author
-- to see their own receipt at an assigned intake branch. Return only the matched ID;
-- this does not grant access to players, other receipts or journal fields.
create or replace function public.payment_intake_receipt(req uuid, pid uuid, amt numeric, d date, mth text, fm date, branch text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); ex public.payments;
begin
  if me is null or req is null then return null; end if;
  select p.* into ex from public.payments p
    join public.players pl on pl.id = p.player_id
    where p.recorded_by = me and p.request_id = req and p.player_id = pid
      and (public.is_admin() or (
        p.intake_branch is not null and public.is_location_admin(p.intake_branch)
        and pl.club_id = public.club_event_current_club()
      ));
  if not found then return null; end if;
  if ex.amount = amt and ex.paid_on = d and ex.for_month is not distinct from fm
     and ex.method is not distinct from mth and (branch is null or branch = ex.intake_branch) then
    return ex.id;
  end if;
  raise exception 'request id reused' using errcode = '22023';
end $$;

-- Separate name preserves old clients and avoids ambiguous overload resolution by PostgREST.
-- Replay checks the exact supplied branch or (for an unambiguous auto choice) the stored value.
create or replace function public.payment_add_at_branch(req uuid, pid uuid, amt numeric, d date, mth text, fm date, branch text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare ex public.payments; newid uuid; a numeric(10,2); opts text[]; chosen text;
begin
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  if amt is null or round(amt, 2) = 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if d is null then raise exception 'bad date' using errcode = '22023'; end if;
  a := round(amt, 2);
  select * into ex from public.payments p where p.recorded_by = public.current_user_id() and p.request_id = req;
  if not found then
    newid := public.payment_intake_receipt(req, pid, a, d, mth, fm, branch);
    if newid is not null then return jsonb_build_object('id', newid, 'duplicate', true); end if;
    opts := public.payment_intake_branches(pid);
    if branch is null and cardinality(opts) > 1 then
      raise exception 'choose intake branch' using errcode = '22023';
    end if;
    chosen := coalesce(branch, opts[1]);
    insert into public.payments (player_id, amount, paid_on, for_month, method, request_id, intake_branch)
    values (pid, a, d, fm, mth, req, chosen)
    on conflict (recorded_by, request_id) where request_id is not null do nothing
    returning id into newid;
    if newid is not null then
      return jsonb_build_object('id', newid, 'duplicate', false);
    end if;
    select * into ex from public.payments p where p.recorded_by = public.current_user_id() and p.request_id = req;
    if not found then
      newid := public.payment_intake_receipt(req, pid, a, d, mth, fm, branch);
      if newid is not null then return jsonb_build_object('id', newid, 'duplicate', true); end if;
      raise exception 'request id conflict' using errcode = '40001';
    end if;
    if chosen is distinct from ex.intake_branch then raise exception 'request id reused' using errcode = '22023'; end if;
  end if;
  if ex.player_id = pid and ex.amount = a and ex.paid_on = d and ex.for_month is not distinct from fm
     and ex.method is not distinct from mth and (branch is null or branch = ex.intake_branch) then
    return jsonb_build_object('id', ex.id, 'duplicate', true);
  end if;
  raise exception 'request id reused' using errcode = '22023';
end $$;

revoke all on function public.payment_intake_branches(uuid),
  public.payments_set_intake_branch(), public.payment_intake_receipt(uuid, uuid, numeric, date, text, date, text), public.payment_add_at_branch(uuid, uuid, numeric, date, text, date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.payment_intake_branches(uuid),
  public.payment_intake_receipt(uuid, uuid, numeric, date, text, date, text),
  public.payment_add_at_branch(uuid, uuid, numeric, date, text, date, text) to authenticated;

-- Keep all other 0276 cash sources and access predicates unchanged.
CREATE OR REPLACE FUNCTION public.cash_report(p_from date, p_to date, p_location text DEFAULT NULL::text, p_staff uuid DEFAULT NULL::uuid, p_method text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare res jsonb;
begin
  if not is_admin() and not has_location_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'bad period' using errcode = '22023'; end if;

  with src as (
    select 'Абонемент' as kind, p.id, p.player_id, p.amount, p.paid_on, p.method, p.recorded_by, p.recorded_at, p.intake_branch as location
      from payments p join players pl on pl.id = p.player_id
     where is_admin() or pl.club_id = club_event_current_club()
    union all
    select 'Сбор', c.id, c.player_id, c.amount, c.paid_on, c.method, c.recorded_by, c.recorded_at, cm.location
      from camp_payments c left join camps cm on cm.id = c.camp_id
    union all
    select 'Взнос матча', m.id, m.player_id, m.amount, m.paid_on, m.method, m.recorded_by, m.recorded_at, null
      from match_payments m
     where m.method is distinct from 'import' -- 0276 (#1025): техническая строка 0071 не деньги
    union all
    select 'Взнос события', t.id, t.player_id, t.amount, t.paid_on, t.method, t.recorded_by, t.recorded_at, null
      from tournament_payments t
     where t.method is distinct from 'import' -- 0276 (#1025)
    union all
    select case sp.kind when 'equipment' then 'Экипировка' when 'individual' then 'Индивидуальное' when 'visit' then 'Доп. посещение' when 'own_visit' then 'Оплата за визит' when 'event' then 'Мероприятие' else 'Доп. занятие' end,
           sp.id, sp.player_id, sp.amount, sp.paid_on, sp.method, sp.recorded_by, sp.recorded_at,
           case sp.kind when 'equipment' then (select eo.location from equipment_orders eo where eo.id = sp.ref_id)
                        when 'extra' then (select es.place from extra_sessions es where es.id = sp.ref_id)
                        when 'visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id)
                        when 'own_visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id) end
      from service_payments sp
     where sp.op <> 'opening_balance' and (sp.kind <> 'event' or exists (select 1 from club_events ce where ce.id = sp.ref_id and ce.club_id = club_event_current_club())) -- 0188: остатки до начала учёта не деньги периода; 0210: платежи мероприятий только своего клуба
  ), rows_f as (
    select s.*, case when s.method in ('Наличные', 'Перевод') then s.method else 'не указан' end as method_key
      from src s
     where s.paid_on between p_from and p_to
       and (p_location is null or s.location = p_location)
       and (p_staff is null or s.recorded_by = p_staff)
       and (is_admin() or (s.recorded_by = current_user_id()
                           and s.location in (select la.location from location_admins la where la.user_id = current_user_id())))
  ), rows_m as (
    select * from rows_f where p_method is null or method_key = p_method
  )
  select jsonb_build_object(
    'total', coalesce((select sum(amount) from rows_m), 0),
    'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', method_key, 'sum', sm) order by method_key)
                             from (select method_key, sum(amount) sm from rows_m group by method_key) x), '[]'::jsonb),
    'by_staff', coalesce((select jsonb_agg(jsonb_build_object('staff_id', staff_id, 'name', staff_name, 'sum', sm) order by staff_name)
                            from (select r.recorded_by as staff_id, coalesce(u.display_name, 'не указан') as staff_name, sum(r.amount) sm
                                    from rows_m r left join users u on u.id = r.recorded_by
                                   group by r.recorded_by, u.display_name) x), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
                        'id', r.id, 'kind', r.kind, 'player', pl.full_name, 'amount', r.amount, 'paid_on', r.paid_on,
                        'method', r.method_key, 'staff', coalesce(u.display_name, 'не указан'), 'recorded_at', r.recorded_at,
                        'location', r.location)
                       order by r.paid_on, r.recorded_at nulls last, r.id)
                     from rows_m r join players pl on pl.id = r.player_id left join users u on u.id = r.recorded_by), '[]'::jsonb)
  ) into res;
  return res;
end $function$;
commit;
