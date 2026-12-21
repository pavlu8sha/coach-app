begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.uid(n int) returns uuid language sql as $$
 select ('10030000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
insert into clubs(id,name) values (pg_temp.uid(1),'A'),(pg_temp.uid(2),'B');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1011,pg_temp.uid(1),true,'Admin A'),(pg_temp.uid(12),1012,pg_temp.uid(2),true,'Admin B'),
  (pg_temp.uid(13),1013,pg_temp.uid(1),false,'Coach'),(pg_temp.uid(14),1014,null,true,'No club');
insert into groups(id,club_id,name) values(pg_temp.uid(20),pg_temp.uid(1),'U7');
insert into coach_groups values(pg_temp.uid(13),pg_temp.uid(20));

select ok(not has_function_privilege('anon','club_setting_write(uuid,text,text,text)','execute'),'no anonymous write');
select pg_temp.login(11);
select throws_ok($$select club_setting_write(pg_temp.uid(2),'groups.order','','U7')$$,'42501',null,'cannot spoof club');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'consent.mode','','off')$$,'42501',null,'owner-only setting');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'admin_menu','U7','bad')$$,'42501',null,'invalid scope');
select club_setting_write(pg_temp.uid(1),'matches.champFee','U7','150');
select club_setting_write(pg_temp.uid(1),'matches.champFee','U7','200');
select club_setting_write(pg_temp.uid(1),'matches.champFee','U7','200');
select is((select count(*) from audit_log where entity='club_settings'),2::bigint,'one event per actual change');
select ok(exists(select from audit_log where entity='club_settings' and entity_id=pg_temp.uid(1)
  and actor_id is null and action='create' and before is null and after->>'value'='150'),'public row contains no actor ID');
select ok(exists(select from audit_log a join club_settings s on s.club_id=a.entity_id
  where a.entity='club_settings' and a.action='change' and a.at=s.changed_at
    and a.before->>'value'='150' and a.after->>'value'='200'
    and a.after->>'scope'='U7' and a.before->>'key'='matches.champFee'),'accurate snapshots and server time');
select throws_ok($$delete from audit_log$$,'42501',null,'no history removal');
select throws_ok($$update audit_log set actor_id=null$$,'42501',null,'no history edits');
select throws_ok($$insert into audit_log(action,entity) values('change','club_settings')$$,'42501',null,'no forged events');

reset role;
create function pg_temp.break_audit() returns trigger language plpgsql as $$
begin raise exception 'audit offline'; end $$;
create trigger break_audit before insert on audit_log for each row execute function pg_temp.break_audit();
select pg_temp.login(11);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'matches.champFee','U7','250')$$,'P0001','audit offline','failed audit aborts update');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'matches.champFee','U7',null)$$,'P0001','audit offline','failed audit aborts reset');
select is((select value from club_settings where key='matches.champFee'),'200','previous value preserved');
reset role;
drop trigger break_audit on audit_log;
select pg_temp.login(11);
select club_setting_write(pg_temp.uid(1),'matches.champFee','U7',null);
select ok(exists(select from audit_log where action='reset' and before->>'value'='200' and after is null),'reset preserves removed value');
select club_setting_write(pg_temp.uid(1),'equipment.required_text','','');
select is((select value from club_settings where key='equipment.required_text'),'','empty string distinct from reset');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'points_start','','2026-11-01')$$,'42501',null,'legacy points date is not writable by the generic RPC');
select pg_temp.login(12);
select set_points_start('2026-11-01');
select is(points_start(),'2026-11-01'::date,'reader and setter agree for an administrator from the second club');
select isnt_empty($$select from club_settings where club_id=pg_temp.uid(2) and key='points_start'$$,'points date is written to the administrator club (0375, #1236)');
select is_empty($$select from club_settings where club_id=pg_temp.uid(1) and key='points_start'$$,'points date of another club is not touched (0375, #1236)');
select ok(exists(select from audit_log where entity_id=pg_temp.uid(2) and after->>'key'='points_start' and actor_id is null),'points date event journal contains no actor ID');
select pg_temp.login(11);
select ok(not exists(select from club_setting_history(pg_temp.uid(1)) where after->>'key'='points_start'),'another club write is absent from this club history');
select ok(exists(select from club_setting_history(pg_temp.uid(1)) where after->>'key'='equipment.required_text' and author='Admin A' and not (to_jsonb(club_setting_history) ? 'actor_id')),'same-club author label only');
reset role;
select ok(not has_schema_privilege('authenticated','club_settings_private','usage') and not has_table_privilege('authenticated','club_settings_private.audit_actor','select'),'application cannot read private actor IDs');
select ok(exists(select from club_settings_private.audit_actor aa join audit_log a on a.id=aa.event_id where a.entity_id=pg_temp.uid(2) and a.after->>'key'='points_start' and aa.actor_id=pg_temp.uid(12) and aa.actor_club_at_write=pg_temp.uid(2)),'operator provenance retains actual actor and club');
select pg_temp.login(11);
insert into club_settings(club_id,key,scope,value) values(pg_temp.uid(1),'stats.lowPct','','42');
update club_settings set value='43' where club_id=pg_temp.uid(1) and key='stats.lowPct';
delete from club_settings where club_id=pg_temp.uid(1) and key='stats.lowPct';
select is((select count(*) from audit_log where entity='club_settings' and actor_id is null and coalesce(after,before)->>'key'='stats.lowPct'),3::bigint,'legacy web direct mutations are still audited');
select pg_temp.login(12);
select is_empty($$select from audit_log where entity='club_settings' and entity_id=pg_temp.uid(1)$$,'other administrator cannot read');
select pg_temp.login(13);
select is_empty($$select from audit_log$$,'coach cannot read');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'stats.lowPct','','50')$$,'42501',null,'coach cannot write');
select pg_temp.login(14);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'stats.lowPct','','50')$$,'42501',null,'ambiguous club rejected');
reset role;
insert into club_settings(club_id,key,scope,value) values(pg_temp.uid(1),'fixture.operational','private-scope','not-a-real-secret');
select pg_temp.login(11);
select ok(exists(select from audit_log where entity='club_settings' and after='{"key":"__restricted__"}'::jsonb and before is null),'unknown operational setting value and scope not recorded');
select is_empty($$select from audit_log where concat(before,after) like '%not-a-real-secret%'$$,'unknown payload does not leak');
reset role;
delete from club_settings where key='equipment.required_text';
select ok(exists(select from audit_log where entity='club_settings' and action='delete' and actor_id is null
  and before->>'key'='equipment.required_text'),'operator delete audited without stale actor');
select * from finish();
rollback;
