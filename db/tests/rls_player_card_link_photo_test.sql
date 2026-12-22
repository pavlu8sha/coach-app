-- pgTAP: фото ребенка в публичной ссылке на карточку только по настройке родителя (миграция 0389).
begin;
create extension if not exists pgtap;
select plan(10);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U10-A');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values (tx(21), 9021, 'Р21', false, tx(1), null);
insert into players (id, club_id, group_id, full_name, birth_date) values (tx(31), tx(1), tx(2), 'Синтетик Альфа', '2016-05-05');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (tx(31), tx(21), 'lawyer-2026-11-v1', now());
update player_profiles set first_name = 'Альфа' where player_id = tx(31);
insert into player_photos (player_id, image, size_bytes) values (tx(31), '\xffd8ffe000104a464946'::bytea, 10);

select as_user(tx(21));
select set_config('pc.tok', player_card_link_create(tx(31), '{"first_name": true}'), true);
select is(player_card_link_get(tx(31)) -> 'fields' ->> 'photo', 'false', 'по умолчанию фото выключено');
select as_anon();
select is(public_player_card(current_setting('pc.tok')) ? 'photo', false, 'гость не видит фото, пока родитель не включил');

select as_user(tx(21));
select lives_ok($$select player_card_link_set(tx(31), '{"first_name": true, "photo": true}')$$, 'родитель включает фото');
select is(player_card_link_get(tx(31)) -> 'fields' ->> 'photo', 'true', 'родитель видит фото включенным');
select as_anon();
select is(public_player_card(current_setting('pc.tok')) ->> 'photo', '/9j/4AAQSkZJRg==', 'гость получает фото после включения');
select is(public_player_card(current_setting('pc.tok')) ->> 'first_name', 'Альфа', 'остальные поля на месте');
select throws_ok($$select * from player_photos$$, '42501', null, 'таблица фото гостю по-прежнему закрыта');

select as_user(tx(21));
select lives_ok($$select player_card_link_set(tx(31), '{"photo": true}')$$, 'одного фото достаточно для ссылки');
select lives_ok($$select player_card_link_set(tx(31), '{"first_name": true, "photo": false}')$$, 'родитель выключает фото');
select as_anon();
select is(public_player_card(current_setting('pc.tok')) ? 'photo', false, 'после выключения гость фото не видит');

reset role;
select * from finish();
rollback;
