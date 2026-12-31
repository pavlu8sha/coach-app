-- Stable identities, no OIDs or application rows in the snapshot.
set search_path = pg_catalog;
select jsonb_build_object(
  'id', p.oid::regprocedure::text, 'kind', 'function',
  'definition', pg_get_functiondef(p.oid), 'body', p.prosrc,
  'definer', p.prosecdef, 'volatile', p.provolatile = 'v',
  'trigger', p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype),
  'path', (select substr(setting,13) from unnest(proconfig) setting where setting like 'search_path=%'),
  'owner', pg_get_userbyid(p.proowner),
  'grantable', exists(select from aclexplode(p.proacl) where grantee <> p.proowner and is_grantable),
  'anon', has_function_privilege('anon', p.oid, 'execute'),
  'roles', coalesce((select jsonb_agg(case when grantee = 0 then 'PUBLIC' else pg_get_userbyid(grantee) end order by grantee::regrole::text)
    from aclexplode(coalesce(p.proacl, acldefault('f',p.proowner)))
    where grantee <> p.proowner and privilege_type = 'EXECUTE'), '[]'::jsonb)
)
from pg_proc p
where pronamespace = 'public'::regnamespace and prokind = 'f'
  and not exists (select from pg_depend where classid='pg_proc'::regclass and objid=p.oid and deptype='e');

select jsonb_build_object(
  'id', c.oid::regclass::text, 'kind', 'table', 'rls', relrowsecurity, 'forced', relforcerowsecurity,
  'acl', relacl, 'owner', pg_get_userbyid(relowner),
  'columns', (select jsonb_agg(jsonb_build_array(attname,format_type(atttypid,atttypmod),attnotnull) order by attnum)
    from pg_attribute where attrelid=c.oid and attnum>0 and not attisdropped),
  'constraints', (select jsonb_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint where conrelid=c.oid),
  'indexes', (select jsonb_agg(indexdef order by indexname) from pg_indexes where schemaname='public' and tablename=c.relname),
  'triggers', (select jsonb_object_agg(tgname, jsonb_build_array(tgenabled,pg_get_triggerdef(oid)))
    from pg_trigger where tgrelid=c.oid and not tgisinternal),
  'policies', (select jsonb_agg(to_jsonb(pol) order by policyname) from pg_policies pol where schemaname='public' and tablename=c.relname)
)
from pg_class c where relnamespace='public'::regnamespace and relkind in ('r','p');
