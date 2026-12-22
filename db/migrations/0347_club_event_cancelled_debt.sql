-- #1234: cancelled ordinary club event debts; do not alter journal, prices, receipt or ACL.
begin;
do $migration$
declare spec record; f_oid oid; ddl text; old_body text; pre_meta record; post_meta record;
begin
  if not (exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.is_admin()') and p.prosecdef and p.proconfig=array['search_path=""'] and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='99c54b610a11d7e1faf72cedcfa80f3e702d64191240fa24c7133f7548f52e00')
  and exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_event_current_club()') and p.prosecdef and p.proconfig=array['search_path=""'] and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='a513431d3a6ba68dad03bb4223ff563031791bbd706e531cfbc5afc60f575a14')
  and exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.service_payments')
    and t.tgname='service_payments_event_guard' and t.tgfoid=pg_catalog.to_regprocedure('public.service_payments_event_guard()')
    and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=7 and t.tgqual is null and t.tgnargs=0)) then
    raise exception '0347 requires canonical club helpers and enabled payment trigger' using errcode='55000';
  end if;
  for spec in select * from (values
    ('public.club_event_participants_list(uuid,text)','s','pg_catalog.jsonb',array['p_event','p_status'],1,'NULL::text',true,'6fc1564616d2ec4781ed37b9b7edb67707347f1154fc83b3014351d77a17b6d6','e3be259d0438e68e690a6a43f495cc571f53e6a05ce8737a2a276bd5fd9fb2f8', $body$
declare c uuid; ev public.club_events;
begin
  c := public.club_event_assert_admin();
  if p_status is not null and p_status not in ('active', 'cancelled') then raise exception 'bad status' using errcode = '22023'; end if;
  select * into ev from public.club_events where id = p_event;
  if not found then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ev.club_id <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', pt.id, 'player_id', pl.id, 'full_name', pl.full_name, 'group_id', pl.group_id, 'group_name', g.name,
             'player_status', pl.status, 'status', pt.status, 'base_price', ev.base_price, 'individual_price', pt.individual_price,
             'price', coalesce(pt.individual_price, ev.base_price),
             'counted', b.counted,
             'debt', case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(coalesce(pt.individual_price, ev.base_price) - b.counted, 0) end,
             'overpay', greatest(b.counted - coalesce(pt.individual_price, ev.base_price), 0),
             'obligation_cancelled', (ev.status = 'cancelled' or pt.status = 'cancelled'),
             'pay_state', case when coalesce(pt.individual_price, ev.base_price) > b.counted then 'debt'
                               when b.counted > coalesce(pt.individual_price, ev.base_price) then 'overpaid' else 'paid' end,
             'not_in_group', exists (select 1 from public.club_event_groups eg where eg.event_id = ev.id)
                             and (pl.group_id is null or not exists (select 1 from public.club_event_groups eg where eg.event_id = ev.id and eg.group_id = pl.group_id)))
           order by pl.full_name, pt.id)
      from public.club_event_participants pt join public.players pl on pl.id = pt.player_id left join public.groups g on g.id = pl.group_id
           cross join lateral (select coalesce(sum(sp.amount), 0) as counted from public.service_payments sp
                                where sp.kind = 'event' and sp.ref_id = pt.event_id and sp.player_id = pt.player_id and sp.op = 'payment') b
     where pt.event_id = p_event and (p_status is null or pt.status = p_status)), '[]'::jsonb);
end $body$),
    ('public.club_event_get(uuid)','s','pg_catalog.jsonb',array['p_id'],0,null::text,true,'bb877df94d43f937e596a11e60946686c1fa8716d601d701066ccf49008f47d5','800eb226bcbc38da72040d8f84bc3f4b5182839bf0686a79f22441e51f5e781a', $body$
declare e public.club_events; c uuid;
begin
  c := public.club_event_assert_admin();
  select * into e from public.club_events where id = p_id;
  if not found or e.status = 'deleted' then raise exception 'event not found' using errcode = 'P0002'; end if;
  if e.club_id <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'id', e.id, 'club_id', e.club_id, 'name', e.name, 'description', e.description, 'starts_on', e.starts_on, 'starts_time', e.starts_time, 'place', e.place,
    'base_price', e.base_price, 'signup_deadline', e.signup_deadline, 'capacity', e.capacity, 'status', e.status,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'finance', (select jsonb_build_object('counted', coalesce(sum(b.counted), 0), 'debt', coalesce(sum(greatest(b.price - b.counted, 0)) filter (where e.status <> 'cancelled' and b.participant_status <> 'cancelled'), 0),
                                          'overpay', coalesce(sum(greatest(b.counted - b.price, 0)), 0))
                  from (select coalesce(x.individual_price, e.base_price) as price,
                               coalesce((select sum(sp.amount) from public.service_payments sp where sp.kind = 'event' and sp.ref_id = e.id and sp.player_id = x.player_id and sp.op = 'payment'), 0) as counted, x.status as participant_status
                          from public.club_event_participants x where x.event_id = e.id) b),
    'active_count', (select count(*) from public.club_event_participants x where x.event_id = e.id and x.status = 'active'),
             'free_places', case when e.capacity is null then null else greatest(e.capacity - (select count(*) from public.club_event_participants x where x.event_id = e.id and x.status = 'active'), 0) end,
             'over_limit', coalesce(e.capacity < (select count(*) from public.club_event_participants x where x.event_id = e.id and x.status = 'active'), false),
             'club_wide', not exists (select 1 from public.club_event_groups g where g.event_id = e.id),
    'group_ids', coalesce((select jsonb_agg(g.group_id order by g.group_id) from public.club_event_groups g where g.event_id = e.id), '[]'::jsonb),
    'group_names', coalesce((select jsonb_agg(gr.name order by gr.name) from public.club_event_groups g join public.groups gr on gr.id = g.group_id where g.event_id = e.id), '[]'::jsonb));
end $body$),
    ('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)','v','pg_catalog.jsonb',array['p_event','p_player','p_amount','p_method','p_paid_on','p_request'],0,null::text,true,'54abdd622dad6c9f94dd42ac74081848667ad9f22a00316286348e5dd09c08cf','8d4a327ade817e5f27a0c556c035418ec75b6486ae11413ff9d1e7899ba1efcb', $body$
declare c uuid; uid uuid := public.current_user_id(); ev public.club_events; pt public.club_event_participants; ex public.service_payments;
        price numeric; counted numeric; pid uuid; before_amt numeric;
begin
  c := public.club_event_assert_admin();
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount >= 100000000 then raise exception 'bad amount' using errcode = '22023'; end if;
  perform public.service_method_ok(p_method);
  if p_paid_on is not null and p_paid_on > public.tbilisi_day(now()) then raise exception 'bad date' using errcode = '22023'; end if;
  select * into ev from public.club_events where id = p_event for update;
  if not found then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ev.club_id <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into pt from public.club_event_participants where event_id = p_event and player_id = p_player for update;
  -- повтор запроса: тот же результат без новой строки; тот же ключ с другими параметрами отклоняется
  select * into ex from public.service_payments where recorded_by = uid and request_id = p_request;
  if found then
    if ex.kind = 'event' and ex.ref_id = p_event and ex.player_id = p_player and ex.amount = p_amount and ex.method = btrim(p_method)
       and (p_paid_on is null or ex.paid_on = p_paid_on) then
      price := coalesce(pt.individual_price, ev.base_price);
      counted := coalesce((select sum(sp.amount) from public.service_payments sp where sp.kind = 'event' and sp.ref_id = p_event and sp.player_id = p_player and sp.op = 'payment'), 0);
      return jsonb_build_object('applied', false, 'payment_id', ex.id, 'price', price, 'counted', counted,
                                'debt', case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(price - counted, 0) end, 'overpay', greatest(counted - price, 0), 'overpay_added', null);
    end if;
    raise exception 'request id reused' using errcode = '22023';
  end if;
  if ev.status not in ('active', 'finished') then raise exception 'event not open for payments' using errcode = '55000'; end if;
  if pt.id is null then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if pt.status <> 'active' then raise exception 'participant cancelled' using errcode = '55000'; end if;
  insert into public.service_payments (kind, ref_id, player_id, amount, paid_on, method, op, request_id)
  values ('event', p_event, p_player, p_amount, coalesce(p_paid_on, public.tbilisi_day(now())), btrim(p_method), 'payment', p_request)
  returning id into pid;
  price := coalesce(pt.individual_price, ev.base_price);
  counted := coalesce((select sum(sp.amount) from public.service_payments sp where sp.kind = 'event' and sp.ref_id = p_event and sp.player_id = p_player and sp.op = 'payment'), 0);
  before_amt := counted - p_amount;
  return jsonb_build_object('applied', true, 'payment_id', pid, 'price', price, 'counted', counted,
                            'debt', greatest(price - counted, 0), 'overpay', greatest(counted - price, 0),
                            'overpay_added', greatest(p_amount - greatest(price - before_amt, 0), 0));
end $body$),
    ('public.service_payments_event_guard()','v','pg_catalog.trigger',null::text[],0,null::text,false,'13ea5d3c908e886a04838448b2dd3c8364dd68006ca704355498e6ad899f25d3','ea57f53d57e3a85531dd3a1e5ff71621c7e73ecd7c476e0f851e1e9966c4b9fc', $body$
declare ev public.club_events; pt public.club_event_participants;
begin
  if new.kind <> 'event' then return new; end if;
  if new.request_id is null then raise exception 'request id required' using errcode = '22023'; end if;
  if new.amount is null or new.amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  perform public.service_method_ok(new.method);
  if new.paid_on is null or new.paid_on > public.tbilisi_day(now()) then raise exception 'bad date' using errcode = '22023'; end if;
  select * into ev from public.club_events where id = new.ref_id for share;
  if not found then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ev.club_id is distinct from public.club_event_current_club() then raise exception 'forbidden' using errcode = '42501'; end if;
  if ev.status not in ('active', 'finished') then raise exception 'event not open for payments' using errcode = '55000'; end if;
  select * into pt from public.club_event_participants where event_id = ev.id and player_id = new.player_id for share;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if pt.status <> 'active' then raise exception 'participant cancelled' using errcode = '55000'; end if;
  return new;
end $body$)
  ) as s(signature,volatility,result,args,defaults,default_sql,client,before_sha,after_sha,target_body) loop
    f_oid:=pg_catalog.to_regprocedure(spec.signature);
    select p.proowner,p.proacl,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex') as digest,
      pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)) as body
      into pre_meta from pg_catalog.pg_proc p where p.oid=f_oid and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
       and p.prosecdef and p.provolatile=spec.volatility::"char" and not p.proisstrict and not p.proretset
       and p.prorettype=spec.result::pg_catalog.regtype and p.proconfig=array['search_path=public']
       and p.proargnames is not distinct from spec.args and p.pronargdefaults=spec.defaults
       and pg_catalog.pg_get_expr(p.proargdefaults,0) is not distinct from spec.default_sql
       and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')=spec.client
       and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
       and (not spec.client or exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
           where a.grantee=(select oid from pg_catalog.pg_roles where rolname='authenticated') and a.privilege_type='EXECUTE' and not a.is_grantable))
       and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
           where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
             (a.is_grantable or a.grantee not in (select oid from pg_catalog.pg_roles where rolname='service_role' or (spec.client and rolname='authenticated'))))))
       and (select count(*) from pg_catalog.pg_proc z where z.pronamespace=p.pronamespace and z.proname=p.proname)=1;
    if not found or pre_meta.digest is distinct from spec.before_sha then
      raise exception '0347 requires exact predecessor: %',spec.signature using errcode='55000';
    end if;
    old_body:=pre_meta.body;
    ddl:=pg_catalog.replace(pg_catalog.pg_get_functiondef(f_oid),pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10));
    if length(ddl)-length(replace(ddl,old_body,''))<>length(old_body) then
      raise exception '0347 exact body occurrence drift: %',spec.signature using errcode='55000';
    end if;
    execute replace(ddl,old_body,spec.target_body);
    execute 'alter function ' || spec.signature || ' set search_path to ' || pg_catalog.quote_literal('');
    select p.proowner,p.proacl,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex') as digest
      into post_meta from pg_catalog.pg_proc p where p.oid=f_oid and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
       and p.prosecdef and p.provolatile=spec.volatility::"char" and not p.proisstrict and not p.proretset
       and p.prorettype=spec.result::pg_catalog.regtype and p.proconfig=array['search_path=""']
       and p.proargnames is not distinct from spec.args and p.pronargdefaults=spec.defaults
       and pg_catalog.pg_get_expr(p.proargdefaults,0) is not distinct from spec.default_sql
       and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')=spec.client
       and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
       and (not spec.client or exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
           where a.grantee=(select oid from pg_catalog.pg_roles where rolname='authenticated') and a.privilege_type='EXECUTE' and not a.is_grantable))
       and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
           where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
             (a.is_grantable or a.grantee not in (select oid from pg_catalog.pg_roles where rolname='service_role' or (spec.client and rolname='authenticated'))))))
       and (select count(*) from pg_catalog.pg_proc z where z.pronamespace=p.pronamespace and z.proname=p.proname)=1;
    if not found or post_meta.digest is distinct from spec.after_sha
       or post_meta.proowner is distinct from pre_meta.proowner or post_meta.proacl is distinct from pre_meta.proacl then
      raise exception '0347 unexpected definition or ACL: %',spec.signature using errcode='55000';
    end if;
  end loop;
end $migration$;
commit;
