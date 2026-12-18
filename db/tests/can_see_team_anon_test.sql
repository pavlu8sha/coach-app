-- #1208. Replay the direct default grant that survived REVOKE FROM PUBLIC.
begin;
create extension if not exists pgtap;
select plan(6);
grant execute on function public.can_see_team(uuid,text) to anon;
select ok(has_function_privilege('anon','public.can_see_team(uuid,text)','execute'), 'fixture grants anon directly');
savepoint before_revoke;
\i db/migrations/0341_can_see_team_anon.sql
rollback to before_revoke;
select ok(has_function_privilege('anon','public.can_see_team(uuid,text)','execute'), 'rollback restores the prior ACL');
\i db/migrations/0341_can_see_team_anon.sql
\i db/migrations/0341_can_see_team_anon.sql
select ok(not has_function_privilege('anon','public.can_see_team(uuid,text)','execute'), 'anon denied after replay');
select ok(has_function_privilege('authenticated','public.can_see_team(uuid,text)','execute'), 'authenticated retained');
set local role anon;
select throws_ok($$select public.can_see_team(null,'U9')$$, '42501', null, 'guest cannot call predicate directly');
reset role;
set local role authenticated;
select lives_ok($$select public.can_see_team(null,'U9')$$, 'authenticated can still call predicate');
reset role;
select * from finish();
rollback;
