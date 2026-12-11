-- pgTAP: разделение полного имени на имя и фамилию (db/ops/split-full-name-2026.sql и откат). Условия: docs/acceptance/split-full-name-2026-12-11.md.
begin;
create extension if not exists pgtap;
select plan(29);

create function tx(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid
$$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values (tx(2), 9301, 'Админ', true);
insert into groups (id, club_id, name) values (tx(10), tx(1), 'U9-A');
insert into players (id, club_id, group_id, full_name, status) values
  (tx(101), tx(1), tx(10), 'Kizin Roman', 'active'),
  (tx(102), tx(1), tx(10), 'Podilchuk George', 'active'),
  (tx(103), tx(1), tx(10), 'Broytman-Parfenov Mika', 'active'),
  (tx(104), tx(1), tx(10), 'Gabriel', 'active'),
  (tx(105), tx(1), tx(10), 'Daniel van Rhoon', 'active'),
  (tx(106), tx(1), tx(10), 'Imanuel Charles McLure', 'active'),
  (tx(107), tx(1), tx(10), 'Makhmad Ogly Reval', 'active'),
  (tx(108), tx(1), tx(10), 'Half Filled', 'active');

-- Вручную (в приложении, от администратора): Kizin заполнен полностью (совпадает с правилом), у Half только фамилия.
select as_user(tx(2));
update player_profiles set first_name = 'Roman', last_name = 'Kizin' where player_id = tx(101);
update player_profiles set last_name = 'Half' where player_id = tx(108);
reset role;
select set_config('request.jwt.claims', '{}', true);

\set body `cat db/ops/split-full-name-2026.sql | awk '/^-- Сверка/{exit} {print}'`
\set rollback `sed "s/'2026-12-11 12:30+00'/'-infinity'/" db/ops/rollback-split-full-name-2026.sql`

create function prof(n int) returns text language sql stable as $$
  select coalesce(last_name, '∅') || '|' || coalesce(first_name, '∅') from player_profiles where player_id = tx(n)
$$;
create function fn(n int) returns text language sql stable as $$ select full_name from players where id = tx(n) $$;

-- Р8: предпросмотр читает и ничего не пишет.
select is((select count(*)::int from player_profile_history), 3, 'П: до предпросмотра три строки истории (Kizin и Half от администратора)');
\o /dev/null
\i db/ops/readonly-split-full-name-2026.sql
\o
select is((select count(*)::int from player_profile_history), 3, 'Р8: предпросмотр ничего не записал');
select is(prof(102), '∅|∅', 'Р8: предпросмотр не изменил профиль');

-- Р4/Р6: имя из трёх слов не из списка останавливает скрипт без записи.
insert into players (id, club_id, group_id, full_name, status) values (tx(109), tx(1), tx(10), 'Foo Bar Baz', 'active');
select throws_like(:'body', 'разделение имён остановлено, ничего не записано:%Foo Bar Baz%', 'Р4: три слова не из списка останавливают скрипт');
select is(prof(102), '∅|∅', 'Р4: при остановке ничего не записано');
delete from players where id = tx(109);

-- Р6: новое полное имя совпало бы с другим игроком.
insert into players (id, club_id, group_id, full_name, status) values (tx(110), tx(1), tx(10), 'van Rhoon Daniel', 'active');
select throws_like(:'body', 'разделение имён остановлено, ничего не записано:%van Rhoon Daniel%', 'Р6: совпадение нового полного имени с другим игроком останавливает скрипт');
select is(prof(105), '∅|∅', 'Р6: при остановке ничего не записано');
delete from players where id = tx(110);

-- Р6: два клуба.
insert into clubs (id, name) values (tx(3), 'Второй клуб');
select throws_like(:'body', 'ожидался ровно один клуб%', 'Р6: два клуба останавливают скрипт');
delete from clubs where id = tx(3);

-- Запись.
select lives_ok(:'body', 'скрипт выполняется');
select is(prof(102), 'Podilchuk|George', 'Р2: два слова: фамилия + имя');
select is(prof(103), 'Broytman-Parfenov|Mika', 'Р2: дефис остаётся внутри фамилии');
select is(prof(104), '∅|Gabriel', 'Р3: одно слово только в имя');
select is(prof(105), 'van Rhoon|Daniel', 'Р4: Daniel van Rhoon');
select is(prof(106), 'Charles McLure|Imanuel', 'Р4: Imanuel Charles McLure');
select is(prof(107), 'Ogly Reval|Makhmad', 'Р4: Makhmad Ogly Reval');
select is(prof(101), 'Kizin|Roman', 'Р1: заполненный вручную не изменён');
select is(prof(108), 'Half|∅', 'Р1: частично заполненный не изменён');
select is(fn(102), 'Podilchuk George', 'Р5: full_name двухсловного не изменился');
select is(fn(103), 'Broytman-Parfenov Mika', 'Р5: full_name с дефисом не изменился');
select is(fn(104), 'Gabriel', 'Р3: full_name одного слова не изменился');
select is(fn(105), 'van Rhoon Daniel', 'Р5: full_name из списка собран как «Фамилия Имя»');
select is(fn(107), 'Ogly Reval Makhmad', 'Р5: full_name Makhmad собран как «Фамилия Имя»');
select is((select count(*)::int from player_profile_history where changed_by is null and field in ('first_name', 'last_name')), 11, 'Р10: история без автора: 5 игроков × имя и фамилия и Gabriel (11)');

-- Р7: повторный запуск ничего не меняет.
select lives_ok(:'body', 'Р7: повторный запуск проходит');
select is((select count(*)::int from player_profile_history where changed_by is null and field in ('first_name', 'last_name')), 11, 'Р7: повторный запуск не добавил истории');

-- Р9: откат возвращает записанное скриптом и full_name, не трогает ручное.
select lives_ok(:'rollback', 'Р9: откат выполняется');
select is(prof(102) || ' ' || prof(103) || ' ' || prof(104) || ' ' || prof(105), '∅|∅ ∅|∅ ∅|∅ ∅|∅', 'Р9: колонки очищены');
select is(fn(105) || ' / ' || fn(106) || ' / ' || fn(107), 'Daniel van Rhoon / Imanuel Charles McLure / Makhmad Ogly Reval', 'Р9: full_name трёх возвращён');
select is(prof(101) || ' ' || prof(108), 'Kizin|Roman Half|∅', 'Р9: ручное (Kizin, Half) не тронуто откатом');
select * from finish();
rollback;
