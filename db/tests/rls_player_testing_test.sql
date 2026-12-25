-- pgTAP 0463 (#1240): тестирования. Условия Т1–Т8: docs/acceptance/old-pr-server-2026-12-25.md. Вымышленные клубы, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.u(k text) returns uuid language sql immutable as 'select md5(''1240-fixture:''||k)::uuid';
create function pg_temp.actor(k text) returns text language sql volatile as
$$ select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.u(k),'role','authenticated')::text,true) $$;
create temporary table testing_keys (key text primary key, id uuid);
grant select,insert on testing_keys to authenticated;
create function pg_temp.k(k text) returns uuid language sql stable as 'select id from pg_temp.testing_keys where key=$1';
create function pg_temp.mark(p text,v text default null,skip boolean default false,r text default null)
returns jsonb language sql immutable as $$ select jsonb_build_object('player_id',pg_temp.u(p),'value',v,'skipped',skip,'reason',r) $$;
insert into public.clubs(id,name) select pg_temp.u(k),k from unnest(array['A','B']) k;
insert into public.users(id,telegram_id,club_id,is_admin) select pg_temp.u(k),88000+row_number() over(),pg_temp.u(c),adm from
  (values('trainer','A',false),('assistant','A',false),('othergroup','A',false),('admin','A',true),
  ('foreigner','B',true),('orphanadmin',null,true),('parent','A',false),('child','A',false),('siblingparent','A',false)) v(k,c,adm);
insert into public.groups(id,club_id,name) select pg_temp.u(k),pg_temp.u(c),k from (values('g','A'),('g2','A'),('g3','B')) v(k,c);
insert into public.coach_groups(user_id,group_id) select pg_temp.u(k),pg_temp.u(g) from
  (values('trainer','g'),('assistant','g'),('othergroup','g2')) v(k,g);
insert into public.players(id,club_id,group_id,full_name,status,external_id)
  select pg_temp.u(k),pg_temp.u(c),pg_temp.u(g),k,'active',k
  from (values('one','A','g'),('two','A','g'),('three','A','g'),('oldgroup','A','g2'),('otherclub','B','g3')) v(k,c,g);
insert into public.players(id,club_id,group_id,full_name,created_at) values(pg_temp.u('late'),pg_temp.u('A'),pg_temp.u('g'),'Late',now());
insert into public.consent_versions(version) values('test1240') on conflict do nothing;
insert into public.player_guardians(player_id,user_id,consent_version,consent_given_at) values
  (pg_temp.u('two'),pg_temp.u('siblingparent'),'test1240',now()),
  (pg_temp.u('one'),pg_temp.u('parent'),'test1240',now()),(pg_temp.u('three'),pg_temp.u('siblingparent'),'test1240',now());
insert into public.child_links(user_id,player_id) values(pg_temp.u('child'),pg_temp.u('one'));
insert into public.players(id,club_id,group_id,full_name,status,external_id,starts_on,ends_on) values
  (pg_temp.u('former'),pg_temp.u('A'),pg_temp.u('g'),'former','inactive','former',public.tbilisi_day(now())-10,public.tbilisi_day(now())-2),
  (pg_temp.u('newimport'),pg_temp.u('A'),pg_temp.u('g'),'newimport','active','newimport',public.tbilisi_day(now()),null);
set local role authenticated;
select pg_temp.actor('trainer');
select is(jsonb_array_length(testing_groups()),1,'only assigned group');
select is(testing_catalog(pg_temp.u('g'))->'definitions','[]'::jsonb,'no seeded definitions');
insert into testing_keys values
  ('count',testing_create_definition(pg_temp.u('g'),'My drill','touches','one attempt')),
  ('time',testing_create_definition(pg_temp.u('g'),'My drill','seconds','timed')),
  ('variant',testing_create_definition(pg_temp.u('g'),'My drill','touches','three attempts'));
select isnt(pg_temp.k('count'),pg_temp.k('variant'),'new method creates another immutable definition');
select is(pg_temp.k('count'),testing_create_definition(pg_temp.u('g'),' My drill ','touches','one attempt'),'retry returns same definition');
select throws_ok($$select testing_create_definition(pg_temp.u('g'),' ','m',null)$$,'22023','invalid definition','blank title is not a test');
select throws_ok($$select testing_create_definition(pg_temp.u('g2'),'New','m',null)$$,'42501','forbidden','no creating test through other group');
insert into testing_keys values ('session',testing_open(pg_temp.u('g'),pg_temp.k('count'),public.tbilisi_day(now())-2));
select is(pg_temp.k('session'),testing_open(pg_temp.u('g'),pg_temp.k('count'),public.tbilisi_day(now())-2),'retry opens same sheet');
select throws_ok($$select testing_open(pg_temp.u('g'),pg_temp.k('count'),public.tbilisi_day(now())+1)$$,'22023','invalid date','future test not actual measurement');
select is(jsonb_array_length(testing_sheet(pg_temp.k('session'))->'rows'),3,'dated roster excludes new child and other groups/clubs');
select ok(not exists(select from jsonb_array_elements(testing_sheet(pg_temp.k('session'))->'rows') r where r->>'value' is not null),'blank not prefilled with zero');
select throws_ok($$select testing_publish(pg_temp.k('session'),0)$$,'22023','no measurements','cannot publish empty sheet');
select throws_ok($$select testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','1'),pg_temp.mark('two','2'),pg_temp.mark('oldgroup','3')))$$,'22023','invalid roster','cannot substitute outside player');
select throws_ok($$select testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','1'),pg_temp.mark('one','2'),pg_temp.mark('three','3')))$$,'22023','invalid roster','no duplicate');
select throws_ok($$select testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','1'),pg_temp.mark('two','-1'),pg_temp.mark('three','3')))$$,'22023','invalid result','reject negatives');
select throws_ok($$select testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','1'),pg_temp.mark('two','1.0000009'),pg_temp.mark('three','3')))$$,'22023','invalid result','no silent rounding');
select throws_ok($$select testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','1'),pg_temp.mark('two','0',true,'away'),pg_temp.mark('three','3')))$$,'22023','invalid skip','cannot mark skipped and entered');
select is(testing_sheet(pg_temp.k('session'))->>'revision','0','rejected batch atomic');
select is(testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','0'),pg_temp.mark('two',null,true,'Unavailable'),pg_temp.mark('three'))),1,'save zero, skip with reason, blank');
select is(testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','0'),pg_temp.mark('two',null,true,'Unavailable'),pg_temp.mark('three'))),1,'lost response retry acknowledges the saved revision');
select is(testing_sheet(pg_temp.k('session'))->>'revision','1','retry did not write again');
select throws_ok($$select testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','0'),pg_temp.mark('two',null,true,'different'),pg_temp.mark('three')))$$,'40001','stale revision','changed comment is a different edit');
select throws_ok($$select testing_save(pg_temp.k('session'),0,'[]')$$,'40001','stale revision','stale editor cannot overwrite after save');
select pg_temp.actor('admin');
select ok(exists(select from jsonb_array_elements(testing_sheet(pg_temp.k('session'))->'rows') r where r->>'player_id'=pg_temp.u('former')::text),
  'admin may backfill actual dates for a child who has since left');
select ok(not exists(select from jsonb_array_elements(testing_sheet(pg_temp.k('session'))->'rows') r where r->>'player_id'=pg_temp.u('newimport')::text),
  'known imported start bounds a backdated roster');
select pg_temp.actor('assistant');
select throws_ok($$select testing_save(pg_temp.k('session'),0,jsonb_build_array(pg_temp.mark('one','0'),pg_temp.mark('two',null,true,'Unavailable'),pg_temp.mark('three')))$$,'40001','stale revision','identical data from another coach conflicts');
select ok(not (testing_sheet(pg_temp.k('session'))->>'can_publish')::boolean,'another authorized coach may review, not publish');
select throws_ok($$select testing_publish(pg_temp.k('session'),1)$$,'42501','forbidden','other coach cannot publish');
select pg_temp.actor('parent');
select is(testing_groups(),'[]'::jsonb,'no staff group for parent');
select is(testing_history(pg_temp.u('one')),'[]'::jsonb,'parent does not see saved draft');
select throws_ok($$select testing_sheet(pg_temp.k('session'))$$,'42501','forbidden','family cannot retrieve draft roster');
select throws_ok($$select testing_catalog(pg_temp.u('g'))$$,'42501','forbidden','family cannot enumerate club drafts');
select throws_ok($$select testing_publish(pg_temp.k('session'),1)$$,'42501','forbidden','family cannot publish');
select throws_ok($$select testing_history(pg_temp.u('two'))$$,'42501','forbidden','family cannot read unrelated child');
select pg_temp.actor('child');
select is(testing_history(pg_temp.u('one')),'[]'::jsonb,'child cannot see draft');
select throws_ok($$select testing_history(pg_temp.u('three'))$$,'42501','forbidden','no teammates for child');
select pg_temp.actor('trainer');
select lives_ok($$select testing_publish(pg_temp.k('session'),1)$$,'explicit publication');
select lives_ok($$select testing_publish(pg_temp.k('session'),1)$$,'reply lost: idempotent publication');
select throws_ok($$select testing_save(pg_temp.k('session'),2,'[]')$$,'55000','already published','published result immutable');
select pg_temp.actor('parent');
select is(testing_history(pg_temp.u('one'))->0->>'value','0','published zero is an actual result');
select is(testing_history(pg_temp.u('one'))->0->>'unit','touches','user-defined unit not overwritten');
select pg_temp.actor('child');
select is(jsonb_array_length(testing_history(pg_temp.u('one'))),1,'linked child sees only own single result');
select pg_temp.actor('siblingparent');
select ok((testing_history(pg_temp.u('two'))->0->>'skipped')::boolean
  and testing_history(pg_temp.u('two'))->0->'value'='null'::jsonb
  and not (testing_history(pg_temp.u('two'))->0 ? 'reason')
  and testing_history(pg_temp.u('two'))::text not like '%Unavailable%', 'explicit skip without staff reason');
select is(testing_history(pg_temp.u('three')),'[]'::jsonb,'empty not published as 0');
select pg_temp.actor('trainer');
insert into testing_keys values ('later',testing_open(pg_temp.u('g'),pg_temp.k('count'),public.tbilisi_day(now())-1)),
 ('timed',testing_open(pg_temp.u('g'),pg_temp.k('time'),public.tbilisi_day(now())-2)),
 ('variant_sheet',testing_open(pg_temp.u('g'),pg_temp.k('variant'),public.tbilisi_day(now())-1));
select is((select r->>'previous_value' from jsonb_array_elements(testing_sheet(pg_temp.k('later'))->'rows')r where r->>'player_id'=pg_temp.u('one')::text),'0','previous comparable result retained, including zero');
select ok(not exists(select from jsonb_array_elements(testing_sheet(pg_temp.k('variant_sheet'))->'rows') r where r->>'previous_value' is not null),'different method has no prior result even when name/unit match');
select is(testing_save(pg_temp.k('timed'),0,jsonb_build_array(pg_temp.mark('one','999999999999.000001'),pg_temp.mark('two'),pg_temp.mark('three'))),1,'exact decimal accepted');
select lives_ok($$select testing_publish(pg_temp.k('timed'),1)$$,'publish another custom test');
select is((select r->>'value' from jsonb_array_elements(testing_history(pg_temp.u('one'))) r where r->>'unit'='seconds'),'999999999999.000001','decimal round-trip without JS/binary rounding');
select pg_temp.actor('foreigner');
select throws_ok($$select testing_sheet(pg_temp.k('session'))$$,'42501','forbidden','foreign club admin no sheet');
select throws_ok($$select testing_history(pg_temp.u('one'))$$,'42501','forbidden','foreign club admin no personal data');
select throws_ok($$select testing_open(pg_temp.u('g3'),pg_temp.k('count'),public.tbilisi_day(now()))$$,'42501','forbidden','cannot use another club definition in own sheet');
select pg_temp.actor('orphanadmin');
select is(testing_groups(),'[]'::jsonb,'ambiguous admin club fails closed');
select pg_temp.actor('othergroup');
select throws_ok($$select testing_sheet(pg_temp.k('session'))$$,'42501','forbidden','same club different group not enough');
select throws_ok($$select testing_history(pg_temp.u('one'))$$,'42501','forbidden','coach cannot open outside profile');
select pg_temp.actor('trainer');
select is(testing_save(pg_temp.k('later'),0,jsonb_build_array(pg_temp.mark('one','12'),pg_temp.mark('two'),pg_temp.mark('three'))),1,'draft before transfer');
reset role;
update public.players set group_id=pg_temp.u('g2') where id=pg_temp.u('one');
set local role authenticated;
select pg_temp.actor('trainer');
select throws_ok($$select testing_save(pg_temp.k('later'),0,jsonb_build_array(pg_temp.mark('one','12'),pg_temp.mark('two'),pg_temp.mark('three')))$$,'40001','stale revision','roster changed after transfer');
select pg_temp.actor('trainer');
select ok(not exists(select from jsonb_array_elements(testing_sheet(pg_temp.k('later'))->'rows')r where r->>'player_id'=pg_temp.u('one')::text),'old coach cannot see transferred child in a draft');
select throws_ok($$select testing_publish(pg_temp.k('later'),1)$$,'42501','admin required','old coach cannot publish invisible measurement');
select throws_ok($$select testing_history(pg_temp.u('one'))$$,'42501','forbidden','old coach cannot access personal history');
select pg_temp.actor('admin');
select lives_ok($$select testing_publish(pg_temp.k('later'),1)$$,'same club admin may complete transfer-era sheet');
select pg_temp.actor('parent');
select is(jsonb_array_length(testing_history(pg_temp.u('one'))),3,'parent retains personal history after internal transfer');
reset role;
update public.player_guardians set consent_revoked_at=now() where player_id=pg_temp.u('one') and user_id=pg_temp.u('parent');
set local role authenticated;
select pg_temp.actor('parent');
select throws_ok($$select testing_history(pg_temp.u('one'))$$,'42501','forbidden','revocation immediately hides personal history');
select pg_temp.actor('child');
select throws_ok($$select testing_history(pg_temp.u('one'))$$,'42501','forbidden','child without an eligible guardian follows canonical self rule');
-- New consent model may re-grant despite an older legacy revocation. The link must still exist.
reset role;
select set_config('request.jwt.claims','',true);
insert into public.club_settings(club_id,key,scope,value) values(pg_temp.u('A'),'consent.mode','','all');
insert into public.consent_doc_versions(id,consent_type,version,effective_from)
  values(pg_temp.u('dp-version'),'data_processing','1240-test-version',now()-interval '1 minute');
set local role authenticated;
select pg_temp.actor('parent');
select throws_ok($$select testing_history(pg_temp.u('one'))$$,'42501','forbidden','no current data-processing consent yet');
select public.accept_consent(pg_temp.u('one'),'data_processing',pg_temp.u('dp-version'));
select is(jsonb_array_length(testing_history(pg_temp.u('one'))),3,'latest valid consent with intact link restores parent history despite old legacy field');
select pg_temp.actor('child');
select is(jsonb_array_length(testing_history(pg_temp.u('one'))),3,'restored consent also reopens personal self history');
select pg_temp.actor('parent');
select public.revoke_parent_consent(pg_temp.u('one'),'data_processing');
select throws_ok($$select testing_history(pg_temp.u('one'))$$,'42501','forbidden','new consent withdrawal closes history again');
select ok(not has_table_privilege('authenticated','public.testing_rows','select') and not has_table_privilege('authenticated','public.testing_sheets','update'),'no direct row/table mutation or draft reads');
select ok(not has_function_privilege('anon','public.testing_history(uuid)','execute') and not has_function_privilege('authenticated','public.testing_staff_row(uuid,uuid)','execute'),'anonymous/private RPCs closed');
-- Т3: дата ведомости по поясу клуба группы
reset role;
insert into public.club_profile(club_id,title,bot_username,invite_code,time_zone) values
  (pg_temp.u('A'),'A','bot0463a','inv-0463-a','Asia/Kamchatka'),(pg_temp.u('B'),'B','bot0463b','inv-0463-b','America/Los_Angeles');
insert into public.users(id,telegram_id,club_id) values(pg_temp.u('noclub'),88100,null);
insert into public.coach_groups(user_id,group_id) values(pg_temp.u('noclub'),pg_temp.u('g'));
set local role authenticated;
select pg_temp.actor('trainer');
select lives_ok($$select testing_open(pg_temp.u('g'),pg_temp.k('variant'),(now() at time zone 'Asia/Kamchatka')::date)$$,'[public.testing_open(uuid,uuid,date)] direct');
select throws_ok($$select testing_open(pg_temp.u('g'),pg_temp.k('variant'),(now() at time zone 'Asia/Kamchatka')::date+1)$$,'22023','invalid date','Т3: завтра по Камчатке нельзя');
select pg_temp.actor('foreigner');
insert into testing_keys values('b',testing_create_definition(pg_temp.u('g3'),'B test','m',null));
select lives_ok($$select testing_open(pg_temp.u('g3'),pg_temp.k('b'),(now() at time zone 'America/Los_Angeles')::date)$$,'Т3: сегодня по Лос-Анджелесу можно');
select throws_ok($$select testing_open(pg_temp.u('g3'),pg_temp.k('b'),(now() at time zone 'America/Los_Angeles')::date+1)$$,'22023','invalid date','Т3: завтра по Лос-Анджелесу нельзя');
-- Т4: тренер без клуба при двух клубах
select pg_temp.actor('noclub');
select is(testing_groups(),'[]'::jsonb,'Т4: аккаунт без клуба групп не видит');
select throws_ok($$select testing_catalog(pg_temp.u('g'))$$,'42501','forbidden','Т4: и каталог закрыт');
-- Вызов каждой функции напрямую и из чужого клуба
select pg_temp.actor('trainer');
select is(testing_groups()->0->>'name','g','[public.testing_groups()] direct');
select is(jsonb_array_length(testing_catalog(pg_temp.u('g'))->'definitions'),3,'[public.testing_catalog(uuid)] direct');
select is(testing_create_definition(pg_temp.u('g'),'My drill','touches','one attempt'),pg_temp.k('count'),'[public.testing_create_definition(uuid,text,text,text)] direct');
select is(testing_sheet(pg_temp.k('timed'))->>'published','true','[public.testing_sheet(uuid)] direct');
insert into testing_keys values('direct',testing_open(pg_temp.u('g'),pg_temp.k('variant'),public.tbilisi_day(now())-5));
select is(testing_save(pg_temp.k('direct'),0,(select jsonb_agg(pg_temp.mark(p.key,'7')) from (values('one'),('two'),('three')) p(key)
  where pg_temp.u(p.key)::text in (select r->>'player_id' from jsonb_array_elements(testing_sheet(pg_temp.k('direct'))->'rows') r))),1,'[public.testing_save(uuid,integer,jsonb)] direct');
select pg_temp.actor('admin');
select lives_ok($$select testing_publish(pg_temp.k('direct'),1)$$,'[public.testing_publish(uuid,integer)] direct');
select ok(jsonb_array_length(testing_history(pg_temp.u('two')))>0,'[public.testing_history(uuid)] direct');
select pg_temp.actor('foreigner');
select is((select jsonb_agg(x->'name') from jsonb_array_elements(testing_groups()) x),'["g3"]'::jsonb,'[public.testing_groups()] cross-club');
select throws_ok($$select testing_catalog(pg_temp.u('g'))$$,'42501','forbidden','[public.testing_catalog(uuid)] cross-club');
select throws_ok($$select testing_create_definition(pg_temp.u('g'),'X','m',null)$$,'42501','forbidden','[public.testing_create_definition(uuid,text,text,text)] cross-club');
select throws_ok($$select testing_open(pg_temp.u('g'),pg_temp.k('count'),public.tbilisi_day(now())-3)$$,'42501','forbidden','[public.testing_open(uuid,uuid,date)] cross-club');
select throws_ok($$select testing_sheet(pg_temp.k('session'))$$,'42501','forbidden','[public.testing_sheet(uuid)] cross-club');
select throws_ok($$select testing_save(pg_temp.k('session'),0,'[]')$$,'42501','forbidden','[public.testing_save(uuid,integer,jsonb)] cross-club');
select throws_ok($$select testing_publish(pg_temp.k('session'),0)$$,'42501','forbidden','[public.testing_publish(uuid,integer)] cross-club');
select throws_ok($$select testing_history(pg_temp.u('two'))$$,'42501','forbidden','[public.testing_history(uuid)] cross-club');
select throws_ok('select * from public.testing_definitions','42501',null,'[public.testing_definitions] rls');
select throws_ok('select * from public.testing_sheets','42501',null,'[public.testing_sheets] rls');
select throws_ok('select * from public.testing_rows','42501',null,'[public.testing_rows] rls');
reset role;
select throws_ok($$insert into public.testing_definitions(club_id,name,unit) values(pg_temp.u('A'),'','m')$$,'23514',null,'[public.testing_definitions] constraint');
select throws_ok($$insert into public.testing_sheets(group_id,definition_id,test_date) select group_id,definition_id,test_date from public.testing_sheets where id=pg_temp.k('session')$$,'23505',null,'[public.testing_sheets] constraint');
select throws_ok($$insert into public.testing_rows(sheet_id,player_id,value,skipped) values(pg_temp.k('timed'),pg_temp.u('oldgroup'),1,true)$$,'23514',null,'[public.testing_rows] constraint');
select ok(not exists(select from pg_proc p, unnest(array['anon','service_role']) r where p.pronamespace='public'::regnamespace and p.proname like 'testing\_%' and has_function_privilege(r,p.oid,'execute')),'О1: anon и service_role функции закрыты');
select ok(not exists(select from unnest(array['testing_definitions','testing_sheets','testing_rows']) t, unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r,'public.'||t,'select,insert,update,delete')),'О1: прямого доступа к таблицам нет');
select * from finish();
rollback;
