-- Откат 0491 (#1325): функции кассы, поступлений и правки способа снова без гостей сборов. Платежи не меняются. Повтор безопасен.
-- Отказывает, если оплата гостя уже в передаче, в выдаче возврата или за ней назначен ответственный: прежние функции ее не видят, остатки стали бы неверны.
-- Отказывает и при любой другой оплате гостя, пока владелец ее не сверил: после сверки тем же запуском сначала `set rollback_0491.reviewed = 'guest-payments';`.
begin;
set local lock_timeout = '5s';
create temp table m0491 (sig text, old_h text, new_h text, vol "char", app boolean) on commit drop;
insert into m0491 values
  ('owner_private.cash_sources(uuid)', '22877f664c9e4f8583c3845c2e869a1e', '33eaf88c652aedff532f899955c51af1', 's', false),
  ('owner_private.cash_handover_json(owner_private.cash_handovers)', '0e6fd0e805e6bff24e2258909b132d90', '90e286bd4a4dc00f5213c01bbba91148', 's', false),
  ('owner_private.income_rows(uuid[],date,date)', '0ee6f2277ebf20f29dcebd64600e3578', '328645ac220b99a0d0d749861a0ac2c7', 's', false),
  ('owner_private.income_dims(uuid[],date,date)', '98f6a93b470b7e370562c31cee2ff94e', 'f0868785b937b55e55aeacb9eb99c6e1', 's', false),
  ('public.cash_handover_my_balance()', '4f1f09ed7e3c0ec2a238915f90539fdb', 'f10e098f1db10ca56839114a11de64bb', 's', true),
  ('public.cash_handover_owner_overview(text)', '5c31e3e7d2a08709256348f29587c55e', '0910079779cdc2cae122b9eea4c80b77', 's', true),
  ('public.cash_refund_registry()', 'c18f0190d68c6094f486c7a84438f540', '9b242da8483db3f9d6b91809e96e5be0', 's', true),
  ('public.cash_settlement_overview()', '3662c38aa69176c65017d0703b4557e3', 'a61ae71343799585354434a8123ec7aa', 's', true),
  ('public.payment_method_change(text,uuid,text,text)', 'ed77fea9d7eb4ffbc4f267d22992450d', '28fb8c059b669a79b7929dedcdf7c9b5', 'v', true),
  ('public.cash_report(date,date,text,uuid,text)', '840d1b3db92cd4846f3ecb029770da8a', 'b44a9653cc4cc33771ef73ac8874baa8', 's', true);
do $m$
declare r record; h text;
begin
  for r in select * from m0491 loop
    select md5(replace(p.prosrc, chr(13), '')) into h from pg_proc p
     where p.oid = to_regprocedure(r.sig) and p.prosecdef and p.provolatile = r.vol
       and p.proconfig = array[case when r.sig like 'public.cash_report(%' and md5(replace(p.prosrc, chr(13), '')) = r.old_h then 'search_path=public' else 'search_path=""' end]
       and p.proowner = current_user::regrole
       and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
         where a.grantor <> p.proowner or a.is_grantable or (a.grantee <> p.proowner and not (r.app and a.grantee = 'authenticated'::regrole)))
       and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
       and has_function_privilege('authenticated', p.oid, 'execute') = r.app;
    if h is null or h not in (r.old_h, r.new_h) then raise exception 'rollback 0491: неизвестное тело, настройка или право %, ничего не изменено', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
lock table public.camp_payments, owner_private.cash_handover_items, owner_private.cash_refund_allocations, owner_private.cash_refund_fundings, owner_private.cash_holder_assignments in share row exclusive mode;
do $m$
declare r record; def text;
begin
  if exists (select 1 from public.camp_payments x where x.player_id is null and (
       exists (select 1 from owner_private.cash_handover_items i where i.source_type = 'camp_payments' and i.source_id = x.id)
    or exists (select 1 from owner_private.cash_refund_allocations a where a.source_type = 'camp_payments' and a.source_id = x.id)
    or exists (select 1 from owner_private.cash_refund_fundings f where f.refund_type = 'camp_payments' and f.refund_id = x.id)
    or exists (select 1 from owner_private.cash_holder_assignments h where h.source_type = 'camp_payments' and h.source_id = x.id))) then
    raise exception 'rollback 0491: оплаты гостей сборов уже в кассовых операциях, ничего не изменено' using errcode = '55000';
  end if;
  if exists (select 1 from public.camp_payments x where x.player_id is null) and coalesce(current_setting('rollback_0491.reviewed', true), '') <> 'guest-payments' then
    raise exception 'rollback 0491: есть оплаты гостей сборов, после отката они пропадут из остатков, строк отчета и поступлений; сначала сверка (docs/acceptance/camp-guest-cash-0491.md), ничего не изменено' using errcode = '55000';
  end if;
  for r in select * from (values
    ('owner_private.cash_sources(uuid)',
     $q$cp.amount > 0 -- 0491: и гость сбора без игрока$q$,
     $q$cp.amount > 0 and cp.player_id is not null$q$),
    ('owner_private.cash_sources(uuid)',
     $q$s.player_id, coalesce(pl.full_name, owner_private.camp_guest_name(s.sid)), s.kind$q$,
     $q$s.player_id, pl.full_name, s.kind$q$),
    ('owner_private.cash_sources(uuid)',
     $q$    left join public.players pl on pl.id = s.player_id$q$,
     $q$    join public.players pl on pl.id = s.player_id$q$),
    ('owner_private.cash_handover_json(owner_private.cash_handovers)',
     $q$        'guest', (select s.player_id is null from owner_private.cash_sources(h.club_id) s where s.stype = i.source_type and s.sid = i.source_id),
        'paid_on', (select s.paid_on$q$,
     $q$        'paid_on', (select s.paid_on$q$),
    ('public.cash_handover_my_balance()',
     $q$'player_name', s.player_name, 'guest', s.player_id is null, 'kind'$q$,
     $q$'player_name', s.player_name, 'kind'$q$),
    ('public.cash_handover_owner_overview(text)',
     $q$'player_name', s.player_name, 'guest', s.player_id is null, 'kind'$q$,
     $q$'player_name', s.player_name, 'kind'$q$),
    ('public.cash_refund_registry()',
     $q$'player_name', coalesce(pl.full_name, owner_private.camp_guest_name(r.rid)), 'guest', r.player_id is null,$q$,
     $q$'player_name', pl.full_name,$q$),
    ('public.cash_refund_registry()',
     $q$owner_private.cash_returns(club) r left join public.players pl$q$,
     $q$owner_private.cash_returns(club) r join public.players pl$q$),
    ('public.cash_settlement_overview()',
     $q$'player_name', (select coalesce(pl.full_name, owner_private.camp_guest_name(f.refund_id)) from owner_private.cash_refund_fundings f left join public.players pl on pl.id = (select r.player_id from owner_private.cash_returns(club) r where r.rtype = f.refund_type and r.rid = f.refund_id limit 1) where f.id = t.funding_id),
        'guest', coalesce((select owner_private.camp_guest_name(f.refund_id) is not null from owner_private.cash_refund_fundings f where f.id = t.funding_id and f.refund_type = 'camp_payments'), false),$q$,
     $q$'player_name', (select pl.full_name from owner_private.cash_refund_fundings f join public.players pl on pl.id = (select r.player_id from owner_private.cash_returns(club) r where r.rtype = f.refund_type and r.rid = f.refund_id limit 1) where f.id = t.funding_id),$q$),
    ('owner_private.income_rows(uuid[],date,date)',
     $q$select 'camp', cp.id, c.club_id, cp.player_id, coalesce(pl.full_name, owner_private.camp_guest_name(cp.id)),$q$,
     $q$select 'camp', cp.id, c.club_id, cp.player_id, pl.full_name,$q$),
    ('owner_private.income_rows(uuid[],date,date)',
     $q$c.id = cp.camp_id left join public.players pl$q$,
     $q$c.id = cp.camp_id join public.players pl$q$),
    ('owner_private.income_dims(uuid[],date,date)',
     $q$then cpt.branch when r.player_id is not null then (select c.location from public.camps c where c.id = r.event_id) end$q$,
     $q$then cpt.branch else (select c.location from public.camps c where c.id = r.event_id) end$q$),
    ('owner_private.income_dims(uuid[],date,date)',
     $q$    left join public.players pl on pl.id = r.player_id$q$,
     $q$    join public.players pl on pl.id = r.player_id$q$),
    ('public.payment_method_change(text,uuid,text,text)',
     $q$if s.player is null and s.recorded_by is null then raise exception 'guest payment unconfirmed' using errcode = '55000'; end if;$q$,
     $q$if s.player is null then raise exception 'guest payment' using errcode = '22023'; end if;$q$)
  ) v(sig, old_s, new_s) loop
    if to_regprocedure(r.sig) is null then raise exception 'rollback 0491: нет функции %', r.sig using errcode = '55000'; end if;
    def := replace(pg_get_functiondef(to_regprocedure(r.sig)), chr(13), ''); -- на рабочей базе часть тел хранится с CRLF
    continue when position(r.old_s in def) = 0 and position(r.new_s in def) > 0;
    if length(def) - length(replace(def, r.old_s, '')) <> length(r.old_s) then
      raise exception 'rollback 0491: неизвестное тело %, ничего не изменено', r.sig using errcode = '55000';
    end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
end $m$;

CREATE OR REPLACE FUNCTION public.cash_report(p_from date, p_to date, p_location text DEFAULT NULL::text, p_staff uuid DEFAULT NULL::uuid, p_method text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $f$
declare res jsonb;
begin
  if not is_admin() and not has_location_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'bad period' using errcode = '22023'; end if;

  with src as (
    select 'Абонемент' as kind, p.id, p.player_id, p.amount, p.paid_on, p.method, p.recorded_by, p.recorded_at, p.intake_branch as location
      from payments p join players pl on pl.id = p.player_id
     where pl.club_id = club_event_current_club()  -- 0379: и администратору только свой клуб
    union all
    select 'Сбор', c.id, c.player_id, c.amount, c.paid_on, c.method, c.recorded_by, c.recorded_at, cm.location
      from camp_payments c left join camps cm on cm.id = c.camp_id
     where cm.club_id = public.my_club()  -- 0379: только свой клуб (гость сбора без игрока тоже)
    union all
    select 'Взнос матча', m.id, m.player_id, m.amount, m.paid_on, m.method, m.recorded_by, m.recorded_at, null
      from match_payments m
     where exists (select 1 from matches mx where mx.id = m.match_id and mx.club_id = public.my_club())  -- 0379: только свой клуб
       and m.method is distinct from 'import' -- 0276 (#1025): техническая строка 0071 не деньги
    union all
    select 'Взнос события', t.id, t.player_id, t.amount, t.paid_on, t.method, t.recorded_by, t.recorded_at, null
      from tournament_payments t
     where exists (select 1 from tournaments tx where tx.id = t.tournament_id and tx.club_id = public.my_club())  -- 0379: только свой клуб
       and t.method is distinct from 'import' -- 0276 (#1025)
    union all
    select case sp.kind when 'equipment' then 'Экипировка' when 'individual' then 'Индивидуальное' when 'visit' then 'Доп. посещение' when 'own_visit' then 'Оплата за визит' when 'event' then 'Мероприятие' when 'remote' then 'Дистанционный тренер' else 'Доп. занятие' end,
           sp.id, sp.player_id, sp.amount, sp.paid_on, sp.method, sp.recorded_by, sp.recorded_at,
           case sp.kind when 'equipment' then (select eo.location from equipment_orders eo where eo.id = sp.ref_id)
                        when 'extra' then (select es.place from extra_sessions es where es.id = sp.ref_id)
                        when 'visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id)
                        when 'own_visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id) end
      from service_payments sp
     where exists (select 1 from players px where px.id = sp.player_id and px.club_id = public.my_club())  -- 0379: только свой клуб
       and sp.op <> 'opening_balance' and (sp.kind <> 'event' or exists (select 1 from club_events ce where ce.id = sp.ref_id and ce.club_id = club_event_current_club())) -- 0188: остатки до начала учёта не деньги периода; 0210: платежи мероприятий только своего клуба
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
end $f$;
revoke all on function public.cash_report(date, date, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.cash_report(date, date, text, uuid, text) to authenticated;
do $m$
declare r record; h text;
begin
  for r in select * from m0491 loop
    select md5(replace(p.prosrc, chr(13), '')) into h from pg_proc p
     where p.oid = to_regprocedure(r.sig) and p.prosecdef and p.provolatile = r.vol
       and p.proconfig = array[case when r.sig like 'public.cash_report(%' and md5(replace(p.prosrc, chr(13), '')) = r.old_h then 'search_path=public' else 'search_path=""' end]
       and p.proowner = current_user::regrole
       and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
         where a.grantor <> p.proowner or a.is_grantable or (a.grantee <> p.proowner and not (r.app and a.grantee = 'authenticated'::regrole)))
       and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
       and has_function_privilege('authenticated', p.oid, 'execute') = r.app;
    if h is distinct from r.old_h then raise exception 'rollback 0491: после правки тело или настройки % не те, ничего не изменено', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
drop function if exists owner_private.camp_guest_name(uuid);
commit;
