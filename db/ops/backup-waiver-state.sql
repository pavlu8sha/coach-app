-- 0351: catalog contract + only the approved records' counts and consistency.
-- Caller starts the exported read-only snapshot; dynamic SQL is fixed, not user input.
with
ns as (select oid, nspowner as owner, nspacl from pg_namespace where nspname='owner_private'),
tables(name, oid) as (values
 ('extra_waivers', to_regclass('owner_private.extra_waivers')),
 ('own_visit_waivers', to_regclass('owner_private.own_visit_waivers')),
 ('service_waiver_audit', to_regclass('owner_private.service_waiver_audit'))),
shapes(name, signature) as (values
 ('extra_waivers','session_id:uuid:t:|player_id:uuid:t:|reason:text:t:|note:text:f:|actor_id:uuid:t:|waived_at:timestamp with time zone:t:statement_timestamp()'),
 ('own_visit_waivers','session_id:uuid:t:|player_id:uuid:t:|reason:text:t:|note:text:f:|actor_id:uuid:t:|waived_at:timestamp with time zone:t:statement_timestamp()'),
 ('service_waiver_audit','event_id:bigint:t:|detail:jsonb:t:')),
helpers(sig, oid, body_sha, definer) as (values
 ('log', to_regprocedure('owner_private.log_service_waiver(uuid,text,uuid,uuid,boolean,numeric,text,text,uuid,timestamptz)'),
  '7c08f37286d40bc18e60e2f77d9f9cce00e97d383e4893d4dab6d8345551f0f3',false),
 ('guard', to_regprocedure('owner_private.keep_active_waiver_paid()'),
  '081db9948b8b10df36d464b9069d6531ba5e01f59a2dd3df0c5231bed46bd1a1',true)),
triggers(name, rel) as (values
 ('extra_keep_active_waiver',to_regclass('public.extra_bookings')),
 ('own_visit_keep_active_waiver',to_regclass('public.own_visits'))),
state as (
 select (exists (select from tables where oid is not null) or exists (select from helpers where oid is not null)
  or exists (select from pg_trigger where tgname in (select name from triggers) and not tgisinternal)
  or exists (select from pg_policy where polrelid=to_regclass('public.audit_log') and polname='audit_service_waiver_club')
  or exists (select from pg_attribute where attrelid in (select rel from triggers)
    and attname in ('waived_reason','waived_comment','waived_by','waived_at') and not attisdropped)
  or exists (select from pg_proc where pronamespace='public'::regnamespace
    and proname in ('service_waive_state','extra_waive','own_visit_waive','service_waive_args_ok'))) as any_marker,
 (exists (select from ns n where not exists (
    select from aclexplode(coalesce(n.nspacl,acldefault('n',n.owner))) a
     where a.grantee <> n.owner or a.grantor <> n.owner
  ) and not exists (select from (values ('anon'),('authenticated'),('service_role')) r(rol)
    where has_schema_privilege(r.rol,n.oid,'USAGE,CREATE')
      or exists(select from tables t where has_table_privilege(r.rol,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
      or exists(select from helpers h where has_function_privilege(r.rol,h.oid,'EXECUTE'))
  )) and
  (select count(*) from tables t join shapes z using (name) join pg_class c on c.oid=t.oid join ns n on n.oid=c.relnamespace
   where c.relowner=n.owner and c.relkind='r' and c.relpersistence='p' and c.relrowsecurity and not c.relforcerowsecurity
    and not exists (select from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where a.grantee <> c.relowner or a.grantor <> c.relowner)
    and z.signature=(select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||
        case when a.attnotnull then 't' else 'f' end||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),
        '|' order by a.attnum)
      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped)
    and not exists (select from pg_attribute a where a.attrelid=c.oid and a.attacl is not null)
    and not exists (select from pg_inherits i where i.inhrelid=c.oid or i.inhparent=c.oid)
    and not exists (select from pg_policy p where p.polrelid=c.oid)
    and not exists (select from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal))=3 and
  (select count(*) from helpers h join pg_proc p on p.oid=h.oid join ns n on n.oid=p.pronamespace
   where p.proowner=n.owner and p.prosecdef=h.definer and p.provolatile='v' and p.proparallel='u'
    and not p.proisstrict and p.proconfig=array['search_path=""']
    and encode(sha256(convert_to(replace(p.prosrc,chr(13),''),'UTF8')),'hex')=h.body_sha
    and not exists (select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where a.grantee <> p.proowner or a.grantor <> p.proowner))=2 and
  (select count(*) from triggers t join pg_trigger g on g.tgrelid=t.rel and g.tgname=t.name
    where not g.tgisinternal and g.tgenabled='O' and g.tgfoid=(select oid from helpers where sig='guard'))=2 and
  (select count(*) from pg_attribute where attrelid in (select rel from triggers)
    and attname in ('waived_reason','waived_comment','waived_by','waived_at') and not attisdropped)=8 and
  (select count(*) from pg_constraint k join triggers t on t.rel=k.conrelid
    where k.conname in ('extra_bookings_waived_check','own_visits_waived_check') and k.contype='c' and k.convalidated
    and regexp_replace(pg_get_expr(k.conbin,k.conrelid),'[()[:space:]]','','g')
      = 'waived_reasonISNULLANDwaived_commentISNULLANDwaived_byISNULLANDwaived_atISNULL')=2 and
  exists (select from pg_policy where polrelid=to_regclass('public.audit_log') and polname='audit_service_waiver_club' and not polpermissive) and
  exists (select from pg_proc p where p.oid=to_regprocedure('public.service_waive_state(text,uuid[],boolean,boolean)')
    and p.prosecdef and p.proconfig=array['search_path=""'] and has_function_privilege('authenticated',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('service_role',p.oid,'execute'))) as ready
)
select case
 when not any_marker then 'ABSENT'
 when not ready then 'INVALID'
 else coalesce(((xpath('/table/row/summary/text()',query_to_xml($facts$
  select case
    when exists (select from owner_private.extra_waivers w
      left join public.extra_bookings b using (session_id,player_id)
      where b.paid is distinct from true or b.paid_amount is distinct from 0::numeric or b.method is not null)
      or exists (select from owner_private.own_visit_waivers w
      left join public.own_visits b using (session_id,player_id)
      where b.paid is distinct from true or b.paid_amount is distinct from 0::numeric or b.method is not null)
      or exists (select from owner_private.service_waiver_audit w left join public.audit_log a on a.id=w.event_id
        where a.action is null or a.action not in ('service_waive','service_waive_undo')
          or jsonb_typeof(w.detail) is distinct from 'object'
          or not (w.detail ?& array['reason','comment','by','at'])
          or (w.detail-array['reason','comment','by','at']) <> '{}'::jsonb)
      or exists (select from public.audit_log a left join owner_private.service_waiver_audit w on w.event_id=a.id
        where a.action in ('service_waive','service_waive_undo') and
         (w.event_id is null or coalesce(a.before ?| array['reason','comment','by','at'],false)
          or coalesce(a.after ?| array['reason','comment','by','at'],false)))
    then 'INVALID'
    else 'PRESENT|' || (select count(*) from owner_private.extra_waivers) || '|' ||
      (select count(*) from owner_private.own_visit_waivers) || '|' || (select count(*) from owner_private.service_waiver_audit)
  end as summary
 $facts$,false,false,'')))[1])::text,'INVALID')
end from state;
