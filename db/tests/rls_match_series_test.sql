-- pgTAP: серия матчей турнира и одно уведомление (0274, Issue #997). Условия: docs/EVENT_MATCH_SERIES_ACCEPTANCE.md. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select plan(44);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб А'), ('00000000-0000-0000-0000-00000000c002', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 7801, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 7802, 'Тренер', false),
  ('00000000-0000-0000-0000-0000000000b1', 7803, 'Родитель 1', false),
  ('00000000-0000-0000-0000-0000000000b2', 7804, 'Родитель 2', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Иванов Пётр', 'active'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Иванов Павел', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Сидоров Иван', 'active');
-- родитель 1: двое детей (Пётр, Павел); родитель 2: Иван
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 't', now(), null),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-0000000000b1', 't', now(), null),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 't', now(), null);
insert into tournaments (id, club_id, team, kind, name, fee, starts_on, status) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'Зимний кубок', 100, '2026-12-23', 'active'),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'Другой кубок', 100, '2026-12-23', 'active'),
  ('00000000-0000-0000-0000-0000000007a3', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'Завершённый', 100, '2026-12-23', 'finished'),
  ('00000000-0000-0000-0000-0000000007b1', '00000000-0000-0000-0000-00000000c002', 'U9', 'cup', 'Чужой клуб', 100, '2026-12-23', 'active');
insert into tournament_fees (tournament_id, player_id, amount) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000d001', 100),
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000d005', 100),
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000d002', 100),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000d001', 100);
delete from notifications;

create temp table ids (k text primary key, v uuid);
create temp table sers (k text primary key, v uuid[]);
grant all on ids, sers to authenticated, anon, service_role;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create or replace function day_at(n int, h int) returns timestamptz language sql stable as
  $$ select (date_trunc('day', now() at time zone 'Asia/Tbilisi') + make_interval(days => n, hours => h)) at time zone 'Asia/Tbilisi' $$;
create or replace function sid(k text, i int) returns uuid language sql stable as $$ select (select v from sers where sers.k = sid.k)[i] $$;
create or replace function sv(k text) returns uuid[] language sql stable as $$ select v from sers where sers.k = sv.k $$;
create or replace function inv_of(m uuid, p uuid) returns uuid language sql stable as $$ select id from match_invitations where match_id = m and player_id = p $$;
grant execute on function as_user(uuid), day_at(int, int), sid(text, int), sv(text), inv_of(uuid, uuid) to authenticated, anon, service_role;

-- ---------- права на функции (привилегии по умолчанию Supabase) ----------
select ok(has_function_privilege('authenticated', 'match_rsvp_create_series(uuid, uuid, jsonb, numeric)', 'execute'), 'authenticated создаёт серию');
select ok(not has_function_privilege('anon', 'match_rsvp_create_series(uuid, uuid, jsonb, numeric)', 'execute'), 'anon не создаёт серию');
select ok(not has_function_privilege('public', 'match_rsvp_create_series(uuid, uuid, jsonb, numeric)', 'execute'), 'public не создаёт серию');
select ok(has_function_privilege('authenticated', 'match_rsvp_publish_series(uuid[])', 'execute'), 'authenticated публикует серию');
select ok(not has_function_privilege('anon', 'match_rsvp_publish_series(uuid[])', 'execute'), 'anon не публикует серию');
select ok(not has_function_privilege('anon', 'rsvp_notify_series(uuid[])', 'execute'), 'anon не вызывает рассылку серии');
select ok(not has_function_privilege('authenticated', 'rsvp_notify_series(uuid[])', 'execute'), 'authenticated не вызывает рассылку серии напрямую');

-- ---------- создание серии ----------
select as_user('00000000-0000-0000-0000-0000000000c1');
insert into sers select 's1', match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007a1',
  jsonb_build_array(
    jsonb_build_object('starts_at', day_at(7, 12), 'opponent', 'Динамо', 'venue', 'Стадион', 'address', 'ул. Мира 1', 'notes', 'Форма белая'),
    jsonb_build_object('starts_at', day_at(5, 12), 'opponent', 'Олимп', 'venue', 'Стадион', 'address', 'ул. Мира 1', 'notes', 'Форма белая'),
    jsonb_build_object('starts_at', day_at(6, 12), 'opponent', 'Колхеты', 'venue', 'Стадион', 'address', 'ул. Мира 1', 'notes', 'Форма белая')), null);
reset role; set constraints all immediate; set constraints all deferred;
select is((select cardinality(v) from sers where k = 's1'), 3, 'серия: три матча');
select is((select count(*)::int from matches where id = any (sv('s1'))), 3, 'серия: матчи записаны');
select is((select count(distinct lifecycle_status || kind || team || tournament_id::text)::int from matches where id = any (sv('s1'))), 1, 'серия: все черновики игры турнира команды U9');
select is((select lifecycle_status from matches where id = sid('s1', 1)), 'draft', 'серия: это черновики');
select ok((select (select starts_at from matches where id = sid('s1', 1)) < (select starts_at from matches where id = sid('s1', 2)) and (select starts_at from matches where id = sid('s1', 2)) < (select starts_at from matches where id = sid('s1', 3))), 'серия: id отданы по порядку начала');
select is((select opponent from matches where id = sid('s1', 1)), 'Олимп', 'серия: соперник первого дня');
select is((select count(*)::int from match_invitations where match_id = sid('s1', 1) and status = 'invited'), 3, 'серия: состав из заявки турнира (3 игрока)');
select is((select count(*)::int from match_invitations where match_id = any (sv('s1'))), 9, 'серия: состав во всех трёх матчах');
select is((select count(*)::int from notifications), 0, 'создание серии сообщений не шлёт');

select ok((select count(distinct series_id) = 1 and bool_and(series_id is not null) from matches where id = any (sv('s1'))), 'серия: у всех трёх матчей один series_id');
select is((select count(*)::int from matches where series_id is not null), 3, 'серия: series_id только у матчей серии');

-- правка состава матча не меняет заявку турнира
select as_user('00000000-0000-0000-0000-0000000000c1');
select match_rsvp_remove(sid('s1', 1), array['00000000-0000-0000-0000-00000000d002']::uuid[]);
reset role; set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from tournament_fees where tournament_id = '00000000-0000-0000-0000-0000000007a1'), 3, 'правка состава матча: заявка турнира не изменилась');
select is((select count(*)::int from match_invitations where match_id = sid('s1', 2) and status = 'invited'), 3, 'правка состава одного матча не трогает другие');

-- ---------- ошибки создания: ничего не создаётся ----------
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007a1', jsonb_build_array(jsonb_build_object('starts_at', day_at(9, 12))), null)$$, '22023', 'series size', 'один матч — не серия');
select throws_ok($$select match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007a1', (select jsonb_agg(jsonb_build_object('starts_at', day_at(9 + g, 12))) from generate_series(1, 6) g), null)$$, '22023', 'series size', 'шесть матчей — слишком много');
select throws_ok($$select match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007a1', jsonb_build_array(jsonb_build_object('starts_at', day_at(9, 12)), jsonb_build_object('opponent', 'без даты')), null)$$, '22023', 'start time required', 'у одного матча нет времени');
select throws_ok($$select match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007b1', jsonb_build_array(jsonb_build_object('starts_at', day_at(9, 12)), jsonb_build_object('starts_at', day_at(10, 12))), null)$$, '42501', 'tournament is not of this club', 'турнир чужого клуба');
select throws_ok($$select match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007a3', jsonb_build_array(jsonb_build_object('starts_at', day_at(9, 12)), jsonb_build_object('starts_at', day_at(10, 12))), null)$$, '55000', 'event is finished', 'завершённый турнир серию не принимает');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007a1', jsonb_build_array(jsonb_build_object('starts_at', day_at(9, 12)), jsonb_build_object('starts_at', day_at(10, 12))), null)$$, '42501', 'forbidden', 'родитель серию не создаёт');
reset role; set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from matches), 3, 'после всех ошибок создания в базе только три матча серии');

-- ---------- публикация серии: одно сообщение ----------
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select match_rsvp_publish_series((select v from sers where k = 's1'))$$, '42501', null, 'родитель серию не публикует');
select as_user('00000000-0000-0000-0000-0000000000c1');
select match_rsvp_publish_series((select v from sers where k = 's1'));
reset role; set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from matches where id = any (sv('s1')) and lifecycle_status = 'published'), 3, 'публикация серии: все три матча опубликованы');
select is((select count(*)::int from notifications where kind = 'rsvp_invite'), 2, 'публикация серии: по одному сообщению каждому родителю (не шесть)');
select ok((select text like '%' || 'Олимп' || '%Колхеты%Динамо%' from notifications where user_id = '00000000-0000-0000-0000-0000000000b1'), 'в сообщении все три дня по порядку');
select is((select jsonb_array_length(buttons) from notifications where user_id = '00000000-0000-0000-0000-0000000000b1'), 6, 'кнопки: по строке на ребёнка и день (2 ребёнка × 3 дня)');
select is((select jsonb_array_length(buttons) from notifications where user_id = '00000000-0000-0000-0000-0000000000b2'), 2, 'у второго родителя: один ребёнок в двух днях (Иван исключён из первого)');
select ok((select (buttons::text like '%r:' || inv_of(sid('s1', 2), '00000000-0000-0000-0000-00000000d001') || ':y%') from notifications where user_id = '00000000-0000-0000-0000-0000000000b1'), 'кнопка ведёт на приглашение конкретного дня');
select ok(coalesce(current_setting('app.rsvp_series', true), 'off') <> 'on', 'признак серии сброшен после публикации');

-- ответ за один день не меняет другой
select as_user('00000000-0000-0000-0000-0000000000b1');
select match_rsvp_answer(sid('s1', 1), '00000000-0000-0000-0000-00000000d001', 'yes');
reset role; set constraints all immediate; set constraints all deferred;
select is((select response from match_invitations where match_id = sid('s1', 2) and player_id = '00000000-0000-0000-0000-00000000d001'), null, 'ответ за первый день не затрагивает второй');

-- ---------- одиночная публикация как раньше ----------
delete from notifications;
select as_user('00000000-0000-0000-0000-0000000000c1');
insert into ids select 'one', match_rsvp_create_draft('00000000-0000-0000-0000-00000000c001', 'game', 'U9', 'Одиночный', day_at(12, 12), 'Поле', null, null, '00000000-0000-0000-0000-0000000007a1', null);
select match_rsvp_seed((select v from ids where k = 'one'));
reset role; set constraints all immediate; set constraints all deferred; -- в проде приглашения черновика и публикация — разные транзакции
select as_user('00000000-0000-0000-0000-0000000000c1');
select match_rsvp_publish((select v from ids where k = 'one'));
reset role; set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from notifications where kind = 'rsvp_invite'), 2, 'одиночная публикация: по сообщению каждому родителю, как раньше');

-- ---------- серия связана общим series_id: чужие матчи в неё не попадают ----------
select as_user('00000000-0000-0000-0000-0000000000c1');
insert into sers select 's2', match_rsvp_create_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000007a1',
  jsonb_build_array(jsonb_build_object('starts_at', day_at(20, 12), 'opponent', 'Р1'), jsonb_build_object('starts_at', day_at(21, 12), 'opponent', 'Р2')), null);
insert into ids select 'one2', match_rsvp_create_draft('00000000-0000-0000-0000-00000000c001', 'game', 'U9', 'Независимый', day_at(15, 12), 'Поле', null, null, '00000000-0000-0000-0000-0000000007a1', null);
reset role; set constraints all immediate; set constraints all deferred;
select as_user('00000000-0000-0000-0000-0000000000c1');
select match_rsvp_seed((select v from ids where k = 'one2'));
select throws_ok($$select match_rsvp_publish_series(array[(select v from ids where k = 'one2'), sid('s2', 1), sid('s2', 2)])$$, '22023', 'not one series', 'независимый черновик турнира не публикуется вместе с серией');
select throws_ok($$select match_rsvp_publish_series(array[sid('s1', 1), sid('s2', 1)])$$, '22023', 'not one series', 'матчи двух разных серий не публикуются вместе');
select throws_ok($$select match_rsvp_publish_series(array[(select v from ids where k = 'one'), sid('s1', 1)])$$, '22023', 'not one series', 'одиночный матч без серии не берётся в серию');
reset role;
select is((select count(*)::int from matches where lifecycle_status = 'published'), 4, 'отказы публикации серии ничего не меняют');

-- публикация второй серии: одно сообщение на семью; независимый черновик остаётся черновиком
delete from notifications;
select as_user('00000000-0000-0000-0000-0000000000c1');
select match_rsvp_publish_series(sv('s2'));
reset role; set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from matches where lifecycle_status = 'published'), 6, 'вторая серия опубликована');
select is((select lifecycle_status from matches where id = (select v from ids where k = 'one2')), 'draft', 'независимый черновик не тронут');
select is((select count(*)::int from notifications where kind = 'rsvp_invite'), 2, 'вторая серия: по одному сообщению каждому родителю');

select * from finish();
rollback;
