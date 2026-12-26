-- pgTAP 0458 (#911): заметки тренеров об игроке. Условия: docs/acceptance/coach-profile-earnings-notes-911.md, М1–М9.
begin;
create extension if not exists pgtap;
select no_plan();
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0458-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
create or replace function pg_temp.bodies(g int default 21, p int default 41) returns text language sql as $$
  select coalesce(string_agg(v ->> 'body', '|' order by v ->> 'body'), '') from jsonb_array_elements(public.player_notes_list(pg_temp.u(g), pg_temp.u(p))) v $$;

insert into clubs (id, name) values (pg_temp.u(1), 'Клуб А458'), (pg_temp.u(2), 'Клуб Б458');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (pg_temp.u(11), 945801, 'Аккаунт 1', false, pg_temp.u(1), 'coach'), (pg_temp.u(12), 945802, 'Аккаунт 2', false, pg_temp.u(1), 'coach'),
  (pg_temp.u(13), 945803, 'Другая группа', false, pg_temp.u(1), 'coach'), (pg_temp.u(14), 945804, 'Админ', true, pg_temp.u(1), null),
  (pg_temp.u(15), 945805, 'Родитель', false, pg_temp.u(1), 'parent'), (pg_temp.u(16), 945806, 'Ребенок', false, pg_temp.u(1), 'child'), (pg_temp.u(17), 945807, 'Чужой', false, pg_temp.u(2), 'coach');
insert into groups (id, club_id, name) values (pg_temp.u(21), pg_temp.u(1), 'U10'), (pg_temp.u(22), pg_temp.u(1), 'U12'), (pg_temp.u(23), pg_temp.u(2), 'U10');
insert into coach_groups (user_id, group_id) values (pg_temp.u(11), pg_temp.u(21)), (pg_temp.u(12), pg_temp.u(21)), (pg_temp.u(13), pg_temp.u(22)), (pg_temp.u(13), pg_temp.u(21)), (pg_temp.u(16), pg_temp.u(21)), (pg_temp.u(17), pg_temp.u(23));
insert into trainers (id, club_id, user_id, display_name) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(11), 'Тренер Первый'), (pg_temp.u(32), pg_temp.u(1), pg_temp.u(12), 'Тренер Второй'),
  (pg_temp.u(33), pg_temp.u(1), pg_temp.u(13), 'Тренер Третий'), (pg_temp.u(34), pg_temp.u(2), pg_temp.u(17), 'Тренер Чужой');
insert into trainer_groups (club_id, trainer_id, group_id, valid_from) values (pg_temp.u(1), pg_temp.u(31), pg_temp.u(21), current_date - 30), (pg_temp.u(1), pg_temp.u(32), pg_temp.u(21), current_date - 30),
  (pg_temp.u(1), pg_temp.u(33), pg_temp.u(22), current_date - 30), (pg_temp.u(2), pg_temp.u(34), pg_temp.u(23), current_date - 30);
insert into players (id, club_id, group_id, full_name, status) values (pg_temp.u(41), pg_temp.u(1), pg_temp.u(21), 'Игрок 1', 'active'), (pg_temp.u(42), pg_temp.u(1), pg_temp.u(21), 'Игрок 2', 'active'), (pg_temp.u(43), pg_temp.u(2), pg_temp.u(23), 'Игрок чужой', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.u(41), pg_temp.u(15), 'test', now());

select pg_temp.login(11);
select is(player_notes_list(pg_temp.u(21), pg_temp.u(41)), '[]'::jsonb, 'заметок пока нет');
select is(player_note_add(pg_temp.u(21), pg_temp.u(41), pg_temp.u(51), E'  Левая нога, \n хвалить чаще \n'), pg_temp.u(51), '[public.player_note_add(uuid,uuid,uuid,text)] direct');
select is(player_note_add(pg_temp.u(21), pg_temp.u(41), pg_temp.u(51), E'Левая нога, \n хвалить чаще'), pg_temp.u(51), 'М4: повтор с тем же ключом');
select is((select v - 'day' from jsonb_array_elements(player_notes_list(pg_temp.u(21), pg_temp.u(41))) v), jsonb_build_object('id', pg_temp.u(51), 'body', E'Левая нога, \n хвалить чаще', 'author', 'Тренер Первый'), '[public.player_notes_list(uuid,uuid)] direct');
select is((select (v ->> 'day')::date from jsonb_array_elements(player_notes_list(pg_temp.u(21), pg_temp.u(41))) v), tbilisi_day(club_tz(), now()), 'М3: дата по поясу клуба');
select throws_ok($$select player_note_add(pg_temp.u(21), pg_temp.u(41), pg_temp.u(51), 'другое')$$, '22023', 'note id reused', 'М4: чужой текст под тем же ключом');
select throws_ok($$select player_note_add(pg_temp.u(21), pg_temp.u(41), pg_temp.u(52), E' \n\t ')$$, '22023', 'bad note', 'М3: пустая');
select throws_ok($$select player_note_add(pg_temp.u(21), pg_temp.u(41), pg_temp.u(52), repeat('я', 501))$$, '22023', 'bad note', 'М3: длиннее 500');
select lives_ok($$select player_note_add(pg_temp.u(21), pg_temp.u(42), pg_temp.u(53), repeat('я', 500))$$, 'М3: ровно 500');
select throws_ok($$select player_notes_list(pg_temp.u(23), pg_temp.u(43))$$, '42501', 'forbidden', '[public.player_notes_list(uuid,uuid)] cross-club');
select throws_ok($$select player_note_add(pg_temp.u(23), pg_temp.u(43), pg_temp.u(54), 'x')$$, '42501', 'forbidden', '[public.player_note_add(uuid,uuid,uuid,text)] cross-club');
select throws_ok($$select player_note_add(pg_temp.u(21), pg_temp.u(43), pg_temp.u(54), 'x')$$, '42501', 'forbidden', 'своя группа, чужой игрок');
select throws_ok('select 1 from public.player_notes', '42501', null, '[public.player_notes] rls');
select throws_ok($$select player_notes_club(pg_temp.u(21), pg_temp.u(41))$$, '42501', null, 'служебная функция закрыта');
select pg_temp.login(12);
select is(pg_temp.bodies(), E'Левая нога, \n хвалить чаще', 'М1: второй тренер группы видит');
-- М2
select pg_temp.login(13);
select throws_ok('select pg_temp.bodies()', '42501', 'forbidden', 'М2: тренер другой группы, хотя отмечать эту группу может');
select pg_temp.login(14);
select throws_ok('select pg_temp.bodies()', '42501', 'forbidden', 'М2: администратор без назначения');
select throws_ok('delete from public.player_notes', '42501', null, 'М2: прямого удаления нет и у администратора');
select pg_temp.login(15);
select throws_ok('select pg_temp.bodies()', '42501', 'forbidden', 'М2: родитель');
select ok(export_my_data()::text not like '%Левая нога%', 'М2: в выгрузке родителя заметок нет');
select pg_temp.login(16);
select throws_ok('select pg_temp.bodies()', '42501', 'forbidden', 'М2: ребенок с оставшимся назначением');
select pg_temp.login(17);
select throws_ok($$select player_note_delete(pg_temp.u(21), pg_temp.u(41), pg_temp.u(51))$$, '42501', 'forbidden', '[public.player_note_delete(uuid,uuid,uuid)] cross-club');
-- М5
select pg_temp.login(12);
select is(player_note_delete(pg_temp.u(21), pg_temp.u(41), pg_temp.u(53)), false, 'заметка другого игрока не удаляется');
select is(player_note_delete(pg_temp.u(21), pg_temp.u(41), pg_temp.u(51)), true, '[public.player_note_delete(uuid,uuid,uuid)] direct');
select is(player_note_delete(pg_temp.u(21), pg_temp.u(41), pg_temp.u(51)), false, 'М5: повторное удаление спокойно');
select is(pg_temp.bodies(), '', 'М5: заметки больше нет');
reset role;
select is((select jsonb_agg(jsonb_build_array(actor_id, before, after)) from audit_log where action = 'player_note_delete' and entity_id = pg_temp.u(41)), jsonb_build_array(jsonb_build_array(pg_temp.u(12), null, null)), 'М5: в журнале один факт без текста');
-- М3: не больше 100
insert into player_notes (id, club_id, player_id, author_id, body) select gen_random_uuid(), pg_temp.u(1), pg_temp.u(41), pg_temp.u(11), 'з' || n from generate_series(1, 100) n;
select pg_temp.login(11);
select throws_ok($$select player_note_add(pg_temp.u(21), pg_temp.u(41), pg_temp.u(55), 'x')$$, '22023', 'too many notes', 'М3: не больше 100');
-- М6: переход в другую группу, конец назначения, удаление игрока
reset role;
update players set group_id = pg_temp.u(22) where id = pg_temp.u(42);
select pg_temp.login(11);
select throws_ok('select pg_temp.bodies(21, 42)', '42501', 'forbidden', 'М6: прежний тренер больше не видит');
select pg_temp.login(13);
select is(length(pg_temp.bodies(22, 42)), 500, 'М6: тренер новой группы видит');
reset role;
update trainer_groups set valid_to = current_date - 2, ended_at = now() where trainer_id = pg_temp.u(31);
select pg_temp.login(11);
select throws_ok('select pg_temp.bodies()', '42501', 'forbidden', 'назначение закончилось');
reset role;
select throws_ok($$insert into player_notes (id, club_id, player_id, body) values (pg_temp.u(60), pg_temp.u(2), pg_temp.u(41), 'x')$$, '23503', null, '[public.player_notes] constraint');
delete from player_guardians where player_id = pg_temp.u(41);
delete from players where id = pg_temp.u(41);
select is((select count(*)::int from player_notes where player_id = pg_temp.u(41)), 0, 'М6: вместе с игроком');
select ok(bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and not has_function_privilege('service_role', f, 'execute')), 'права на вызов')
  from unnest(array['public.player_notes_list(uuid,uuid)', 'public.player_note_add(uuid,uuid,uuid,text)', 'public.player_note_delete(uuid,uuid,uuid)']) f;
select * from finish();
rollback;
