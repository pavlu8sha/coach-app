-- 0355: synthetic roster, scope/consent/cardinality/ACL. No real data.
begin;
create extension if not exists pgtap;
select plan(30);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n),12,'0'))::uuid $$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('sub',uid,'role','authenticated')::text,true);
end $$;
create function set_mode(m text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims','',true);
  delete from club_settings where club_id=tx(1) and key='consent.mode';
  if m is not null then insert into club_settings(club_id,key,scope,value) values(tx(1),'consent.mode','',m); end if;
end $$;
insert into clubs(id,name) values(tx(1),'Synthetic 0355');
insert into groups(id,club_id,name) values(tx(2),tx(1),'Synthetic group');
insert into users(id,telegram_id,display_name,is_admin,club_id,chosen_role) values
  (tx(10),355010,'Admin',true,tx(1),null),
  (tx(11),355011,'Unconfirmed admin',true,null,null),
  (tx(12),355012,'Location admin',false,tx(1),'coach'),
  (tx(21),355021,'Confirmed linked',false,tx(1),'parent'),
  (tx(22),355022,'Confirmed revoked',false,tx(1),'parent'),
  (tx(23),355023,'Confirmed pending',false,tx(1),'parent'),
  (tx(24),355024,'Confirmed consent missing',false,tx(1),'parent'),
  (tx(26),355026,'Unconfirmed linked',false,null,'parent'),
  (tx(27),355027,'Unconfirmed pending',false,null,'parent'),
  (tx(28),355028,'Unconfirmed no link',false,null,'parent'),
  (tx(29),355029,'Unconfirmed revoked',false,null,'parent');
-- 0363: пока клуб один, триггер записывает его новым людям; прежних пользователей без клуба воспроизводим явно.
update users set club_id=null where id in (tx(11),tx(26),tx(27),tx(28),tx(29));
insert into location_admins(user_id,location) values(tx(12),'Synthetic location');
insert into players(id,club_id,group_id,full_name) select tx(n),tx(1),tx(2),'Synthetic child '||n from generate_series(31,38) n;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at,consent_revoked_at) values
  (tx(31),tx(21),'lawyer-2026-11-v1',now(),null),
  (tx(32),tx(22),'lawyer-2026-11-v1',now(),now()),
  (tx(34),tx(24),'lawyer-2026-11-v1',now(),null),
  (tx(35),tx(26),'lawyer-2026-11-v1',now(),null),
  (tx(36),tx(29),'lawyer-2026-11-v1',now(),now()),
  (tx(37),tx(10),'lawyer-2026-11-v1',now(),null);
insert into link_requests(user_id,player_id) values(tx(23),tx(33)),(tx(27),tx(38));
insert into users(id,telegram_id,display_name,is_admin,club_id,chosen_role)
  select tx(1000+n),356000+n,'Bulk parent '||n,false,tx(1),'parent' from generate_series(1,1101) n;
insert into players(id,club_id,group_id,full_name)
  select tx(3000+n),tx(1),tx(2),'Bulk child '||n from generate_series(1,1101) n;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
  select tx(3000+n),tx(1000+n),'lawyer-2026-11-v1',now() from generate_series(1,1101) n;

select ok(has_function_privilege('authenticated','public.parents_roster_snapshot()','execute')
  and not has_function_privilege('anon','public.parents_roster_snapshot()','execute')
  and not has_function_privilege('service_role','public.parents_roster_snapshot()','execute'), 'ACL excludes anon and service role');
select ok(not exists(select 1 from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid='public.parents_roster_snapshot()'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'PUBLIC cannot execute');
select ok((select prosecdef and provolatile='s' and not proretset and proconfig=array['search_path=""']
  and prorettype='jsonb'::regtype from pg_proc where oid='public.parents_roster_snapshot()'::regprocedure), 'scalar stable hardened snapshot');
select as_user(tx(10));
select is(public.parents_roster_snapshot()->>'actor_id',tx(10)::text,'actor bound');
select is(public.parents_roster_snapshot()->>'club_id',tx(1)::text,'explicit club bound');
select is(jsonb_array_length(public.parents_roster_snapshot()->'users'),1105,'all confirmed parents, above row limit');
select is(jsonb_array_length(public.parents_roster_snapshot()->'players'),1109,'all active children, above row limit');
select is(jsonb_array_length(public.parents_roster_snapshot()->'guards'),1103,'all valid confirmed pairs, above row limit');
select is(jsonb_array_length(public.parents_roster_snapshot()->'covered_players'),1105,'null and admin valid links count toward coverage');
select ok(public.parents_roster_snapshot()->'guards' @> jsonb_build_array(jsonb_build_object('user_id',tx(21),'player_id',tx(31))),'confirmed valid link');
select ok(not (public.parents_roster_snapshot()->'guards' @> jsonb_build_array(jsonb_build_object('user_id',tx(22),'player_id',tx(32)))),'revoked link excluded');
select ok(public.parents_roster_snapshot()->'reqs' @> jsonb_build_array(jsonb_build_object('user_id',tx(23),'player_id',tx(33))),'pending request scoped');
select ok(public.parents_roster_snapshot()->'unknown_users' @> jsonb_build_array(jsonb_build_object('id',tx(26),'linked_count',1,'pending_count',0)),'null club linked diagnostic status');
select ok(public.parents_roster_snapshot()->'unknown_users' @> jsonb_build_array(jsonb_build_object('id',tx(27),'linked_count',0,'pending_count',1)),'null club pending diagnostic status');
select ok(public.parents_roster_snapshot()->'unknown_users' @> jsonb_build_array(jsonb_build_object('id',tx(29),'linked_count',0,'pending_count',0)),'null club revoked diagnostic status');
select ok(not (public.parents_roster_snapshot()->'users' @> jsonb_build_array(jsonb_build_object('id',tx(26)))),'no null club in confirmed totals');
select ok(public.parents_roster_snapshot()->'covered_players' @> jsonb_build_array(tx(35),tx(37)),'actual null/admin guardians prevent false orphans');
reset role;
select as_user(tx(11));
select throws_ok($$select public.parents_roster_snapshot()$$,'42501',null,'null club admin denied');
reset role;
select as_user(tx(12));
select throws_ok($$select public.parents_roster_snapshot()$$,'42501',null,'local administrator denied');
reset role;
select as_user(tx(21));
select throws_ok($$select public.parents_roster_snapshot()$$,'42501',null,'parent denied');
reset role;
select set_config('role','authenticated',true);
select set_config('request.jwt.claims','{}',true);
select throws_ok($$select public.parents_roster_snapshot()$$,'42501',null,'no actor denied');
reset role;

-- New consent model: only the explicitly accepted consent is valid; no data changed by reads.
select set_mode('all');
insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts)
  values(tx(51),'data_processing','synthetic-0355',now(),false);
select as_user(tx(21));
select accept_consent(tx(31),'data_processing',tx(51));
reset role;
select as_user(tx(10));
select is(jsonb_array_length(public.parents_roster_snapshot()->'guards'),1,'mode all: missing consent is not linked');
select is(jsonb_array_length(public.parents_roster_snapshot()->'covered_players'),1,'mode all: missing consents not coverage');
reset role;
select set_mode(null);
-- 0387: с двумя клубами каждый администратор видит только свой клуб.
select set_config('request.jwt.claims','{}',true);
insert into clubs(id,name) values(tx(40),'Second synthetic club');
insert into groups(id,club_id,name) values(tx(41),tx(40),'Second group');
insert into users(id,telegram_id,display_name,is_admin,club_id,chosen_role) values
  (tx(42),355042,'Second admin',true,tx(40),null),(tx(43),355043,'Second parent',false,tx(40),'parent');
insert into players(id,club_id,group_id,full_name) values(tx(44),tx(40),tx(41),'Second child');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(tx(44),tx(43),'lawyer-2026-11-v1',now());
select as_user(tx(10));
select is(jsonb_array_length(public.parents_roster_snapshot()->'users'),1105,'two clubs: first club roster unchanged');
select ok(public.parents_roster_snapshot()::text !~ 'Second','two clubs: no second club data for the first admin');
reset role;
select as_user(tx(42));
select is(public.parents_roster_snapshot()->>'club_id',tx(40)::text,'second admin bound to own club');
select is(public.parents_roster_snapshot()->'users',jsonb_build_array(jsonb_build_object('id',tx(43),'display_name','Second parent','telegram_id','355043','chosen_role','parent','is_admin',false)),'second admin sees only own parent');
select is(public.parents_roster_snapshot()->'unknown_users','[]'::jsonb,'parents without a club are not shown to the second club');
select is(jsonb_array_length(public.parents_roster_snapshot()->'players'),1,'second admin sees only own children');
reset role;
select is((select count(*)::int from player_guardians where player_id in(select id from players where club_id=tx(1))),1107,'read never changed guardian rows');
select * from finish();
rollback;
