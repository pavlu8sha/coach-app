-- #828 (0374): гость (anon) читает фото клуба, но не меняет их.
begin;
create extension if not exists pgtap;
select plan(6);

insert into club_photos (key, data) values ('camp-hero', 'data:image/jpeg;base64,AAAA')
  on conflict (key) do update set data = excluded.data;

set local role anon;
select is((select count(*)::int from club_photos where key = 'camp-hero'), 1, 'anon видит замену фото клуба');
select is((select data from club_photos where key = 'camp-hero'), 'data:image/jpeg;base64,AAAA', 'anon получает данные фото');
select throws_ok($$insert into club_photos (key, data) values ('camp-snow', 'data:image/jpeg;base64,BBBB')$$, '42501', null, 'anon не добавляет фото');
select throws_ok($$delete from club_photos where key = 'camp-hero'$$, '42501', null, 'anon не удаляет фото');
reset role;

select ok(not has_function_privilege('anon', 'public.club_photo_set(text,text)', 'execute'), 'anon не вызывает club_photo_set');
select ok(not has_function_privilege('anon', 'public.club_photo_clear(text)', 'execute'), 'anon не вызывает club_photo_clear');

select * from finish();
rollback;
