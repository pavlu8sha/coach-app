-- synthetic DB only: catalog metadata and booleans; no actual row content
set search_path=pg_catalog;
set datestyle='ISO, YMD';
select current_setting('server_version_num');
select 'predicate 0' as label, coalesce((exists (select 1 from pg_class c where c.oid = to_regclass('public.equipment_products')
      and c.relkind = 'r' and c.relpersistence = 'p' and c.relrowsecurity and not c.relforcerowsecurity
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee = 0)
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0
        and not a.attisdropped and coalesce(cardinality(a.attacl), 0) > 0))),false) as pass
union all
select 'predicate 1' as label, coalesce(((select count(*) from pg_constraint c where c.conrelid = to_regclass('public.equipment_products') and c.convalidated
      and ((c.contype = 'p' and pg_get_constraintdef(c.oid) = 'PRIMARY KEY (id)')
        or (c.contype = 'u' and c.conname = 'equipment_products_club_key_unique' and pg_get_constraintdef(c.oid) = 'UNIQUE (club_id, catalog_key)')
        or (c.contype = 'u' and c.conname = 'equipment_products_club_id_unique' and pg_get_constraintdef(c.oid) = 'UNIQUE (club_id, id)')
        or (c.contype = 'f' and c.confrelid = to_regclass('public.clubs') and c.confdeltype = 'c'
          and c.conkey = array[(select a.attnum from pg_attribute a where a.attrelid=c.conrelid and a.attname='club_id' and not a.attisdropped)]::smallint[]
          and c.confkey = array[(select a.attnum from pg_attribute a where a.attrelid=c.confrelid and a.attname='id' and not a.attisdropped)]::smallint[]))) = 4),false) as pass
union all
select 'predicate 2' as label, coalesce((exists (select 1 from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      where d.adrelid = to_regclass('public.equipment_products') and a.attname = 'id' and not a.attisdropped
      and pg_get_expr(d.adbin, d.adrelid) in ('gen_random_uuid()', 'pg_catalog.gen_random_uuid()'))),false) as pass
union all
select 'predicate 3' as label, coalesce((exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.equipment_product_identity_sync()')
      and p.proowner = (select c.relowner from pg_class c where c.oid = to_regclass('public.equipment_products'))
      and p.prosecdef and p.prorettype = 'trigger'::regtype and p.proconfig = array['search_path=""']
      and md5(p.prosrc) = 'e0b28f52d476a5842806ec6e0b224dda'
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))),false) as pass
union all
select 'predicate 4' as label, coalesce((exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.equipment_catalog')
      and t.tgname = 'equipment_product_identity_sync' and t.tgfoid = to_regprocedure('public.equipment_product_identity_sync()')
      and not t.tgisinternal and t.tgenabled = 'O' and t.tgtype = 21
      and t.tgqual is null and t.tgnargs = 0 and t.tgconstraint = 0
      and t.tgattr::text = (select string_agg(a.attnum::text, ' ' order by case a.attname when 'club_id' then 0 else 1 end)
        from pg_attribute a where a.attrelid = t.tgrelid and a.attname in ('club_id', 'kit') and not a.attisdropped))),false) as pass
union all
select 'predicate 5' as label, coalesce((case when
       (select count(*) from pg_attribute a where a.attrelid = to_regclass('public.equipment_products') and a.attnotnull and not a.attisdropped
        and ((a.attname in ('id','club_id') and a.atttypid = 'uuid'::regtype) or (a.attname = 'catalog_key' and a.atttypid = 'text'::regtype))) = 3
       and (select count(*) from pg_attribute a where a.attrelid = to_regclass('public.equipment_catalog') and not a.attisdropped
        and a.attnotnull
        and ((a.attname in ('id','club_id') and a.atttypid = 'uuid'::regtype)
          or (a.attname = 'kit' and a.atttypid = 'text'::regtype)
          or (a.attname = 'valid_from' and a.atttypid = 'date'::regtype)
          or (a.attname = 'price' and a.atttypid = 'numeric'::regtype))) = 5
      then coalesce((xpath('/row/v/text()', query_to_xml(
        'select not exists (select 1 from public.equipment_catalog c where not exists (select 1 from public.equipment_products p where p.club_id = c.club_id and p.catalog_key = c.kit)) as v',
        false, true, '')))[1]::text = 'true', false)
      else false end),false) as pass
union all
select 'predicate 6' as label, coalesce((exists (select 1 from pg_class c where c.oid=to_regclass('public.equipment_products')
      and not exists (select 1 from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        where a.grantee<>c.relowner or a.grantor<>c.relowner))),false) as pass
union all
select 'predicate 7' as label, coalesce(((select array_agg(a.attname::text order by a.attnum) from pg_attribute a
      where a.attrelid=to_regclass('public.equipment_products') and a.attnum>0 and not a.attisdropped)
      = array['id','club_id','catalog_key']),false) as pass
union all
select 'predicate 8' as label, coalesce(((select count(*) from pg_attrdef d where d.adrelid=to_regclass('public.equipment_products'))=1),false) as pass
union all
select 'predicate 9' as label, coalesce(((select count(*) from pg_constraint c where c.conrelid=to_regclass('public.equipment_products'))=4),false) as pass
union all
select 'predicate 10' as label, coalesce((not exists (select 1 from pg_inherits i where i.inhrelid=to_regclass('public.equipment_products') or i.inhparent=to_regclass('public.equipment_products'))),false) as pass
union all
select 'predicate 11' as label, coalesce((exists (select 1 from pg_constraint c where c.conrelid=to_regclass('public.equipment_products')
      and c.conname='equipment_products_club_id_fkey' and c.contype='f'
      and not c.condeferrable and not c.condeferred and c.confupdtype='a' and c.confmatchtype='s'
      and (select count(*) from pg_trigger t where t.tgconstraint=c.oid and t.tgisinternal and t.tgenabled='O')=4
      and (select count(*) from pg_trigger t where t.tgconstraint=c.oid)=4)),false) as pass
union all
select 'predicate 12' as label, coalesce(((select count(*) from pg_index i where i.indrelid=to_regclass('public.equipment_products'))=3),false) as pass
union all
select 'predicate 13' as label, coalesce((not exists (select 1 from pg_index i where i.indrelid=to_regclass('public.equipment_products')
      and not (i.indisvalid and i.indisready and i.indislive and i.indisunique))),false) as pass
union all
select 'predicate 14' as label, coalesce((not exists (select 1 from pg_trigger t where t.tgrelid=to_regclass('public.equipment_products') and not t.tgisinternal)),false) as pass
union all
select 'predicate 15' as label, coalesce(((select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='equipment_product_identity_sync')=1),false) as pass
union all
select 'predicate 16' as label, coalesce((exists (select 1 from pg_proc p where p.oid=to_regprocedure('public.equipment_product_identity_sync()')
      and p.prokind='f' and p.provolatile='v' and not p.proisstrict and not p.proretset
      and p.prolang=(select oid from pg_language where lanname='plpgsql')
      and not exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee<>p.proowner or a.grantor<>p.proowner))),false) as pass
union all
select 'predicate 17' as label, coalesce(((select count(*) from pg_trigger t where t.tgrelid=to_regclass('public.equipment_catalog')
      and t.tgname='equipment_product_identity_sync')=1),false) as pass;
select c.conname,c.contype,c.conkey,c.convalidated,c.condeferrable,c.condeferred,c.connoinherit,pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid='public.equipment_products'::regclass order by c.contype,c.conname;
select t.tgname,t.tgisinternal,t.tgenabled,t.tgrelid::regclass,t.tgtype,t.tgfoid::regproc from pg_trigger t join pg_constraint c on c.oid=t.tgconstraint where c.conrelid='public.equipment_products'::regclass order by t.tgname;
