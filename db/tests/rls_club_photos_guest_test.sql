-- #828 (0388): гость (anon) читает фото клуба с ботом kicksapp, но не других клубов и не меняет их.
begin;
create extension if not exists pgtap;
select plan(12);

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('03880000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
insert into clubs (id, name) values (pg_temp.uid(1), 'Клуб А'), (pg_temp.uid(2), 'Клуб Б'), (pg_temp.uid(3), 'Без паспорта');
insert into club_profile (club_id, title, bot_username, branches) values
  (pg_temp.uid(1), 'Клуб А', 'kicksapp', '[]'), (pg_temp.uid(2), 'Клуб Б', 'other_test_bot', '[]');
insert into club_photos (club_id, key, data) values
  (pg_temp.uid(1), 'camp-hero', 'data:image/jpeg;base64,AAAA'),
  (pg_temp.uid(2), 'camp-hero', 'data:image/jpeg;base64,BBBB'),
  (pg_temp.uid(3), 'camp-hero', 'data:image/jpeg;base64,CCCC');

set local role anon;
select is((select data from club_photos where club_id = pg_temp.uid(1)), 'data:image/jpeg;base64,AAAA', 'гость получает замену фото Kickstart');
select is((select count(*)::int from club_photos where club_id = pg_temp.uid(2)), 0, 'фото другого клуба гостю не видны');
select is((select count(*)::int from club_photos where club_id = pg_temp.uid(3)), 0, 'фото клуба без паспорта гостю не видны');
select throws_ok($$insert into club_photos (club_id, key, data) values (pg_temp.uid(1), 'camp-snow', 'data:image/jpeg;base64,DDDD')$$, '42501', null, 'гость не добавляет фото');
select throws_ok($$update club_photos set data = 'x'$$, '42501', null, 'гость не меняет фото');
select throws_ok($$delete from club_photos where key = 'camp-hero'$$, '42501', null, 'гость не удаляет фото');
select throws_ok($$select * from club_profile$$, '42501', null, 'паспорт клуба гостю закрыт');
reset role;

select ok(not has_function_privilege('anon', 'public.club_photo_set(text,text)', 'execute'), 'гость не вызывает club_photo_set');
select ok(not has_function_privilege('anon', 'public.club_photo_clear(text)', 'execute'), 'гость не вызывает club_photo_clear');
select ok(has_function_privilege('anon', 'public.club_photos_guest_ok(uuid)', 'execute'), 'проверка клуба доступна гостю');
select ok(not has_function_privilege('authenticated', 'public.club_photos_guest_ok(uuid)', 'execute')
  and not has_function_privilege('service_role', 'public.club_photos_guest_ok(uuid)', 'execute'), 'лишние права с проверки клуба сняты');
select ok((select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = to_regprocedure('public.club_photos_guest_ok(uuid)')), 'путь поиска закрыт');

select * from finish();
rollback;
