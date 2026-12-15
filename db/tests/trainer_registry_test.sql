-- #910. Работает через scripts/run-db-tests.sh, ошибка любого утверждения прерывает psql.
begin;
insert into clubs(id,name) values
 ('10000000-0000-0000-0000-000000000001','A'), ('10000000-0000-0000-0000-000000000002','B');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('20000000-0000-0000-0000-000000000001',910001,'Admin A',true,'10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002',910002,'Admin B',true,'10000000-0000-0000-0000-000000000002'),
 ('20000000-0000-0000-0000-000000000003',910003,'User A',false,'10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000004',910004,'Unknown',true,null);
insert into groups(id,club_id,name) values
 ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','U10'),
 ('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','U11'),
 ('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002','U12');

set local role authenticated;
do $$
declare
 a uuid := '20000000-0000-0000-0000-000000000001';
 b uuid := '20000000-0000-0000-0000-000000000002';
 u uuid := '20000000-0000-0000-0000-000000000003';
 g uuid := '30000000-0000-0000-0000-000000000001';
 h uuid := '30000000-0000-0000-0000-000000000002';
 other uuid := '30000000-0000-0000-0000-000000000003';
 t uuid := gen_random_uuid(); twin uuid := gen_random_uuid(); f regprocedure;
begin
 foreach f in array array['trainer_list(boolean)'::regprocedure,'trainer_account(text)'::regprocedure,
   'trainer_save(uuid,integer,text,uuid[])'::regprocedure,'trainer_set_status(uuid,integer,text)'::regprocedure,
   'trainer_link_user(uuid,integer,uuid)'::regprocedure] loop
   if has_function_privilege('anon',f,'execute') or has_function_privilege('service_role',f,'execute')
     or not has_function_privilege('authenticated',f,'execute')
     or not exists(select from pg_proc where oid=f and prosecdef and proconfig=array['search_path=""'])
     then raise exception 'grants/search_path %',f; end if;
 end loop;
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin perform 1 from trainers; raise exception 'direct read'; exception when insufficient_privilege then null; end;
 begin delete from trainer_groups; raise exception 'direct changes'; exception when insufficient_privilege then null; end;
 perform trainer_save(t,0,' Alex ',array[g,h]);
 if jsonb_array_length(trainer_list()->'groups')<>2 or jsonb_array_length(trainer_list()#>'{trainers,0,assignments}')<>2
    or trainer_list()#>>'{trainers,0,user_id}' is not null then raise exception 'creation'; end if;
 perform trainer_save(twin,0,'Alex','{}');
 begin perform trainer_save(t,0,'Alex','{}'); raise exception 'repeat'; exception when serialization_failure then null; end;
 begin perform trainer_save(t,1,'Bad',array[other]); raise exception 'club'; exception when invalid_parameter_value then null; end;
 if trainer_account('910002') is not null or trainer_account('910003')->>'id' is distinct from u::text then raise exception 'accounts'; end if;
 begin perform trainer_link_user(t,1,b); raise exception 'foreign account'; exception when invalid_parameter_value then null; end;
 perform trainer_link_user(t,1,u);
 begin perform trainer_link_user(twin,1,u); raise exception 'duplicate account'; exception when unique_violation then null; end;
 begin perform trainer_save(t,1,'stale','{}'); raise exception 'revision'; exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub',u::text,true);
 begin perform trainer_account('910003'); raise exception 'non-admin account'; exception when insufficient_privilege then null; end;
 begin perform trainer_link_user(t,2,null); raise exception 'non-admin link'; exception when insufficient_privilege then null; end;
 begin perform trainer_set_status(t,2,'inactive'); raise exception 'non-admin status'; exception when insufficient_privilege then null; end;
 if is_any_coach() then raise exception 'granted coach'; end if;
 begin perform trainer_list(); raise exception 'non-admin'; exception when insufficient_privilege then null; end;
 begin perform trainer_save(t,2,'self','{}'); raise exception 'self'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',b::text,true);
 if trainer_list(true)->'trainers'<>'[]'::jsonb then raise exception 'read other'; end if;
 begin perform trainer_set_status(t,2,'inactive'); raise exception 'foreign'; exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000004',true);
 begin perform trainer_list(); raise exception 'unknown club'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform trainer_save(t,2,'Alex A',array[g]);
 begin perform trainer_save(t,3,'Bad',array[g,h]); raise exception 'overlap'; exception when invalid_parameter_value then null; end;
 perform trainer_set_status(t,3,'inactive');
 if jsonb_array_length(trainer_list()->'trainers')<>1 or jsonb_array_length(trainer_list(true)->'trainers')<>2 then raise exception 'archive'; end if;
 begin perform trainer_save(t,4,'Bad',array[g]); raise exception 'inactive'; exception when serialization_failure then null; end;
 perform trainer_link_user(t,4,null);
 perform trainer_set_status(t,5,'active');
end $$;
reset role;
do $$ begin
 if (select count(*) from trainer_groups where valid_to=valid_from and ended_by is not null)<>2
    or exists(select from coach_groups where user_id='20000000-0000-0000-0000-000000000003')
    or not exists(select from trainers where display_name='Alex A' and revision=6 and user_id is null and status='active')
    then raise exception 'history or unexpected grant'; end if;
end $$;
select 'ok - #910 registry, isolation, history, versioning, roles';
rollback;
