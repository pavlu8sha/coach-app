-- #1234: cancelled ordinary club event obligations; historical charges and receipts remain immutable here.
begin;
do $migration$
declare spec record; f_oid oid; ddl text; i integer; pre_meta record; post_meta record;
begin
  for spec in select * from (values
    ('public.club_event_participants_list(uuid,text)', 's', 1, array['p_event','p_status'], '8749cc4fc7b17cec590747d11f52fd5604215c213d6eeccac358e66aad36c5ad', '6fc1564616d2ec4781ed37b9b7edb67707347f1154fc83b3014351d77a17b6d6',
     array[$q$'debt', case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(coalesce(pt.individual_price, ev.base_price) - b.counted, 0) end,$q$,$q$'obligation_cancelled', (ev.status = 'cancelled' or pt.status = 'cancelled'),
             'pay_state', case when coalesce(pt.individual_price, ev.base_price) > b.counted then 'debt'$q$],
     array[$q$'debt', greatest(coalesce(pt.individual_price, ev.base_price) - b.counted, 0),$q$,$q$'pay_state', case when coalesce(pt.individual_price, ev.base_price) > b.counted then 'debt'$q$]),
    ('public.club_event_get(uuid)', 's', 0, array['p_id'], 'f2ae54b2515637ae518f5618a84b55612e52163d470178cebc17083996105ff3', 'bb877df94d43f937e596a11e60946686c1fa8716d601d701066ccf49008f47d5',
     array[$q$'debt', coalesce(sum(greatest(b.price - b.counted, 0)) filter (where e.status <> 'cancelled' and b.participant_status <> 'cancelled'), 0),$q$,$q$ as counted, x.status as participant_status
                          from club_event_participants x$q$],
     array[$q$'debt', coalesce(sum(greatest(b.price - b.counted, 0)), 0),$q$,$q$ as counted
                          from club_event_participants x$q$]),
    ('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)', 'v', 0, array['p_event','p_player','p_amount','p_method','p_paid_on','p_request'], 'e77a8c591471fe97107ce9289b67320535e0ebc1a82cb38e12dc8dc70eab090a', '54abdd622dad6c9f94dd42ac74081848667ad9f22a00316286348e5dd09c08cf',
     array[$q$'debt', case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(price - counted, 0) end, 'overpay', greatest(counted - price, 0), 'overpay_added', null);$q$],
     array[$q$'debt', greatest(price - counted, 0), 'overpay', greatest(counted - price, 0), 'overpay_added', null);$q$])
  ) as s(signature,volatility,defaults,args,before_sha,after_sha,before_clauses,after_clauses) loop
    f_oid := pg_catalog.to_regprocedure(spec.signature);
    select p.proowner,p.proacl,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex') as digest
      into pre_meta from pg_catalog.pg_proc p where p.oid=f_oid and p.prokind = 'f' and p.prolang = (select oid from pg_catalog.pg_language where lanname='plpgsql')
       and p.prosecdef and p.provolatile = spec.volatility::"char" and not p.proisstrict and not p.proretset
       and p.prorettype = 'pg_catalog.jsonb'::regtype and p.proconfig = array['search_path=public']
       and p.proargnames = spec.args and p.pronargdefaults = spec.defaults
       and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
       and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
       and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE')
       and (select count(*) from pg_catalog.pg_proc q where q.pronamespace=p.pronamespace and q.proname=p.proname)=1;
    if not found or pre_meta.digest is distinct from spec.before_sha then
      raise exception '0347 rollback refuses exact predecessor: %', spec.signature using errcode='55000';
    end if;
    ddl := pg_catalog.replace(pg_catalog.pg_get_functiondef(f_oid),pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10));
    for i in 1..cardinality(spec.before_clauses) loop
      if length(ddl)-length(replace(ddl,spec.before_clauses[i],''))<>length(spec.before_clauses[i]) then
        raise exception '0347 clause drift: %, %', spec.signature, i using errcode='55000';
      end if;
      ddl := replace(ddl,spec.before_clauses[i],spec.after_clauses[i]);
    end loop;
    execute ddl;
    select p.proowner,p.proacl,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex') as digest
      into post_meta from pg_catalog.pg_proc p where p.oid=f_oid and p.prokind = 'f' and p.prolang = (select oid from pg_catalog.pg_language where lanname='plpgsql')
       and p.prosecdef and p.provolatile = spec.volatility::"char" and not p.proisstrict and not p.proretset
       and p.prorettype = 'pg_catalog.jsonb'::regtype and p.proconfig = array['search_path=public']
       and p.proargnames = spec.args and p.pronargdefaults = spec.defaults
       and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
       and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
       and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE');
    if not found or post_meta.digest is distinct from spec.after_sha or post_meta.proowner is distinct from pre_meta.proowner or post_meta.proacl is distinct from pre_meta.proacl then
      raise exception '0347 unexpected definition or ACL: %',spec.signature using errcode='55000';
    end if;
  end loop;
end $migration$;
commit;
