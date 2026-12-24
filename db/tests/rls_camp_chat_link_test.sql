-- 0443 (#989): ссылка на чат сбора. Условия Ч1-Ч8: docs/CAMP_CHAT_LINK_ACCEPTANCE.md. Все данные вымышлены, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('989/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
insert into clubs (id, name) values (pg_temp.id('club'), 'Тестовый клуб'), (pg_temp.id('other'), 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id)
select pg_temp.id(k), 98900000 + n, k, adm, pg_temp.id(cl) from (values
  (1, 'admin', true, 'club'), (2, 'admin2', true, 'other'), (3, 'mom', false, 'club'), (4, 'free', false, 'club'), (5, 'left', false, 'club'),
  (6, 'guest', false, 'club'), (7, 'coach', false, 'club'), (8, 'local', false, 'club'), (9, 'local2', false, 'club'), (10, 'revoked', false, 'club'), (11, 'foreign', false, 'other')) v(n, k, adm, cl);
insert into location_admins (user_id, location) values (pg_temp.id('local'), 'Место А'), (pg_temp.id('local2'), 'Место Б');
insert into players (id, club_id, full_name, status) select pg_temp.id('kid-' || k), pg_temp.id('club'), k, 'active' from unnest(array['mom', 'free', 'left', 'revoked']) k;
insert into players (id, club_id, full_name, status) values (pg_temp.id('kid-foreign'), pg_temp.id('other'), 'foreign', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) select pg_temp.id('kid-' || k), pg_temp.id(k), 'test', now() from unnest(array['mom', 'free', 'left', 'revoked', 'foreign']) k;
insert into camps (id, club_id, name, location, starts_on, ends_on) values
  (pg_temp.id('camp'), pg_temp.id('club'), 'Сбор', 'Место А', '2099-01-03', '2099-01-10'),
  (pg_temp.id('camp2'), pg_temp.id('club'), 'Второй сбор', 'Место А', '2099-02-03', '2099-02-10'),
  (pg_temp.id('camp-other'), pg_temp.id('other'), 'Чужой сбор', 'Место А', '2099-01-03', '2099-01-10');
insert into camp_participants (id, camp_id, player_id, amount, status) select pg_temp.id('part-' || k), pg_temp.id('camp'), pg_temp.id('kid-' || k), 100, s
  from (values ('mom', 'registered'), ('left', 'cancelled'), ('revoked', 'registered')) v(k, s);
insert into camp_participants (id, camp_id, guest_name, owner_user_id, amount, status) values (pg_temp.id('part-guest'), pg_temp.id('camp'), 'Гость', pg_temp.id('guest'), 100, 'registered');
insert into camp_participants (camp_id, player_id, amount, status) values (pg_temp.id('camp-other'), pg_temp.id('kid-foreign'), 100, 'registered');
update player_guardians set consent_revoked_at = now() where user_id = pg_temp.id('revoked');
create temp table before_ as select id, status, amount, tariff_id, comment from camp_participants;

-- Ч1, Ч2: задает администратор
select pg_temp.actor('admin');
select is(camp_chat_get(pg_temp.id('camp')), null, 'Ч6. пока ссылки нет, ответ пустой');
create temp table camps (junk int); create temp table camp_chats (junk int);
select is(public.camp_chat_set(pg_temp.id('camp'), '  https://t.me/+abc  '), 'https://t.me/+abc', '[public.camp_chat_set(uuid,text)] direct');
select is(public.camp_chat_get(pg_temp.id('camp')), 'https://t.me/+abc', 'временные таблицы с теми же именами не подменяют настоящие');
drop table pg_temp.camps, pg_temp.camp_chats;
select is(camp_chat_get(pg_temp.id('camp2')), null, 'Ч1. у другого сбора своя ссылка');
select throws_ok(format('select camp_chat_set(pg_temp.id(''camp''), %L)', u), '22023', 'bad chat url', 'Ч2. не принимается: ' || left(u, 30))
  from unnest(array['http://t.me/x', 't.me/x', 'javascript:alert(1)', 'https://t.me/a b', 'https://', 'https://t.me/' || repeat('x', 300)]) u;
select throws_ok($$select camp_chat_set(pg_temp.id('нет'), 'https://t.me/x')$$, 'P0002', 'camp not found', 'несуществующий сбор');
select is(camp_chat_get(pg_temp.id('camp')), 'https://t.me/+abc', 'после отказов прежняя ссылка на месте');

-- Ч3, Ч4: кто видит
select pg_temp.actor('mom');
select is(camp_chat_get(pg_temp.id('camp')), 'https://t.me/+abc', '[public.camp_chat_get(uuid)] direct');
select throws_ok($$select camp_chat_get(pg_temp.id('camp2'))$$, '42501', 'forbidden', 'Ч3. запись на один сбор не открывает ссылку другого');
select pg_temp.actor('guest');
select is(camp_chat_get(pg_temp.id('camp')), 'https://t.me/+abc', 'Ч3. своя подтвержденная гостевая заявка');
select pg_temp.actor('local');
select is(camp_chat_get(pg_temp.id('camp')), 'https://t.me/+abc', 'администратор локации сбора видит');
create temp table denied as select k from unnest(array['free', 'left', 'revoked', 'coach', 'local2', 'foreign', 'admin2', 'nobody']) k;
create function pg_temp.try_(k text, q text) returns text language plpgsql as $$ begin
  perform pg_temp.actor(k); execute q; return 'открыто'; exception when others then return sqlstate; end $$;
reset role; grant select on denied to authenticated;
select is(pg_temp.try_(k, $$select public.camp_chat_get(pg_temp.id('camp'))$$), '42501', 'Ч3, Ч4. не видит: ' || k) from denied;
reset role;
select is(pg_temp.try_(k, $$select public.camp_chat_set(pg_temp.id('camp'), 'https://t.me/evil')$$), '42501', 'Ч1. не меняет: ' || k)
  from (select k from denied union all values ('mom'), ('guest'), ('local')) x;
reset role;
select pg_temp.actor('admin2');
select throws_ok($$select camp_chat_get(pg_temp.id('camp'))$$, '42501', 'forbidden', '[public.camp_chat_get(uuid)] cross-club');
select throws_ok($$select camp_chat_set(pg_temp.id('camp'), 'https://t.me/evil')$$, '42501', 'forbidden', '[public.camp_chat_set(uuid,text)] cross-club');
select pg_temp.actor('mom');
select throws_ok('select * from public.camp_chats', '42501', null, '[public.camp_chats] rls');
select throws_ok($$insert into public.camp_chats (camp_id, url) values (pg_temp.id('camp2'), 'https://t.me/x')$$, '42501', null, 'прямой записи в таблицу нет');
select ok(not has_function_privilege('anon', 'public.camp_chat_get(uuid)', 'execute') and not has_function_privilege('anon', 'public.camp_chat_set(uuid,text)', 'execute'), 'без входа функции закрыты');
select ok((select row_to_json(c)::text from public.camps c where id = pg_temp.id('camp')) not like '%t.me%', 'Ч4. в строке сбора ссылки нет');

-- Ч3: доступ пропадает вместе с записью
reset role;
update camp_participants set status = 'cancelled' where id = pg_temp.id('part-mom');
select is(pg_temp.try_('mom', $$select public.camp_chat_get(pg_temp.id('camp'))$$), '42501', 'Ч3. после отмены записи ссылка не выдается');
reset role;
update camp_participants set status = 'registered' where id = pg_temp.id('part-mom');

-- Ч8 и правка
select throws_ok($$insert into public.camp_chats (camp_id, url) values (pg_temp.id('camp2'), 'http://t.me/x')$$, '23514', null, '[public.camp_chats] constraint');
select is((select updated_by from camp_chats where camp_id = pg_temp.id('camp')), pg_temp.id('admin'), 'кто менял, записано');
update camp_chats set updated_at = '2020-01-01' where camp_id = pg_temp.id('camp');
select pg_temp.actor('admin');
select is(camp_chat_set(pg_temp.id('camp'), 'https://t.me/+abc'), 'https://t.me/+abc', 'повтор той же ссылки проходит');
reset role;
select is((select updated_at from camp_chats where camp_id = pg_temp.id('camp')), '2020-01-01'::timestamptz, 'повтор ничего не переписывает');
select pg_temp.actor('admin');
select is(camp_chat_set(pg_temp.id('camp'), 'https://chat.whatsapp.com/xyz'), 'https://chat.whatsapp.com/xyz', 'Ч1. ссылка заменяется');
select is(camp_chat_set(pg_temp.id('camp'), '  '), null, 'Ч1. пусто убирает ссылку');
select is(camp_chat_set(pg_temp.id('camp'), null), null, 'убрать второй раз можно без ошибки');
select is(camp_chat_get(pg_temp.id('camp')), null, 'ссылки больше нет');
reset role;
select is((select count(*)::int from camp_chats), 0, 'строка удалена');
select is((select count(*)::int from (select id, status, amount, tariff_id, comment from camp_participants except select * from before_) x), 0, 'Ч8. записи, статусы и суммы не изменились');
select * from finish();
rollback;
