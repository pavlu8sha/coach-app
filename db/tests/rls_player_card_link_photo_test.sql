-- pgTAP: фото ребенка в публичной ссылке на карточку только по настройке родителя (миграция 0389).
begin;
create extension if not exists pgtap;
select plan(21);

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
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values (tx(21), 9021, 'Р21', false, tx(1), null), (tx(22), 9022, 'Р22', false, tx(1), null);
insert into players (id, club_id, group_id, full_name, birth_date) values (tx(31), tx(1), tx(2), 'Синтетик Альфа', '2016-05-05');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (tx(31), tx(21), 'lawyer-2026-11-v1', now()), (tx(31), tx(22), 'lawyer-2026-11-v1', now());
update player_profiles set first_name = 'Альфа' where player_id = tx(31);
insert into player_photos (player_id, image, size_bytes) values (tx(31), '\xffd8ffe000104a464946'::bytea, 10);

select as_user(tx(21));
select set_config('pc.tok', player_card_link_create(tx(31), '{"first_name": true}'), true);
select is(player_card_link_get(tx(31)) -> 'fields' ->> 'photo', 'false', 'по умолчанию фото выключено');
select as_anon();
select is(public_card_photo(current_setting('pc.tok')), null, 'гость не видит фото, пока родитель не включил');

select as_user(tx(21));
select lives_ok($$select player_card_link_set(tx(31), '{"first_name": true, "photo": true}')$$, 'родитель включает фото');
select is(player_card_link_get(tx(31)) -> 'fields' ->> 'photo', 'true', 'родитель видит фото включенным');
select as_anon();
select is(public_card_photo(current_setting('pc.tok')), '/9j/4AAQSkZJRg==', 'гость получает фото после включения');
select is(public_player_card(current_setting('pc.tok')) ->> 'first_name', 'Альфа', 'остальные поля на месте');
select throws_ok($$select * from player_photos$$, '42501', null, 'таблица фото гостю по-прежнему закрыта');

select as_user(tx(21));
select lives_ok($$select player_card_link_set(tx(31), '{"photo": true}')$$, 'одного фото достаточно для ссылки');
select lives_ok($$select player_card_link_set(tx(31), '{"first_name": true, "photo": false}')$$, 'родитель выключает фото');
select as_anon();
select is(public_card_photo(current_setting('pc.tok')), null, 'после выключения гость фото не видит');
select is(public_card_photo(v), null, 'неизвестная ссылка: фото нет') from unnest(array['', repeat('0', 64)]) v;

-- Фото включил первый родитель и отозвал согласие: у второго согласие есть, карточка открывается, фото нет.
select as_user(tx(21));
select player_card_link_set(tx(31), '{"first_name": true, "photo": true}');
select revoke_consent(tx(31));
select as_anon();
select isnt(public_player_card(current_setting('pc.tok')), null, 'карточка открыта: согласие второго родителя действует');
select is(public_card_photo(current_setting('pc.tok')), null, 'отзыв согласия включившим фото родителем прячет фото');
select as_user(tx(22));
select is(player_card_link_get(tx(31)) -> 'fields' ->> 'photo', 'false', 'второй родитель видит фото выключенным');
select player_card_link_set(tx(31), '{"first_name": true, "photo": true}');
select as_anon();
select is(public_card_photo(current_setting('pc.tok')), '/9j/4AAQSkZJRg==', 'второй родитель включил фото сам: гость его видит');

-- Ссылка с включенным фото перестает отдавать его, когда сама карточка закрыта.
select as_user(tx(22));
select player_card_link_set(tx(31), '{"first_name": true, "photo": true}');
reset role;
update players set status = 'inactive' where id = tx(31);
select as_anon();
select is(public_card_photo(current_setting('pc.tok')), null, 'игрок не активен: фото нет');
reset role;
update players set status = 'active' where id = tx(31);
update player_card_links set revoked_at = now() where player_id = tx(31);
select as_anon();
select is(public_card_photo(current_setting('pc.tok')), null, 'ссылка отключена: фото нет');
reset role;
select ok(has_function_privilege('anon', 'public.public_card_photo(text)', 'execute') and not has_function_privilege('service_role', 'public.public_card_photo(text)', 'execute'), 'права: гость читает, лишнее право снято');
select ok((select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = to_regprocedure('public.public_card_photo(text)')), 'путь поиска закрыт');
select ok(public_player_card is not null, 'public_player_card не пересоздается: название клуба из 0387 на месте') from (select prosrc like '%0387%' or null as public_player_card from pg_proc where oid = to_regprocedure('public.public_player_card(text)')) x;

select * from finish();
rollback;
