-- 0240 owner-rights registry only. No finance tables or other owner_private objects are selected.
-- Metadata is exact; source/restore rows are represented only by count and SHA-256.
set search_path=pg_catalog;
set timezone='UTC';
set datestyle='ISO,YMD';
select to_regclass('public.audit_log') is not null and
 (select count(*) from pg_attribute a where a.attrelid=to_regclass('public.audit_log') and a.attname in ('entity','action') and not a.attisdropped)=2 as has_audit \gset owner_
\if :owner_has_audit
select exists(select from public.audit_log where entity='owner_grant' or action in ('owner_grant.insert','owner_grant.revoke')) as audit_marker \gset owner_
\else
\set owner_audit_marker false
\endif
with expected(j) as (values ($contract$
{
  "columns": "id:uuid:1::gen_random_uuid()|user_id:uuid:1::|role:text:1::|club_id:uuid:0::|note:text:0::|granted_at:timestamp with time zone:1::now()|granted_by:text:1::SESSION_USER|revoked_at:timestamp with time zone:0::|revoked_by:text:0::",
  "indexes": "CREATE INDEX grants_club_idx ON owner_private.grants USING btree (club_id) WHERE (revoked_at IS NULL)\nCREATE UNIQUE INDEX grants_owner_active_uq ON owner_private.grants USING btree (user_id, club_id) WHERE ((role = 'owner'::text) AND (revoked_at IS NULL))\nCREATE UNIQUE INDEX grants_pkey ON owner_private.grants USING btree (id)\nCREATE UNIQUE INDEX grants_super_active_uq ON owner_private.grants USING btree (user_id) WHERE ((role = 'super_admin'::text) AND (revoked_at IS NULL))",
  "triggers": "CREATE TRIGGER grants_audit AFTER INSERT OR UPDATE ON owner_private.grants FOR EACH ROW EXECUTE FUNCTION owner_private.grants_audit()\nCREATE TRIGGER grants_guard BEFORE DELETE OR UPDATE ON owner_private.grants FOR EACH ROW EXECUTE FUNCTION owner_private.grants_guard()\nCREATE TRIGGER grants_truncate_guard BEFORE TRUNCATE ON owner_private.grants FOR EACH STATEMENT EXECUTE FUNCTION owner_private.grants_truncate_guard()",
  "functions": [
    {
      "vol": "v",
      "args": "",
      "hash": "5c9e48f7eb09fdc1baca4b246b443183c54dbc7bf8f7446ab1a06423848e6196",
      "kind": "f",
      "lang": "plpgsql",
      "name": "grants_audit",
      "config": [
        "search_path=\"\""
      ],
      "schema": "owner_private",
      "strict": false,
      "definer": true,
      "returns": "trigger",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "",
      "hash": "a2210c3ae01d8226eae37a7922d1a2acec2dd210af6a19ef5b0cce439aaded0b",
      "kind": "f",
      "lang": "plpgsql",
      "name": "grants_guard",
      "config": [
        "search_path=\"\""
      ],
      "schema": "owner_private",
      "strict": false,
      "definer": true,
      "returns": "trigger",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "",
      "hash": "19fd2b58cbce5dbad7beb29278141b39495947eff4cc7493b3adaf18baa7eb48",
      "kind": "f",
      "lang": "plpgsql",
      "name": "grants_truncate_guard",
      "config": [
        "search_path=\"\""
      ],
      "schema": "owner_private",
      "strict": false,
      "definer": true,
      "returns": "trigger",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "p_club uuid",
      "hash": "95ae253315285fc1d7b53b066f6dfb00050d06e759085a4ea43781b5e2af6f94",
      "kind": "f",
      "lang": "sql",
      "name": "is_owner",
      "config": [
        "search_path=\"\""
      ],
      "schema": "owner_private",
      "strict": false,
      "definer": true,
      "returns": "boolean",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "p_club uuid",
      "hash": "17ca65e10234a6dc9b95208c1f3fe2bbd768e9748b380ac323b140466c1acb97",
      "kind": "f",
      "lang": "plpgsql",
      "name": "require_owner",
      "config": [
        "search_path=\"\""
      ],
      "schema": "owner_private",
      "strict": false,
      "definer": true,
      "returns": "void",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "",
      "hash": "92fae3e8bead35b41b362d1a228ea7b5328fa1ebcc8210f28e68d8a747076a57",
      "kind": "f",
      "lang": "plpgsql",
      "name": "owner_me",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "jsonb",
      "parallel": "u",
      "leakproof": false
    }
  ],
  "constraints": "grants_club_id_fkey:f:FOREIGN KEY (club_id) REFERENCES public.clubs(id) ON DELETE RESTRICT:1:0:0\ngrants_pkey:p:PRIMARY KEY (id):1:0:0\ngrants_revoked_check:c:CHECK (revoked_at IS NULL AND revoked_by IS NULL OR revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND revoked_at >= granted_at):1:0:0\ngrants_role_check:c:CHECK (role = ANY (ARRAY['owner'::text, 'super_admin'::text])):1:0:0\ngrants_scope_check:c:CHECK (role = 'owner'::text AND club_id IS NOT NULL OR role = 'super_admin'::text AND club_id IS NULL):1:0:0\ngrants_user_id_fkey:f:FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT:1:0:0"
}
$contract$::jsonb)),
ns as (select oid,nspowner,nspacl from pg_namespace where nspname='owner_private'),
tbl as (select c.* from pg_class c join ns n on n.oid=c.relnamespace where c.relname='grants'),
fns as (select p.*,n.nspname,l.lanname from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
 where (n.nspname='owner_private' and p.proname in ('grants_audit','grants_guard','grants_truncate_guard','is_owner','require_owner'))
 or (n.nspname='public' and p.proname='owner_me')),
actual(j) as (select jsonb_build_object(
 'columns',(select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::int||':'||a.attidentity::text||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),'|' order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=to_regclass('owner_private.grants') and a.attnum>0 and not a.attisdropped),
 'constraints',(select string_agg(conname||':'||contype::text||':'||pg_get_constraintdef(oid,true)||':'||convalidated::int||':'||condeferrable::int||':'||condeferred::int,E'\n' order by conname collate "C") from pg_constraint where conrelid=to_regclass('owner_private.grants') and contype<>'n'),
 'indexes',(select string_agg(pg_get_indexdef(indexrelid), E'\n' order by (select relname from pg_class where oid=indexrelid) collate "C") from pg_index where indrelid=to_regclass('owner_private.grants')),
 'triggers',(select string_agg(pg_get_triggerdef(t.oid,true),E'\n' order by t.tgname collate "C") from pg_trigger t where not t.tgisinternal and t.tgrelid=to_regclass('owner_private.grants')),
 'functions',(select jsonb_agg(jsonb_build_object('schema',p.nspname,'name',p.proname,'args',pg_get_function_identity_arguments(p.oid),'returns',pg_get_function_result(p.oid),'lang',p.lanname,'hash',encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex'),'vol',p.provolatile,'parallel',p.proparallel,'strict',p.proisstrict,'leakproof',p.proleakproof,'definer',p.prosecdef,'config',p.proconfig,'kind',p.prokind) order by p.nspname collate "C",p.proname collate "C") from fns p)
 )),
markers as (select exists(select from tbl) or exists(select from fns)
 or exists(select from pg_trigger t where t.tgname in ('grants_audit','grants_guard','grants_truncate_guard') and not t.tgisinternal) as present),
ready as (select (select j from expected)=(select j from actual)
 and exists(select from ns n where n.nspowner not in(select oid from pg_roles where rolname in ('anon','authenticated','service_role'))
   and not exists(select from aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a where a.grantee<>n.nspowner or a.grantor<>n.nspowner)
   and not exists(select from (values('anon'),('authenticated'),('service_role')) r(name) where has_schema_privilege(r.name,n.oid,'USAGE,CREATE')))
 and exists(select from tbl c join ns n on n.oid=c.relnamespace where c.relkind='r' and c.relpersistence='p' and c.relowner=n.nspowner and c.relrowsecurity and not c.relforcerowsecurity
   and not exists(select from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where a.grantee<>c.relowner or a.grantor<>c.relowner)
   and not exists(select from (values('anon'),('authenticated'),('service_role')) r(name) where
     has_table_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_any_column_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
   and not exists(select from pg_attribute a where a.attrelid=c.oid and a.attacl is not null)
   and not exists(select from pg_policy p where p.polrelid=c.oid)
   and not exists(select from pg_inherits i where i.inhrelid=c.oid or i.inhparent=c.oid)
   and not exists(select from pg_index i where i.indrelid=c.oid and (not i.indisvalid or not i.indisready))
   and not exists(select from pg_trigger t where t.tgrelid=c.oid and t.tgenabled<>'O')
   and not exists(select from pg_trigger t join pg_constraint k on k.oid=t.tgconstraint where k.conrelid=c.oid and t.tgenabled<>'O'))
 and not exists(select from fns p join ns n on true where p.proowner<>n.nspowner)
 and not exists(select from fns p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where
   a.grantor<>p.proowner or (a.grantee<>p.proowner and not (p.nspname='public' and p.proname='owner_me'
     and a.grantee=(select oid from pg_roles where rolname='authenticated') and a.privilege_type='EXECUTE' and not a.is_grantable)))
 and not exists(select from fns p where has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute')
  or (p.nspname='owner_private' and has_function_privilege('authenticated',p.oid,'execute'))
  or (p.nspname='public' and not has_function_privilege('authenticated',p.oid,'execute')))
 and to_regclass('public.audit_log') is not null
 and to_regprocedure('public.current_user_id()') is not null as ok
)
select case when not markers.present and not :'owner_audit_marker'::boolean then 'ABSENT'
  when not coalesce(ready.ok,false) then 'INVALID' else 'READY' end as state,
  ((markers.present or :'owner_audit_marker'::boolean) and coalesce(ready.ok,false)) as can_hash
from markers,ready \gset owner_
\if :owner_can_hash
with registry as (select encode(sha256(convert_to(to_jsonb(g)::text,'UTF8')),'hex') h from owner_private.grants g),
audit as (select encode(sha256(convert_to(to_jsonb(a)::text,'UTF8')),'hex') h from public.audit_log a
 where a.entity='owner_grant' or a.action in ('owner_grant.insert','owner_grant.revoke'))
select 'PRESENT|' ||
 (select count(*)::text || '|' || encode(sha256(convert_to(coalesce(string_agg(h,'' order by h collate "C"),''),'UTF8')),'hex') from registry) || '|' ||
 (select count(*)::text || '|' || encode(sha256(convert_to(coalesce(string_agg(h,'' order by h collate "C"),''),'UTF8')),'hex') from audit);
\else
\echo :owner_state
\endif
