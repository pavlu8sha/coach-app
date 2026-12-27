-- pgTAP: #1008, этап 3 (0477): признак «играет матчи» у группы. Условия: docs/acceptance/group-flags-1008.md.
begin;
create extension if not exists pgtap;
select plan(18);

create function pg_temp.uid(n int) returns uuid language sql immutable as $$ select ('a0477000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.act(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated')::text, true);
end $$;
insert into clubs (id, name) values (pg_temp.uid(1), 'Клуб 0477'), (pg_temp.uid(2), 'Чужой клуб 0477');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.uid(11), 477011, 'Админ', true, pg_temp.uid(1)),
  (pg_temp.uid(12), 477012, 'Тренер', false, pg_temp.uid(1)),
  (pg_temp.uid(13), 477013, 'Чужой админ', true, pg_temp.uid(2));
insert into groups (id, club_id, name, has_subscription) values
  (pg_temp.uid(31), pg_temp.uid(1), 'U9-A', true),
  (pg_temp.uid(32), pg_temp.uid(1), 'Isani', null);
insert into coach_groups (user_id, group_id) values (pg_temp.uid(12), pg_temp.uid(31));

select has_column('public', 'groups', 'plays_matches', 'у группы есть признак plays_matches');
select col_type_is('public', 'groups', 'plays_matches', 'boolean', 'признак логический');
select col_is_null('public', 'groups', 'plays_matches', '1: признак может быть пустым');
select col_hasnt_default('public', 'groups', 'plays_matches', '1: новая группа не получает признак молча');
select is((select count(*)::int from groups where club_id = pg_temp.uid(1) and plays_matches is null), 2, '1: признак пуст и у обычной группы, и у Isani');

update groups set plays_matches = false where id = pg_temp.uid(31);
select is((select has_subscription from groups where id = pg_temp.uid(31)), true, '2: участие в матчах не меняет абонемент');
update groups set has_subscription = false where id = pg_temp.uid(32);
select is((select plays_matches from groups where id = pg_temp.uid(32)), null, '2: абонемент не меняет участие в матчах');

select pg_temp.act(11);
select is(group_save(pg_temp.uid(31), 'Персональные', 'Зал', true), pg_temp.uid(31), '3: администратор переименовал группу');
select is((select name || '|' || plays_matches from groups where id = pg_temp.uid(31)), 'Персональные|false', '3: после переименования признак прежний');
select lives_ok($$select group_save(null, 'Вратарские 0477', null, true)$$, '1: администратор создал новую группу');
select is((select plays_matches from groups where name = 'Вратарские 0477' and club_id = pg_temp.uid(1)), null, '1: у новой группы признак пуст');
select throws_ok($$update groups set plays_matches = true where id = pg_temp.uid(31)$$, '42501', null, '4: прямая запись администратора отклонена');
reset role;
select is((select plays_matches from groups where id = pg_temp.uid(31)), false, '4: значение после отказа прежнее');

select pg_temp.act(12);
select is((select plays_matches from groups where id = pg_temp.uid(31)), false, '4: тренер читает признак');
reset role;
select pg_temp.act(13);
select is((select count(plays_matches)::int from groups where id = pg_temp.uid(31)), 0, '[public.groups] rls');
reset role;
grant select on groups to anon; -- как привилегии по умолчанию Supabase: отказ и тогда
do $$ begin perform set_config('request.jwt.claims', '{"role":"anon"}', true); end $$;
set local role anon;
select throws_ok($$select plays_matches from groups$$, '42501', null, '4: гость группы не читает');
select throws_ok($$insert into groups (club_id, name, plays_matches) values (pg_temp.uid(1), 'x', true)$$, '42501', null, '4: гость не пишет');
reset role;

select throws_ok($$insert into groups (club_id, name, plays_matches) values (pg_temp.uid(99), 'Без клуба', true)$$, '23503', null, '[public.groups] constraint');

select * from finish();
rollback;
