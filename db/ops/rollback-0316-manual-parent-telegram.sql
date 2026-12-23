-- Убирает доступ и хранилище #699. Записанные ручные адреса будут удалены;
-- журнал фактов подтверждения/отзыва не содержит адресов и сохраняется.
begin;
do $guard$
begin
  if not (pg_catalog.to_regclass('public.player_manual_telegram') is not null
      or pg_catalog.to_regclass('public.player_manual_telegram_source') is not null
      or exists(select from pg_catalog.pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'player_manual_telegram_%')
      or exists(select from pg_catalog.pg_trigger t where t.tgname like 'player_manual_telegram_%' and not t.tgisinternal)) then return; end if;
  if not (not exists (select from unnest(array['public.player_manual_telegram','public.player_manual_telegram_source']) e(rel)
      where not exists (select from pg_catalog.pg_class c where c.oid=pg_catalog.to_regclass(e.rel) and c.relrowsecurity)
      or exists(select from unnest(array['anon','authenticated','service_role']) r(role_name)
        cross join unnest(array['select','insert','update','delete','truncate','references','trigger']) a(priv)
        where pg_catalog.has_table_privilege(r.role_name,pg_catalog.to_regclass(e.rel),a.priv))
      or exists(select from pg_catalog.pg_policy x where x.polrelid=pg_catalog.to_regclass(e.rel)))
    and exists(select from pg_catalog.pg_constraint c where c.conrelid=pg_catalog.to_regclass('public.player_manual_telegram')
      and c.contype='f' and c.confrelid=pg_catalog.to_regclass('public.player_guardians') and c.confdeltype='n')
    and exists(select from pg_catalog.pg_attribute a where a.attrelid=pg_catalog.to_regclass('public.player_manual_telegram')
      and a.attname='confirmed_consent_doc_id' and a.atttypid='uuid'::regtype and not a.attisdropped)
    and not exists (
      select from (values
        ('public.player_manual_telegram_guardian_removed()', 'ea50847857a7a3783a7f0d5caf637102d2522f46176bd0b944b2eb2a3a4a3b7b', false, 'trigger', false),
        ('public.player_manual_telegram_guardian_added()', '713f89c3958e425fc52d0a1265866044a838a904e895c04618eace53f90bafef', true, 'trigger', false),
        ('public.player_manual_telegram_advance(uuid,uuid,boolean,text)', '37decfc4f5e506959bebf1bfa085fd944a779e8134813573a642c435e8279f42', true, 'void', false),
        ('public.player_manual_telegram_source_changed()', '441b96c4b8773cb487219672a6759254e7333b6e934e4cf4faf7dbc050d96236', true, 'trigger', false),
        ('public.player_manual_telegram_policy_changed()', '91ef6cd9d85f370ebefc761b31ce0bc80d26bd7b101eb70a970a2d559530a1e6', true, 'trigger', false),
        ('public.player_manual_telegram_contact(uuid,uuid,text,text,boolean,text)', '09923c2acaf2346d22b5d28bc4877086436ec323c027388fffb4486de6659eb1', true, 'jsonb', true)
      ) e(sig,digest,definer,rettype,api) where not exists (
        select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure(e.sig)
          and p.prosecdef=e.definer and p.prokind='f' and p.provolatile='v' and not p.proretset and not p.proisstrict
          and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
          and p.prorettype=pg_catalog.to_regtype('pg_catalog.'||e.rettype) and p.proconfig=array['search_path=""']
          and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')=e.digest
          and (select count(*) from pg_catalog.pg_proc q where q.pronamespace=p.pronamespace and q.proname=p.proname)=1
          and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')=e.api
          and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
          and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
          and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
            where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
              (not e.api or a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))))
      )
    and not exists (
      select from(values
        ('public.player_manual_telegram','player_manual_telegram_guardian_removed','public.player_manual_telegram_guardian_removed()',19,false,false),
        ('public.player_guardians','player_manual_telegram_guardian_added','public.player_manual_telegram_guardian_added()',5,false,false),
        ('public.users','player_manual_telegram_username_changed','public.player_manual_telegram_source_changed()',17,true,true),
        ('public.child_links','player_manual_telegram_child_identity_changed','public.player_manual_telegram_source_changed()',29,true,false),
        ('public.player_guardians','player_manual_telegram_legacy_revoked','public.player_manual_telegram_source_changed()',17,true,false),
        ('public.player_guardians','player_manual_telegram_link_changed','public.player_manual_telegram_source_changed()',13,true,false),
        ('public.parental_consents','player_manual_telegram_consent_revoked','public.player_manual_telegram_source_changed()',21,true,true),
        ('public.parental_consents','player_manual_telegram_consent_deleted','public.player_manual_telegram_source_changed()',9,true,true),
        ('public.players','player_manual_telegram_player_changed','public.player_manual_telegram_source_changed()',17,true,true),
        ('public.club_settings','player_manual_telegram_mode_changed','public.player_manual_telegram_policy_changed()',29,true,false),
        ('public.consent_test_parents','player_manual_telegram_test_parent_changed','public.player_manual_telegram_policy_changed()',29,true,false),
        ('public.consent_versions','player_manual_telegram_legacy_version_changed','public.player_manual_telegram_policy_changed()',29,true,false),
        ('public.consent_doc_versions','player_manual_telegram_doc_changed','public.player_manual_telegram_policy_changed()',29,true,false)
      ) e(rel,name,fn,typ,deferred,qualified) where not exists (
        select from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass(e.rel) and t.tgname=e.name
          and t.tgfoid=pg_catalog.to_regprocedure(e.fn) and t.tgtype=e.typ and t.tgenabled='O'
          and not t.tgisinternal and t.tgdeferrable=e.deferred and t.tginitdeferred=e.deferred
          and (t.tgqual is not null)=e.qualified
          and (e.name<>'player_manual_telegram_username_changed'
            or pg_catalog.regexp_replace(pg_catalog.lower(pg_catalog.pg_get_triggerdef(t.oid)), '[()[:space:]]', '', 'g')
              like '%whenlowerold.telegram_usernameisdistinctfromlowernew.telegram_usernameorold.club_idisdistinctfromnew.club_idexecutefunction%'))
    )) then raise exception '0316 rollback refuses unknown objects' using errcode='55000'; end if;
  if exists(select from public.player_manual_telegram) then
    raise exception '0316 rollback would erase stored confirmations; use a separate authorized recovery' using errcode='55000';
  end if;
end $guard$;
drop trigger if exists player_manual_telegram_username_changed on public.users;
drop trigger if exists player_manual_telegram_child_identity_changed on public.child_links;
drop trigger if exists player_manual_telegram_legacy_revoked on public.player_guardians;
drop trigger if exists player_manual_telegram_link_changed on public.player_guardians;
drop trigger if exists player_manual_telegram_consent_revoked on public.parental_consents;
drop trigger if exists player_manual_telegram_player_changed on public.players;
drop trigger if exists player_manual_telegram_consent_deleted on public.parental_consents;
drop trigger if exists player_manual_telegram_mode_changed on public.club_settings;
drop trigger if exists player_manual_telegram_test_parent_changed on public.consent_test_parents;
drop trigger if exists player_manual_telegram_legacy_version_changed on public.consent_versions;
drop trigger if exists player_manual_telegram_doc_changed on public.consent_doc_versions;
drop function if exists public.player_manual_telegram_policy_changed();
drop function if exists public.player_manual_telegram_source_changed();
drop function if exists public.player_manual_telegram_advance(uuid,uuid,boolean,text);
drop function if exists public.player_manual_telegram_contact(uuid,uuid,text,text,boolean,text);
drop trigger if exists player_manual_telegram_guardian_added on public.player_guardians;
drop function if exists public.player_manual_telegram_guardian_added();
drop table if exists public.player_manual_telegram;
drop table if exists public.player_manual_telegram_source;
drop function if exists public.player_manual_telegram_guardian_removed();
commit;
