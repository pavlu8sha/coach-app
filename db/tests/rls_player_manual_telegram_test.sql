begin;
create extension if not exists pgtap;
select plan(54);
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function acting(uid uuid) returns void language plpgsql as $$
begin
 perform set_config('role', 'authenticated', true);
 perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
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
select is(player_manual_telegram_contact(tx(20),'open')->>'state','missing','no linked app user or contact');
select throws_ok($$select player_manual_telegram_contact(tx(20),'confirm','SyntheticParent',false)$$,'22023',null,'no unchecked confirmation');
select throws_ok($$select player_manual_telegram_contact(tx(20),'confirm','https://t.me/SyntheticParent',true)$$,'22023',null,'invalid handle');
select is(player_manual_telegram_contact(tx(20),'confirm','@SyntheticParent',true)->>'state','ready','manual confirmation without app user');
select is(player_manual_telegram_contact(tx(20))->>'username',null,'no address in status');
select is(player_manual_telegram_contact(tx(20),'open')->>'username','SyntheticParent','open returns fresh authorized address');
set local role postgres;
update players set club_id=tx(2), group_id=tx(4) where id=tx(20);
select acting(tx(11));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','missing','new club does not inherit old club manual confirmation');
set local role postgres;
update players set club_id=tx(1), group_id=tx(3) where id=tx(20);
select acting(tx(10));
select throws_ok($$select player_manual_telegram_contact(tx(21),'open')$$,'42501','forbidden','no group');
select acting(tx(11));
select throws_ok($$select player_manual_telegram_contact(tx(20),'open')$$,'42501','forbidden','cross club admin rejected');
select acting(tx(12));
select throws_ok($$select player_manual_telegram_contact(tx(20),'open')$$,'42501','forbidden','coach not permitted');
select throws_ok($$select username from public.player_manual_telegram$$,'42501',null,'no direct table access');
select acting(tx(13));
select throws_ok($$select player_manual_telegram_contact(tx(20),'confirm','SyntheticParent',true)$$,'42501','forbidden','parent cannot write');
set local role postgres;
update player_manual_telegram set confirmed_at=now()-interval '90 days' where player_id=tx(20);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','expired','90 days fails closed');
select is(player_manual_telegram_contact(tx(20),'confirm','SyntheticParent',true)->>'state','ready','renewed with explicit confirmation');
set local role postgres;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(tx(20),tx(13),'699-coach-consent',now()-interval '2 days');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','revoked','when a linked guardian appears the offline confirmation is scrubbed and must be renewed');
select is(player_manual_telegram_contact(tx(20),'confirm','SyntheticParent',true)->>'state','ready','matching linked guardian with applicable consent permits reconfirmation');
set local role postgres;
update users set telegram_username='SyntheticRenamed' where id=tx(13);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','blocked','contradictory cached handle fails closed, not used as target');
set local role postgres;
update users set telegram_username='SyntheticParent' where id=tx(13);
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(tx(20),tx(12),'699-coach-consent',now()-interval '2 days');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','blocked','multiple linked guardians are ambiguous');
select is(player_manual_telegram_contact(tx(20),'open')->>'username',null,'no address on ambiguity');
set local role postgres;
delete from player_guardians where player_id=tx(20) and user_id=tx(12);
set local role postgres;
update player_guardians set consent_revoked_at=now()-interval '1 day' where player_id=tx(20) and user_id=tx(13);
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','blocked','existing linked revoked consent respected');
select is(player_manual_telegram_contact(tx(20),'revoke')->>'state','revoked','manual revoke allowed even after linked denial');
set local role postgres;
select is((select username from player_manual_telegram where player_id=tx(20)),null,'revocation removes username');
select is((select count(*)::int from audit_log where entity_id=tx(20) and action like 'parent_telegram.%' and actor_id=tx(10)),4,'confirm/renew/revoke audited separately');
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
select is(player_manual_telegram_contact(tx(20),'confirm','SyntheticParent',true)->>'state','ready','modern granted allow works with legacy flag false');
select is(player_manual_telegram_contact(tx(20),'open')->>'username','SyntheticParent','modern allow returns only manually confirmed address');
select is(player_manual_telegram_contact(tx(22),'confirm','SyntheticNoApp',true)->>'state','ready','explicit manual permission without app user still works with modern club mode');
select is(player_manual_telegram_contact(tx(22),'open')->>'username','SyntheticNoApp','no app account needed');
set local role postgres;
update player_guardians set consent_version='699-coach-consent', consent_revoked_at=null where player_id=tx(20) and user_id=tx(13);
insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts)
 values(tx(32),'data_processing','699-modern-deny',now()-interval '5 seconds',false);
select acting(tx(13));
select accept_consent(tx(20),'data_processing',tx(32));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','blocked','modern granted deny is not overridden by legacy flag true');
select is(player_manual_telegram_contact(tx(20),'confirm','SyntheticParent',true)->>'state','blocked','manual re-confirmation cannot override a modern deny');
set local role postgres;
insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts)
 values(tx(33),'data_processing','699-modern-allow-again',now()-interval '1 second',true);
select acting(tx(13));
select accept_consent(tx(20),'data_processing',tx(33));
select revoke_parent_consent(tx(20),'data_processing');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(20),'open')->>'state','blocked','modern revoke blocks existing manual contact');
select is(player_manual_telegram_contact(tx(20),'open')->>'username',null,'modern revoke returns no identity');

-- A separate linked contact is irreversibly invalidated by unlink. No offline fallback.
set local role postgres;
insert into players(id,club_id,group_id,full_name,status) values(tx(23),tx(1),tx(3),'Synthetic Unlink','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(23),tx(13),'699-coach-consent',now());
select acting(tx(13));
select accept_consent(tx(23),'data_processing',tx(33));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(23),'confirm','SyntheticParent',true)->>'state','ready','linked contact explicitly bound before unlink');
set local role postgres;
delete from player_guardians where player_id=tx(23) and user_id=tx(13);
select is((select username from player_manual_telegram where player_id=tx(23)),null,'unlink scrubs address transactionally');
select is((select guardian_user_id from player_manual_telegram where player_id=tx(23)),null,'unlink scrubs bound guardian identity');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(23),'open')->>'state','blocked','unlink cannot fall back to manual offline');
select is(player_manual_telegram_contact(tx(23),'confirm','SyntheticOther',true)->>'state','blocked','cannot reclassify an invalidated linked contact as never linked');
set local role postgres;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(23),tx(13),'699-coach-consent',now());
select acting(tx(13));
select accept_consent(tx(23),'data_processing',tx(33));
select acting(tx(10));
select is(player_manual_telegram_contact(tx(23),'open')->>'username',null,'relink does not resurrect old contact even after fresh app consent');
select is(player_manual_telegram_contact(tx(23),'confirm','SyntheticParent',true)->>'state','ready','linked reconfirmation with explicit fresh evidence works after relink');
set local role postgres;
update players set group_id=null,status='inactive' where id=tx(22);
select acting(tx(11));
select throws_ok($$select player_manual_telegram_contact(tx(22),'revoke')$$,'42501','forbidden','cross-club revoke refuses');
select acting(tx(10));
select throws_ok($$select player_manual_telegram_contact(tx(22),'open')$$,'42501','forbidden','inactive ungrouped player cannot open');
select throws_ok($$select player_manual_telegram_contact(tx(22),'confirm','SyntheticNoApp',true)$$,'42501','forbidden','inactive ungrouped player cannot confirm');
select is(player_manual_telegram_contact(tx(22),'status'),jsonb_build_object('state','withdraw_only','canRevoke',true),'former contact status reveals only permission to withdraw');
select is(player_manual_telegram_contact(tx(22),'revoke'),jsonb_build_object('state','revoked'),'same-club admin can revoke inactive ungrouped contact, no address returned');
set local role postgres;
select is((select username from player_manual_telegram where player_id=tx(22)),null,'revoke-only scrubs inactive contact');
select ok(not has_table_privilege('authenticated', 'public.player_manual_telegram','insert, update, delete'),'authenticated cannot write contact table directly');
select ok(not has_function_privilege('authenticated', 'public.player_manual_telegram_guardian_removed()', 'execute'),'trigger function is not callable by the app');

-- Even a link which is removed before any re-confirmation must erase the offline address.
insert into players(id,club_id,group_id,full_name,status) values(tx(24),tx(1),tx(3),'Synthetic Short-Lived Link','active');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(24),'confirm','SyntheticOldOffline',true)->>'state','ready','originally confirmed outside KicksApp');
set local role postgres;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(24),tx(13),'699-coach-consent',now());
select is((select username from player_manual_telegram where player_id=tx(24)),null,'link insertion immediately scrubs the old offline address');
delete from player_guardians where player_id=tx(24) and user_id=tx(13);
select is((select guardian_user_id from player_manual_telegram where player_id=tx(24)),null,'removing the link scrubs its identity reference');
select acting(tx(10));
select is(player_manual_telegram_contact(tx(24),'open')->>'state','blocked','short-lived link cannot re-enable the old offline contact');
select is(player_manual_telegram_contact(tx(24),'open')->>'username',null,'no old offline address after unlink');
select is(player_manual_telegram_contact(tx(24),'confirm','SyntheticOldOffline',true)->>'state','blocked','cannot recast old offline address as verified just by unlinking');
set local role postgres;
select is((select count(*)::int from audit_log where entity_id=tx(24) and (before::text ilike '%SyntheticOldOffline%' or after::text ilike '%SyntheticOldOffline%')),0,'neither the original confirmation nor link transitions retain old address in audit');
select ok(not has_function_privilege('authenticated', 'public.player_manual_telegram_guardian_added()', 'execute'),'guardian insertion trigger cannot be called by the app');
select * from finish();
rollback;
