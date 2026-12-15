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
insert into users(id,telegram_id,club_id,is_admin) values
  (pg_temp.uid(11),1011,pg_temp.uid(1),true),(pg_temp.uid(12),1012,pg_temp.uid(2),true),
  (pg_temp.uid(13),1013,pg_temp.uid(1),false),(pg_temp.uid(14),1014,null,true);
insert into groups(id,club_id,name) values(pg_temp.uid(20),pg_temp.uid(1),'U7');
insert into coach_groups values(pg_temp.uid(13),pg_temp.uid(20));

select ok(not has_function_privilege('anon','club_setting_write(uuid,text,text,text)','execute'),'no anonymous write');
select pg_temp.login(11);
select throws_ok($$select club_setting_write(pg_temp.uid(2),'groups.order','','U7')$$,'42501',null,'cannot spoof club');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'consent.mode','','off')$$,'42501',null,'owner-only setting');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'admin_menu','U7','bad')$$,'42501',null,'invalid scope');
select throws_ok($$insert into club_settings(club_id,key,value) values(pg_temp.uid(1),'groups.order','U7')$$,'42501',null,'no direct insert');
select throws_ok($$update club_settings set value='U7'$$,'42501',null,'no direct update');
select throws_ok($$delete from club_settings$$,'42501',null,'no direct delete');
select club_setting_write(pg_temp.uid(1),'matches.champFee','U7','150');
select club_setting_write(pg_temp.uid(1),'matches.champFee','U7','200');
select club_setting_write(pg_temp.uid(1),'matches.champFee','U7','200');
select is((select count(*) from audit_log where entity='club_settings'),2::bigint,'one event per actual change');
select ok(exists(select from audit_log where entity='club_settings' and entity_id=pg_temp.uid(1)
  and actor_id=pg_temp.uid(11) and action='create' and before is null and after->>'value'='150'),'actor and club from session');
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
select set_points_start('2026-11-01');
select ok(exists(select from audit_log where after->>'key'='points_start' and actor_id=pg_temp.uid(11)),'legacy RPC audited');
select pg_temp.login(12);
select is_empty($$select from audit_log where entity='club_settings'$$,'other administrator cannot read');
select is_empty($$select from club_settings$$,'other club settings hidden');
select pg_temp.login(13);
select is_empty($$select from audit_log$$,'coach cannot read');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'stats.lowPct','','50')$$,'42501',null,'coach cannot write');
select pg_temp.login(14);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'stats.lowPct','','50')$$,'42501',null,'ambiguous club rejected');
reset role;
delete from club_settings where key='equipment.required_text';
select ok(exists(select from audit_log where entity='club_settings' and action='delete' and actor_id is null
  and before->>'key'='equipment.required_text'),'operator delete audited without stale actor');
select * from finish();
rollback;
