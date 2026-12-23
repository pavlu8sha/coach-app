begin;
create extension if not exists pgtap;
select plan(148);
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function acting(uid uuid) returns void language plpgsql as $$
begin
 set constraints public.player_manual_telegram_username_changed,
      public.player_manual_telegram_child_identity_changed,
      public.player_manual_telegram_legacy_revoked,
      public.player_manual_telegram_link_changed,
      public.player_manual_telegram_consent_revoked,
      public.player_manual_telegram_consent_deleted,
      public.player_manual_telegram_player_changed,
      public.player_manual_telegram_mode_changed,
      public.player_manual_telegram_test_parent_changed,
      public.player_manual_telegram_legacy_version_changed,
      public.player_manual_telegram_doc_changed immediate;
 perform set_config('role', 'authenticated', true);
 perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
-- Assertions use one transaction; these triggers are deferred in normal app transactions.
set constraints public.player_manual_telegram_username_changed,
      public.player_manual_telegram_child_identity_changed,
      public.player_manual_telegram_legacy_revoked,
      public.player_manual_telegram_link_changed,
      public.player_manual_telegram_consent_revoked,
      public.player_manual_telegram_consent_deleted,
      public.player_manual_telegram_player_changed,
      public.player_manual_telegram_mode_changed,
      public.player_manual_telegram_test_parent_changed,
      public.player_manual_telegram_legacy_version_changed,
      public.player_manual_telegram_doc_changed immediate;
create function tx_confirm(p uuid, handle text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  v:=public.player_manual_telegram_contact(p, tx(1), 'confirm', handle, true,
    public.player_manual_telegram_contact(p, tx(1), 'status')->>'source_version');
  set constraints public.player_manual_telegram_username_changed,
      public.player_manual_telegram_child_identity_changed,
      public.player_manual_telegram_legacy_revoked,
      public.player_manual_telegram_link_changed,
      public.player_manual_telegram_consent_revoked,
      public.player_manual_telegram_consent_deleted,
      public.player_manual_telegram_player_changed,
      public.player_manual_telegram_mode_changed,
      public.player_manual_telegram_test_parent_changed,
      public.player_manual_telegram_legacy_version_changed,
      public.player_manual_telegram_doc_changed immediate;
  return v;
end $$;
create temp table confirmation_tickets (kind text primary key, version text);
grant select, insert on confirmation_tickets to authenticated;
insert into clubs (id,name) values (tx(1),'Synthetic A'),(tx(2),'Synthetic B');
insert into groups (id,club_id,name) values(tx(3),tx(1),'Synthetic Group'),(tx(4),tx(2),'Other Club Group');
insert into users(id,telegram_id,is_admin,club_id,telegram_username) values
 (tx(10),699001,true,tx(1),null),(tx(11),699002,true,tx(2),null),
 (tx(12),699003,false,tx(1),null),(tx(13),699004,false,tx(1),'SyntheticParent');
insert into coach_groups(user_id,group_id) values(tx(12),tx(3));
insert into players(id,club_id,group_id,full_name,status) values
 (tx(20),tx(1),tx(3),'Synthetic Player','active'),(tx(21),tx(1),null,'Synthetic No Group','active'), (tx(22),tx(1),tx(3),'Synthetic No App Account','active');
insert into consent_versions(version,coach_contacts) values('699-coach-consent',true);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','missing','no linked app user or contact');
select throws_ok($$select player_manual_telegram_contact(tx(20),tx(1),'confirm','SyntheticParent',false)$$,'22023',null,'no unchecked confirmation');
select throws_ok($$select player_manual_telegram_contact(tx(20),tx(1),'confirm','https://t.me/SyntheticParent',true)$$,'22023',null,'invalid handle');
select is(tx_confirm(tx(20),'@SyntheticParent')->>'state','ready','manual confirmation without app user');
select is(player_manual_telegram_contact(tx(20),tx(1))->>'username',null,'no address in status');
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username','SyntheticParent','open returns fresh authorized address');
insert into confirmation_tickets values ('before_club_transfer', player_manual_telegram_contact(tx(20),tx(1),'status')->>'source_version');
set local role postgres;
update players set club_id=tx(2), group_id=tx(4) where id=tx(20);
select acting(tx(11));
select is(player_manual_telegram_contact(tx(20),tx(2),'open')->>'state','missing','new club does not inherit old club manual confirmation');
set local role postgres;
update players set club_id=tx(1), group_id=tx(3) where id=tx(20);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username',null,'old club return cannot restore address');
select is(player_manual_telegram_contact(tx(20),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_club_transfer'))->>'state','stale','club ABA rejects old ticket');
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','ready','new explicit confirmation after club return');
select throws_ok($$select player_manual_telegram_contact(tx(21),tx(1),'open')$$,'42501','forbidden','no group');
select acting(tx(11));
select throws_ok($$select player_manual_telegram_contact(tx(20),tx(1),'open')$$,'42501','forbidden','cross club admin rejected');
select acting(tx(12));
select throws_ok($$select player_manual_telegram_contact(tx(20),tx(1),'open')$$,'42501','forbidden','coach not permitted');
select throws_ok($$select username from public.player_manual_telegram$$,'42501',null,'no direct table access');
select acting(tx(13));
select throws_ok($$select player_manual_telegram_contact(tx(20),tx(1),'confirm','SyntheticParent',true)$$,'42501','forbidden','parent cannot write');
set local role postgres;
update player_manual_telegram set confirmed_at=now()-interval '89 days' where player_id=tx(20);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username','SyntheticParent','valid before 90 days');
set local role postgres;
update player_manual_telegram set confirmed_at=statement_timestamp()-interval '90 days' where player_id=tx(20);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','expired','90 days fails closed');
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','ready','renewed with explicit confirmation');
set local role postgres;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(tx(20),tx(13),'699-coach-consent',now()-interval '2 days');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','revoked','when a linked guardian appears the offline confirmation is scrubbed and must be renewed');
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','ready','matching linked guardian with applicable consent permits reconfirmation');
insert into confirmation_tickets values ('before_rename', player_manual_telegram_contact(tx(20),tx(1),'status')->>'source_version');
set local role postgres;
update users set telegram_username='SyntheticRenamed' where id=tx(13);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','revoked','known account rename invalidates the recorded handle');
set local role postgres;
update users set telegram_username='SyntheticParent' where id=tx(13);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username',null,'old handle is not restored after name returns');
select is(player_manual_telegram_contact(tx(20),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_rename'))->>'state','stale','previous form cannot confirm even after name returns');
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','ready','fresh confirmation after name return works');
set local role postgres;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(tx(20),tx(12),'699-coach-consent',now()-interval '2 days');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','blocked','multiple linked guardians are ambiguous');
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username',null,'no address on ambiguity');
set local role postgres;
delete from player_guardians where player_id=tx(20) and user_id=tx(12);
set local role postgres;
update player_guardians set consent_revoked_at=now()-interval '1 day' where player_id=tx(20) and user_id=tx(13);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','blocked','existing linked revoked consent respected');
select is(player_manual_telegram_contact(tx(20),tx(1),'revoke')->>'state','revoked','manual revoke allowed even after linked denial');
set local role postgres;
select is((select username from player_manual_telegram where player_id=tx(20)),null,'revocation removes username');
select is((select count(*)::int from audit_log where entity_id=tx(20) and action like 'parent_telegram.%' and actor_id=tx(10)),5,'confirm/renew/revoke audited separately');
-- Modern consent is evaluated against its actual granted document, not the legacy link.
select set_config('request.jwt.claims', '', true);
insert into club_settings(club_id,key,scope,value) values (tx(1),'consent.mode','','all');
insert into consent_versions(version,coach_contacts) values('699-legacy-no-contacts',false);
update player_guardians set consent_version='699-legacy-no-contacts' where player_id=tx(20) and user_id=tx(13);
insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts)
 values(tx(31),'data_processing','699-modern-allow',now()-interval '10 seconds',true);
select acting(tx(13));
select accept_consent(tx(20),'data_processing',tx(31));
select acting(tx(10));
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','ready','modern granted allow works with legacy flag false');
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username','SyntheticParent','modern allow returns only manually confirmed address');
insert into confirmation_tickets values ('before_modern_deny', player_manual_telegram_contact(tx(20),tx(1),'status')->>'source_version');
select is(tx_confirm(tx(22),'SyntheticNoApp')->>'state','ready','explicit manual permission without app user still works with modern club mode');
select is(player_manual_telegram_contact(tx(22),tx(1),'open')->>'username','SyntheticNoApp','no app account needed');
set local role postgres;
update player_guardians set consent_version='699-coach-consent', consent_revoked_at=null where player_id=tx(20) and user_id=tx(13);
insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts)
 values(tx(32),'data_processing','699-modern-deny',now()-interval '5 seconds',false);
select acting(tx(13));
select accept_consent(tx(20),'data_processing',tx(32));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','blocked','modern granted deny is not overridden by legacy flag true');
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','blocked','manual re-confirmation cannot override a modern deny');
set local role postgres;
insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts)
 values(tx(33),'data_processing','699-modern-allow-again',now()-interval '1 second',true);
select acting(tx(13));
select accept_consent(tx(20),'data_processing',tx(33));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username',null,'modern granted deny then grant cannot restore old address');
select is(player_manual_telegram_contact(tx(20),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_modern_deny'))->>'state','stale','modern consent ABA rejects old form');
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','ready','fresh confirmation after modern permission return');
insert into confirmation_tickets values ('before_mode_aba', player_manual_telegram_contact(tx(20),tx(1),'status')->>'source_version');
set local role postgres;
select set_config('request.jwt.claims','',true);
update club_settings set value='off' where club_id=tx(1) and key='consent.mode' and scope='';
update club_settings set value='all' where club_id=tx(1) and key='consent.mode' and scope='';
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username',null,'mode off/all ABA cannot revive address');
select is(player_manual_telegram_contact(tx(20),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_mode_aba'))->>'state','stale','mode ABA rejects old form');
select is(tx_confirm(tx(20),'SyntheticParent')->>'state','ready','fresh confirmation after mode switch');
insert into confirmation_tickets values ('before_revocation', player_manual_telegram_contact(tx(20),tx(1),'status')->>'source_version');
select acting(tx(13));
select revoke_parent_consent(tx(20),'data_processing');
set local role postgres;
select is((select username from player_manual_telegram where player_id=tx(20)),null,'explicit withdrawal scrubs the recorded handle');

select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'state','blocked','modern revoke blocks existing manual contact');
select is(player_manual_telegram_contact(tx(20),tx(1),'open')->>'username',null,'modern revoke returns no identity');
select acting(tx(13));
select accept_consent(tx(20),'data_processing',tx(33));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_revocation'))->>'state','stale','consent renewal invalidates the old confirmation form');


-- A separate linked contact is irreversibly invalidated by unlink. No offline fallback.
set local role postgres;
insert into players(id,club_id,group_id,full_name,status) values(tx(23),tx(1),tx(3),'Synthetic Unlink','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(23),tx(13),'699-coach-consent',now());
select acting(tx(13));
select accept_consent(tx(23),'data_processing',tx(33));
select acting(tx(10));
select is(tx_confirm(tx(23),'SyntheticParent')->>'state','ready','linked contact explicitly bound before unlink');
set local role postgres;
delete from player_guardians where player_id=tx(23) and user_id=tx(13);
select is((select username from player_manual_telegram where player_id=tx(23)),null,'unlink scrubs address transactionally');
select is((select guardian_user_id from player_manual_telegram where player_id=tx(23)),null,'unlink scrubs bound guardian identity');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(23),tx(1),'open')->>'state','blocked','unlink cannot fall back to manual offline');
select is(tx_confirm(tx(23),'SyntheticOther')->>'state','blocked','cannot reclassify an invalidated linked contact as never linked');
set local role postgres;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(23),tx(13),'699-coach-consent',now());
select acting(tx(13));
select accept_consent(tx(23),'data_processing',tx(33));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(23),tx(1),'open')->>'username',null,'relink does not resurrect old contact even after fresh app consent');
select is(tx_confirm(tx(23),'SyntheticParent')->>'state','ready','linked reconfirmation with explicit fresh evidence works after relink');
set local role postgres;
update players set group_id=null,status='inactive' where id=tx(22);
select acting(tx(11));
select throws_ok($$select player_manual_telegram_contact(tx(22),tx(1),'revoke')$$,'42501','forbidden','cross-club revoke refuses');
select acting(tx(10));
select throws_ok($$select player_manual_telegram_contact(tx(22),tx(1),'open')$$,'42501','forbidden','inactive ungrouped player cannot open');
select throws_ok($$select player_manual_telegram_contact(tx(22),tx(1),'confirm','SyntheticNoApp',true)$$,'42501','forbidden','inactive ungrouped player cannot confirm');
select is(player_manual_telegram_contact(tx(22),tx(1),'status'),jsonb_build_object('club_id',tx(1),'state','withdraw_only','canRevoke',true),'former contact status reveals only permission to withdraw');
select is(player_manual_telegram_contact(tx(22),tx(1),'revoke'),jsonb_build_object('club_id',tx(1),'state','revoked'),'same-club admin can revoke inactive ungrouped contact, no address returned');
set local role postgres;
select is((select username from player_manual_telegram where player_id=tx(22)),null,'revoke-only scrubs inactive contact');
select ok(not has_table_privilege('authenticated', 'public.player_manual_telegram','insert, update, delete'),'authenticated cannot write contact table directly');
select ok(not has_function_privilege('authenticated', 'public.player_manual_telegram_guardian_removed()', 'execute'),'trigger function is not callable by the app');

-- Even a link which is removed before any re-confirmation must erase the offline address.
insert into players(id,club_id,group_id,full_name,status) values(tx(24),tx(1),tx(3),'Synthetic Short-Lived Link','active');
select acting(tx(10));
select is(tx_confirm(tx(24),'SyntheticOldOffline')->>'state','ready','originally confirmed outside KicksApp');
set local role postgres;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(24),tx(13),'699-coach-consent',now());
select is((select username from player_manual_telegram where player_id=tx(24)),null,'link insertion immediately scrubs the old offline address');
delete from player_guardians where player_id=tx(24) and user_id=tx(13);
select is((select guardian_user_id from player_manual_telegram where player_id=tx(24)),null,'removing the link scrubs its identity reference');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(24),tx(1),'open')->>'state','blocked','short-lived link cannot re-enable the old offline contact');
select is(player_manual_telegram_contact(tx(24),tx(1),'open')->>'username',null,'no old offline address after unlink');
select is(tx_confirm(tx(24),'SyntheticOldOffline')->>'state','blocked','cannot recast old offline address as verified just by unlinking');
set local role postgres;
select is((select count(*)::int from audit_log where entity_id=tx(24) and (before::text ilike '%SyntheticOldOffline%' or after::text ilike '%SyntheticOldOffline%')),0,'neither the original confirmation nor link transitions retain old address in audit');
select ok(not has_function_privilege('authenticated', 'public.player_manual_telegram_guardian_added()', 'execute'),'guardian insertion trigger cannot be called by the app');
-- First form, no stored address: source generation must still advance.
set local role postgres;
insert into players(id,club_id,group_id,full_name,status) values(tx(25),tx(1),tx(3),'Synthetic First Confirmation','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(tx(25),tx(13),'699-coach-consent',now());
select acting(tx(13));
select accept_consent(tx(25),'data_processing',tx(33));
select acting(tx(10));
insert into confirmation_tickets values ('first_form', player_manual_telegram_contact(tx(25),tx(1),'status')->>'source_version');
set local role postgres;
update users set telegram_username='SyntheticNext' where id=tx(13);
update users set telegram_username='SyntheticParent' where id=tx(13);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(25),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='first_form'))->>'state','stale','first pending form cannot outlive account name changes');
select is(tx_confirm(tx(25),'SyntheticParent')->>'state','ready','fresh first form works');
insert into confirmation_tickets values ('before_return', player_manual_telegram_contact(tx(25),tx(1),'status')->>'source_version');
set local role postgres;
update players set status='inactive' where id=tx(25);
update players set status='active' where id=tx(25);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(25),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_return'))->>'state','stale','reactivation must not accept the pre-deactivation form');
select throws_ok($$select version from public.player_manual_telegram_source$$,'42501',null,'private source generation table has no API read');
set local role postgres;

-- Confirmed links invalidate even the very first form. Pending requests do not.
set local role postgres;
insert into players(id,club_id,group_id,full_name,status) values(tx(26),tx(1),tx(3),'Synthetic Rebound Link','active');
select acting(tx(10));
insert into confirmation_tickets values ('before_first_link', player_manual_telegram_contact(tx(26),tx(1),'status')->>'source_version');
set local role postgres;
insert into link_requests(id,user_id,player_id,status,consent_version,consent_given_at)
 values(tx(61),tx(13),tx(26),'pending','699-coach-consent',now());
select acting(tx(10));
select is(player_manual_telegram_contact(tx(26),tx(1),'status')->>'source_version',
 (select version from confirmation_tickets where kind='before_first_link'),'a pending request alone does not change the contact form');
select decide_link(tx(61),true);
select acting(tx(13));
select accept_consent(tx(26),'data_processing',tx(33));
select acting(tx(10));
select isnt(player_manual_telegram_contact(tx(26),tx(1),'status')->>'source_version',
 (select version from confirmation_tickets where kind='before_first_link'),'first confirmed link changes the version without a stored address');
insert into confirmation_tickets values ('before_link_removed', player_manual_telegram_contact(tx(26),tx(1),'status')->>'source_version');
set local role postgres;
delete from player_guardians where player_id=tx(26) and user_id=tx(13);
-- Reset just this synthetic approved request before a new legitimate approval.
delete from link_requests where id=tx(61);
select acting(tx(10));
select isnt(player_manual_telegram_contact(tx(26),tx(1),'status')->>'source_version',
 (select version from confirmation_tickets where kind='before_link_removed'),'removing the confirmed link changes the version without a stored address');
set local role postgres;
insert into link_requests(id,user_id,player_id,status,consent_version,consent_given_at)
 values(tx(62),tx(13),tx(26),'pending','699-coach-consent',now());
select acting(tx(10));
select decide_link(tx(62),true);
select acting(tx(13));
select accept_consent(tx(26),'data_processing',tx(33));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(26),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_link_removed'))->>'state',
 'stale','an old form cannot save a first address after a confirmed rebind');
select is(player_manual_telegram_contact(tx(26),tx(1),'open')->>'username',null,'re-binding did not create or restore any manual address');
select is(tx_confirm(tx(26),'SyntheticParent')->>'state','ready','a new confirmation works with the rebound link and current consent');
set local role postgres;

-- Offline manual source must not allow competing stale forms or a group ABA.
insert into players(id,club_id,group_id,full_name,status) values(tx(27),tx(1),tx(3),'Synthetic Manual ABA','active');
select acting(tx(10));
insert into confirmation_tickets values ('before_manual_confirm', player_manual_telegram_contact(tx(27),tx(1),'status')->>'source_version');
select is(tx_confirm(tx(27),'SyntheticNewHandle')->>'state','ready','fresh manual confirmation');
select is(player_manual_telegram_contact(tx(27),tx(1),'confirm','SyntheticOldHandle',true,(select version from confirmation_tickets where kind='before_manual_confirm'))->>'state','stale','competing old confirmation cannot overwrite newer address');
select is(player_manual_telegram_contact(tx(27),tx(1),'open')->>'username','SyntheticNewHandle','newer manual address survives stale form');
insert into confirmation_tickets values ('before_group_aba', player_manual_telegram_contact(tx(27),tx(1),'status')->>'source_version');
set local role postgres;
set constraints public.player_manual_telegram_username_changed,
      public.player_manual_telegram_child_identity_changed,
      public.player_manual_telegram_legacy_revoked,
      public.player_manual_telegram_link_changed,
      public.player_manual_telegram_consent_revoked,
      public.player_manual_telegram_consent_deleted,
      public.player_manual_telegram_player_changed,
      public.player_manual_telegram_mode_changed,
      public.player_manual_telegram_test_parent_changed,
      public.player_manual_telegram_legacy_version_changed,
      public.player_manual_telegram_doc_changed deferred;
update players set group_id=null where id=tx(27);
update players set group_id=tx(3) where id=tx(27);
-- Deliberately bypass acting(): source events are still pending inside this transaction.
set local role authenticated;
select is(player_manual_telegram_contact(tx(27),tx(1),'confirm','SyntheticOldHandle',true,(select version from confirmation_tickets where kind='before_group_aba'))->>'state','stale','same transaction deferred group ABA is flushed before confirmation');
select is(player_manual_telegram_contact(tx(27),tx(1),'open')->>'username',null,'group return does not reopen a prior address');
select acting(tx(10));
select is(tx_confirm(tx(27),'SyntheticNewHandle')->>'state','ready','new explicit confirmation after group return');

-- Test cohort membership ABA in the actual test mode; no application setting writes.
set local role postgres;
select set_config('request.jwt.claims','',true);
update club_settings set value='test' where club_id=tx(1) and key='consent.mode' and scope='';
insert into consent_test_parents(parent_user_id) values(tx(13));
select acting(tx(10));
select is(tx_confirm(tx(26),'SyntheticParent')->>'state','ready','fresh modern contact in test cohort');
insert into confirmation_tickets values ('before_cohort_aba', player_manual_telegram_contact(tx(26),tx(1),'status')->>'source_version');
set local role postgres;
delete from consent_test_parents where parent_user_id=tx(13);
insert into consent_test_parents(parent_user_id) values(tx(13));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(26),tx(1),'open')->>'username',null,'cohort ABA cannot restore address');
select is(player_manual_telegram_contact(tx(26),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_cohort_aba'))->>'state','stale','cohort ABA rejects old form');

-- Legacy document permission is mutable by the DB operator, independent of the modern model.
set local role postgres;
select set_config('request.jwt.claims','',true);
update club_settings set value='off' where club_id=tx(1) and key='consent.mode' and scope='';
select acting(tx(10));
select is(tx_confirm(tx(26),'SyntheticParent')->>'state','ready','fresh legacy contact after explicit mode change');
insert into confirmation_tickets values ('before_legacy_flag', player_manual_telegram_contact(tx(26),tx(1),'status')->>'source_version');
set local role postgres;
update consent_versions set coach_contacts=false where version='699-coach-consent';
update consent_versions set coach_contacts=true where version='699-coach-consent';
select acting(tx(10));
select is(player_manual_telegram_contact(tx(26),tx(1),'open')->>'username',null,'legacy permission ABA cannot restore address');
select is(player_manual_telegram_contact(tx(26),tx(1),'confirm','SyntheticParent',true,(select version from confirmation_tickets where kind='before_legacy_flag'))->>'state','stale','legacy permission ABA rejects old form');
set local role postgres;


-- #919 evidence: each changed public relation has actual negative coverage.
-- Leave the original 91 privacy and ABA assertions intact.
select set_config('request.jwt.claims','{}',true);
insert into users(id,telegram_id,is_admin,club_id) values(tx(90),699090,false,tx(2));
insert into players(id,club_id,group_id,full_name,status) values(tx(91),tx(2),tx(4),'Synthetic foreign','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(tx(91),tx(90),'699-coach-consent',now());

select acting(tx(13));
select is((select count(*)::int from users where id=tx(90)),0,'[public.users] rls');
select is((select count(*)::int from players where id=tx(91)),0,'[public.players] rls');
select is((select count(*)::int from player_guardians where player_id=tx(91)),0,'[public.player_guardians] rls');
select throws_ok($$select * from public.player_manual_telegram$$,'42501',null,'[public.player_manual_telegram] rls');
select throws_ok($$select * from public.player_manual_telegram_source$$,'42501',null,'[public.player_manual_telegram_source] rls');
select throws_ok($$select * from public.consent_test_parents$$,'42501',null,'[public.consent_test_parents] rls');
select throws_ok($$update public.consent_versions set coach_contacts=false where version='699-coach-consent'$$,'42501',null,'[public.consent_versions] rls');
select throws_ok($$update public.consent_doc_versions set coach_contacts=false where id=tx(33)$$,'42501',null,'[public.consent_doc_versions] rls');
select throws_ok($$update public.parental_consents set status='pending' where parent_user_id=tx(13)$$,'42501',null,'[public.parental_consents] rls');
select acting(tx(10));
select throws_ok($$update public.club_settings set value='all' where key='consent.mode' and club_id=tx(1)$$,'42501',null,'[public.club_settings] rls');
select is(tx_confirm(tx(26),'SyntheticParent')->>'state','ready','[public.player_manual_telegram_contact(uuid,uuid,text,text,boolean,text)] direct');
select acting(tx(11));
select throws_ok($$select player_manual_telegram_contact(tx(26),tx(1),'open')$$,'42501','forbidden','[public.player_manual_telegram_contact(uuid,uuid,text,text,boolean,text)] cross-club');

set local role postgres;
select set_config('request.jwt.claims','{}',true);
select throws_ok($$insert into public.users(id,telegram_id,is_admin,club_id) values(tx(90),699091,false,tx(2))$$,'23505',null,'[public.users] constraint');
select throws_ok($$insert into public.players(id,club_id,group_id,full_name,status) values(tx(91),tx(2),tx(4),'Synthetic duplicate','active')$$,'23505',null,'[public.players] constraint');
select throws_ok($$insert into public.player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(91),tx(90),'699-coach-consent',now())$$,'23505',null,'[public.player_guardians] constraint');
select throws_ok($$insert into public.player_manual_telegram(player_id,club_id,username,linked_at_confirmation,confirmed_at) values(tx(99),tx(1),'SyntheticValid',false,now())$$,'23503',null,'[public.player_manual_telegram] constraint');
select throws_ok($$insert into public.player_manual_telegram_source(player_id) values(tx(99))$$,'23503',null,'[public.player_manual_telegram_source] constraint');
select throws_ok($$insert into public.consent_test_parents(parent_user_id) values(tx(13))$$,'23505',null,'[public.consent_test_parents] constraint');
select throws_ok($$insert into public.consent_versions(version,coach_contacts) values('699-coach-consent',true)$$,'23505',null,'[public.consent_versions] constraint');
select throws_ok($$insert into public.consent_doc_versions(consent_type,version) values('invalid-kind','synthetic-699-invalid')$$,'23514',null,'[public.consent_doc_versions] constraint');
select throws_ok($$insert into public.parental_consents(parent_user_id,player_id,consent_type,status) values(tx(90),tx(91),'data_processing','granted')$$,'23514',null,'[public.parental_consents] constraint');
select throws_ok($$insert into public.club_settings(club_id,key,scope,value) values(tx(1),'consent.mode','','off')$$,'23505',null,'[public.club_settings] constraint');


-- R10: account club is not inferred from a link. Legacy-consented same-club
-- links still work; foreign or null club never becomes "no linked account".
insert into public.users(id,telegram_id,is_admin,club_id,telegram_username)
 values(tx(93),699093,false,tx(1),'SyntheticClubParent');
insert into public.players(id,club_id,group_id,full_name,status) values
 (tx(94),tx(1),tx(3),'Synthetic club-bound confirmation','active'),
 (tx(95),tx(1),tx(3),'Synthetic first form club-bound','active');
insert into public.player_guardians(player_id,user_id,consent_version,consent_given_at) values
 (tx(94),tx(93),'699-coach-consent',now()), (tx(95),tx(93),'699-coach-consent',now());
select acting(tx(10));
select is(tx_confirm(tx(94),'SyntheticClubParent')->>'state','ready','explicit same-club legacy linked parent works');
insert into confirmation_tickets values
 ('before_guardian_club_aba',player_manual_telegram_contact(tx(94),tx(1),'status')->>'source_version'),
 ('before_first_guardian_club',player_manual_telegram_contact(tx(95),tx(1),'status')->>'source_version');
set local role postgres;
update public.users set club_id=tx(2) where id=tx(93);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'state','blocked','foreign-linked guardian blocks open');
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'username',null,'foreign-linked guardian does not disclose previously confirmed handle');
select is(tx_confirm(tx(95),'SyntheticClubParent')->>'state','blocked','foreign-linked never falls through to offline confirmation');
set local role postgres;
update public.users set club_id=tx(1) where id=tx(93);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'username',null,'guardian club ABA cannot restore prior handle');
select is(player_manual_telegram_contact(tx(94),tx(1),'confirm','SyntheticClubParent',true,(select version from confirmation_tickets where kind='before_guardian_club_aba'))->>'state','stale','guardian club ABA invalidates old confirmation ticket');
select is(player_manual_telegram_contact(tx(95),tx(1),'confirm','SyntheticClubParent',true,(select version from confirmation_tickets where kind='before_first_guardian_club'))->>'state','stale','first form cannot outlive guardian club ABA');
select is(tx_confirm(tx(94),'SyntheticClubParent')->>'state','ready','fresh same-club confirmation works');
insert into confirmation_tickets values ('before_guardian_null',player_manual_telegram_contact(tx(94),tx(1),'status')->>'source_version');
set local role postgres;
update public.users set club_id=null where id=tx(93);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'state','blocked','unknown guardian club blocks confirmed handle');
select is(tx_confirm(tx(95),'SyntheticClubParent')->>'state','blocked','unknown guardian club cannot be treated as offline');
set local role postgres;
update public.users set club_id=tx(1) where id=tx(93);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'username',null,'null to explicit same-club requires new confirmation');
select is(player_manual_telegram_contact(tx(94),tx(1),'confirm','SyntheticClubParent',true,(select version from confirmation_tickets where kind='before_guardian_null'))->>'state','stale','null to explicit club cannot restore stale ticket');
select is(tx_confirm(tx(94),'SyntheticClubParent')->>'state','ready','new explicit same-club confirmation restores only newly authorized handle');
set local role postgres;

-- Staff and player can both move clubs while the same actor's old A route is open.
-- The stale route must not read or write B even if the actor UID has not changed.
insert into players(id,club_id,group_id,full_name,status) values(tx(96),tx(1),tx(3),'Synthetic Moving Staff Scope','active');
select acting(tx(10));
select is(tx_confirm(tx(96),'SyntheticMovingScope')->>'club_id',tx(1)::text,'successful confirmation attests locked club');
set local role postgres;
update public.players set club_id=tx(2),group_id=tx(4) where id=tx(96);
update public.users set club_id=tx(2) where id=tx(10);
select acting(tx(10));
select throws_ok($$select player_manual_telegram_contact(tx(96),tx(1),'status')$$,'42501','forbidden','stale A status denied while both actor and player in B');
select throws_ok($$select player_manual_telegram_contact(tx(96),tx(1),'open')$$,'42501','forbidden','stale A open denied');
select throws_ok($$select player_manual_telegram_contact(tx(96),tx(1),'confirm','SyntheticWrongScope',true)$$,'42501','forbidden','stale A confirm denied before write');
select throws_ok($$select player_manual_telegram_contact(tx(96),tx(1),'revoke')$$,'42501','forbidden','stale A revoke denied before write');
select is(player_manual_telegram_contact(tx(96),tx(2),'status')->>'club_id',tx(2)::text,'fresh explicit B request attests B');
select throws_ok($$select player_manual_telegram_contact(tx(96),null,'status')$$,'42501','forbidden','null club never falls back');
set local role postgres;
update public.players set club_id=tx(1),group_id=tx(3) where id=tx(96);
update public.users set club_id=tx(1) where id=tx(10);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(96),tx(1),'open')->>'username',null,'actor/player A-B-A cannot restore pre-transfer address');
set local role postgres;

-- R12: the canonical child binding is authoritative even with a stale
-- guardian+consent and chosen_role='parent'. A UI mode alone is not identity.
insert into public.players(id,club_id,group_id,full_name,status) values
 (tx(97),tx(1),tx(3),'Synthetic child binding target','active');
update public.users set chosen_role='child' where id=tx(93);
select acting(tx(10));
select is(tx_confirm(tx(94),'SyntheticClubParent')->>'state','ready','chosen role alone does not remove canonical guardian');
insert into confirmation_tickets values
 ('before_child_binding',player_manual_telegram_contact(tx(94),tx(1),'status')->>'source_version'),
 ('before_first_child_binding',player_manual_telegram_contact(tx(95),tx(1),'status')->>'source_version');
set local role postgres;
update public.users set chosen_role='parent' where id=tx(93);
insert into public.child_links(user_id,player_id) values(tx(93),tx(97));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'state','blocked','child link blocks stale guardian even with parent chosen role');
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'username',null,'child-linked guardian exposes no address');
select is(tx_confirm(tx(95),'SyntheticClubParent')->>'state','blocked','child-linked guardian does not become an offline contact');
set local role postgres;
select ok((select username is null and revoked_at is not null from public.player_manual_telegram where player_id=tx(94)),'child binding scrubs previous handle');
delete from public.child_links where user_id=tx(93);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'username',null,'child unlink cannot restore previous handle');
select is(player_manual_telegram_contact(tx(94),tx(1),'confirm','SyntheticClubParent',true,(select version from confirmation_tickets where kind='before_child_binding'))->>'state','stale','child binding ABA invalidates old ticket');
select is(player_manual_telegram_contact(tx(95),tx(1),'confirm','SyntheticClubParent',true,(select version from confirmation_tickets where kind='before_first_child_binding'))->>'state','stale','child binding ABA invalidates first form without saved contact');
select is(tx_confirm(tx(94),'SyntheticClubParent')->>'state','ready','new permission requires new confirmation after child unlink');
insert into confirmation_tickets values ('before_child_single_tx',player_manual_telegram_contact(tx(94),tx(1),'status')->>'source_version');
set local role postgres;
set constraints public.player_manual_telegram_child_identity_changed deferred;
insert into public.child_links(user_id,player_id) values(tx(93),tx(97));
delete from public.child_links where user_id=tx(93);
-- No acting() flush. Open must flush the pending child identity events.
set local role authenticated;
select is(player_manual_telegram_contact(tx(94),tx(1),'open')->>'username',null,'same-transaction child link ABA cannot open old address');
select is(player_manual_telegram_contact(tx(94),tx(1),'confirm','SyntheticClubParent',true,(select version from confirmation_tickets where kind='before_child_single_tx'))->>'state','stale','same-transaction child link ABA invalidates old ticket');
set local role postgres;
-- #919 actual constraint/RLS coverage for source table with newly added trigger.
insert into public.child_links(user_id,player_id) values(tx(90),tx(91));
select throws_ok($$insert into public.child_links(user_id,player_id) values(tx(90),tx(97))$$,'23505',null,'[public.child_links] constraint');
select acting(tx(93));
select is((select count(*)::int from public.child_links where user_id=tx(90)),0,'[public.child_links] rls');
select throws_ok($$insert into public.child_links(user_id,player_id) values(tx(93),tx(97))$$,'42501',null,'[public.child_links] write denied');
set local role postgres;

select * from finish();
rollback;
