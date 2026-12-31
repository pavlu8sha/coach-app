-- pgTAP: домашние видеозадания (0398). Условия: docs/HOMEWORK_ACCEPTANCE.md.
begin;
create extension if not exists pgtap;
select no_plan();

create function pg_temp.id(t text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0398-' || lpad(t, 12, '0'))::uuid $$;
insert into clubs (id, name) values (pg_temp.id('c1'), 'Клуб'), (pg_temp.id('c2'), 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (pg_temp.id('a1'), 39001, 'Админ', true, pg_temp.id('c1'), true),
  (pg_temp.id('a2'), 39002, 'Админ другого клуба', true, pg_temp.id('c2'), true),
  (pg_temp.id('b1'), 39003, 'Тренер U9', false, pg_temp.id('c1'), true),
  (pg_temp.id('b2'), 39004, 'Тренер U11', false, pg_temp.id('c1'), true),
  (pg_temp.id('d1'), 39005, 'Мама', false, pg_temp.id('c1'), true),
  (pg_temp.id('d2'), 39006, 'Папа', false, pg_temp.id('c1'), true),
  (pg_temp.id('d3'), 39007, 'Чужой родитель', false, pg_temp.id('c1'), true),
  (pg_temp.id('e1'), 39008, 'Ребёнок', false, pg_temp.id('c1'), true);
insert into groups (id, club_id, name) values (pg_temp.id('91'), pg_temp.id('c1'), 'U9'), (pg_temp.id('92'), pg_temp.id('c1'), 'U11'), (pg_temp.id('93'), pg_temp.id('c2'), 'U9');
insert into coach_groups (user_id, group_id) values (pg_temp.id('b1'), pg_temp.id('91')), (pg_temp.id('b2'), pg_temp.id('92'));
insert into players (id, club_id, group_id, full_name) values
  (pg_temp.id('f1'), pg_temp.id('c1'), pg_temp.id('91'), 'Игрок 1'),
  (pg_temp.id('f2'), pg_temp.id('c1'), pg_temp.id('92'), 'Игрок 2'),
  (pg_temp.id('f3'), pg_temp.id('c1'), pg_temp.id('91'), 'Брат игрока 1');
insert into consent_versions (version, coach_contacts) values ('hw', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (pg_temp.id('f1'), pg_temp.id('d1'), 'hw', now()), (pg_temp.id('f1'), pg_temp.id('d2'), 'hw', now()),
  (pg_temp.id('f3'), pg_temp.id('d1'), 'hw', now()), (pg_temp.id('f2'), pg_temp.id('d3'), 'hw', now());
insert into child_links (user_id, player_id) values (pg_temp.id('e1'), pg_temp.id('f1'));
insert into points_rule_versions (club_id, effective_from, params)
  select pg_temp.id('c1'), date '2020-01-01', '{"training":{"group":1,"individual":1,"goalkeeper":1,"extra":1,"moved_group":1},"match":{"played":1,"draw":1,"win":1,"goal":1,"best":1,"technical":0,"cap":10},"manual":{"values":[1],"limits":{"1":3},"month_cap":10},"series":{"thresholds":[]},"group_benchmark":{"min_size":3},"enabled":{"training":true,"match":true,"series":true,"manual":true,"benchmark":true}}'::jsonb;

create function pg_temp.act(t text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(t), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.task(ti text, sk text, lv int, pt int) returns uuid language sql as $$
  select homework_task_save(null, jsonb_build_object('title', ti, 'skill', sk, 'level', lv, 'points', pt, 'difficulty', 1, 'description', 'Секрет ' || ti, 'video_url', 'https://youtu.be/abc123')) $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;
create temp table t (k text primary key, v uuid);
grant all on t to authenticated, service_role;
create function pg_temp.v(x text) returns uuid language sql stable as $$ select v from t where k = x $$;
-- загрузка целиком: начало от имени семьи, итог от имени сервера
create function pg_temp.send(who text, tk text, name text) returns void language plpgsql as $$
declare j jsonb;
begin
  perform pg_temp.act(who);
  j := homework_submit_begin(pg_temp.id('f1'), pg_temp.v(tk), 1000, 'video/mp4');
  perform set_config('role', 'service_role', true);
  perform homework_submit_finish((j ->> 'id')::uuid, true, 1000);
  insert into t values (name, (j ->> 'id')::uuid);
end $$;
create function pg_temp.open_of(tk text) returns boolean language sql as $$
  select (x ->> 'open')::boolean from jsonb_array_elements(homework_player(pg_temp.id('f1')) -> 'tasks') x where x ->> 'id' = pg_temp.v(tk)::text $$;

-- Д1: права
select is((select count(*)::int from unnest(array['homework_tasks', 'homework_assignments', 'homework_video_consents', 'homework_submissions']) x,
  unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p
  where has_table_privilege(r, 'public.' || x, p)), 0, 'Д1: таблицы закрыты для ролей API');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname like 'homework\_%' and has_function_privilege('anon', oid, 'execute')), 0, 'Д1: anon не вызывает ни одной функции');
select is((select string_agg(proname, ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'homework\_%' and has_function_privilege('service_role', oid, 'execute')),
  'homework_purge_done,homework_purge_list,homework_submit_finish', 'Д1: серверу доступны только три функции');
select is((select string_agg(proname, ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'homework\_%' and not has_function_privilege('authenticated', oid, 'execute')),
  'homework_access_changed,homework_access_withdrawn,homework_admin_still,homework_assignment_due,homework_assignment_guard,homework_audience,homework_can_review,homework_consent_ok,homework_drop_lost_consents,homework_enabled,homework_file_due,homework_is_family,homework_is_open,homework_on_for,homework_open_links,homework_pilot_groups,homework_purge_done,homework_purge_list,homework_staff_club,homework_storage_free,homework_submit_finish', 'Д1: внутренние и серверные функции приложению закрыты');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname like 'homework\_%' and not (prosecdef and proconfig = array['search_path=""'])), 0, 'Д1: безопасный search_path у всех');

-- Д2: библиотека
select pg_temp.act('d1');
select throws_ok($$select homework_library()$$, '42501', 'forbidden', 'родитель не видит библиотеку');
select throws_ok($$select homework_queue()$$, '42501', 'forbidden', 'родитель не видит очередь');
select throws_ok($$select pg_temp.task('X', 'passing', 1, 1)$$, '42501', 'forbidden', 'родитель не создаёт задание');
select throws_ok($$select homework_set_enabled(true)$$, '42501', 'forbidden', 'родитель не включает раздел');
select pg_temp.act('b1');
select throws_ok($$select homework_set_enabled(true)$$, '42501', 'forbidden', 'тренер не включает раздел');
insert into t select 'l1', pg_temp.task('Ведение 1', 'dribbling', 1, 3);
insert into t select 'l3', pg_temp.task('Ведение 3', 'dribbling', 3, 5);
insert into t select 'l5', pg_temp.task('Ведение 5', 'dribbling', 5, 5);
insert into t select 'draft', pg_temp.task('Черновик', 'passing', 1, 1);
select throws_ok($$select pg_temp.task('Много', 'passing', 1, 6)$$, '22023', 'bad task', 'баллов не больше 5');
select throws_ok($$select pg_temp.task('Уровень', 'passing', 21, 1)$$, '22023', 'bad task', 'уровень не больше 20');
select throws_ok($$select pg_temp.task('  ', 'passing', 1, 1)$$, '22023', 'title required', 'без названия нельзя');
select throws_ok($$select homework_task_save(null, '{"title":"a","skill":"passing","level":1,"points":1,"difficulty":1,"video_url":"javascript:alert(1)"}')$$, '22023', 'bad task', 'ссылка только на YouTube');
select throws_ok($$select homework_task_save(null, '{"title":"a","skill":"passing","level":1,"points":1,"difficulty":1,"video_url":"https://youtu.be.evil.com/x"}')$$, '22023', 'bad task', 'похожий домен не проходит');
select throws_ok($$select homework_assign(pg_temp.v('l3'), array[pg_temp.id('91')], null, null)$$, '22023', 'task not published', 'черновик не назначается');
select lives_ok($$select homework_task_status(v, 'published') from t where k in ('l1', 'l3', 'l5')$$, 'автор публикует');
select pg_temp.act('b2');
select throws_ok($$select homework_task_status(pg_temp.v('l1'), 'archived')$$, '42501', 'forbidden', 'другой тренер чужое задание не меняет');
select throws_ok($$select homework_task_save(pg_temp.v('l1'), '{"title":"Моё"}')$$, '42501', 'forbidden', 'и не правит');
select is(jsonb_array_length(homework_library()), 4, 'но видит библиотеку клуба');
select pg_temp.act('a2');
select is(jsonb_array_length(homework_library()), 0, 'администратор другого клуба не видит задания');
select throws_ok($$select homework_task_status(pg_temp.v('l1'), 'archived')$$, '42501', 'forbidden', 'и не меняет');
select throws_ok($$select homework_player(pg_temp.id('f1'))$$, '42501', 'forbidden', 'и не видит игрока');

-- Д6: выключено
select pg_temp.act('d1');
select is((homework_state() ->> 'enabled')::boolean, false, 'по умолчанию выключено');
select is(jsonb_array_length(homework_player(pg_temp.id('f1')) -> 'tasks'), 0, 'выключено: заданий семья не видит');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'video/mp4')$$, '22023', 'homework is off', 'выключено: отправки нет');
select pg_temp.act('b1');
select is(homework_assign(pg_temp.v('l5'), array[pg_temp.id('91')], null, null), 1, 'при выключенном разделе назначить можно');
reset role;
select is((select count(*)::int from notifications where kind = 'homework_assigned'), 0, 'но сообщений нет');
select pg_temp.act('b1');
select homework_unassign((select id from jsonb_to_recordset(jsonb_path_query_array(homework_library(), '$[*].assignments[*]')) as x(id uuid)));
select pg_temp.act('a1');
select lives_ok($$select homework_set_enabled(true)$$, 'администратор включает');

-- З: уровни
select pg_temp.act('d1');
select ok(pg_temp.open_of('l1'), 'З2: первый уровень открыт');
select ok(not pg_temp.open_of('l3'), 'З2: следующий закрыт');
select ok(homework_player(pg_temp.id('f1'))::text !~ 'Секрет Ведение 3', 'З4: описание закрытого задания не отдаётся');
select ok(homework_player(pg_temp.id('f1'))::text !~ 'Черновик', 'З1: черновик не виден');
select throws_ok($$select homework_player(pg_temp.id('f2'))$$, '42501', 'forbidden', 'Д4: чужой игрок закрыт');

-- Д5: согласие
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'video/mp4')$$, '22023', 'consent required', 'без согласия видео не принимаем');
select pg_temp.act('e1');
select throws_ok($$select homework_consent_set(pg_temp.id('f1'), true, 'v1')$$, '42501', 'forbidden', 'ребёнок согласие не даёт');
select pg_temp.act('b1');
select throws_ok($$select homework_consent_set(pg_temp.id('f1'), true, 'v1')$$, '42501', 'forbidden', 'тренер согласие не даёт');
select pg_temp.act('d1');
select homework_consent_set(pg_temp.id('f1'), true, 'v1');

-- В1: отправка
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l3'), 10, 'video/mp4')$$, '22023', 'task is locked', 'закрытое задание не сдать');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('draft'), 10, 'video/mp4')$$, '22023', 'task is locked', 'черновик не сдать');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'image/png')$$, '22023', 'bad video', 'не видео');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 52428801, 'video/mp4')$$, '22023', 'video too large', 'больше 50 МБ');
select throws_ok($$select homework_submit_begin(pg_temp.id('f2'), pg_temp.v('l1'), 10, 'video/mp4')$$, '42501', 'forbidden', 'за чужого игрока нельзя');
select pg_temp.act('b1');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'video/mp4')$$, '42501', 'forbidden', 'тренер не отправляет за ребёнка');
select pg_temp.act('e1');
insert into t select 'up1', (homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'video/mp4') ->> 'id')::uuid;
insert into t select 'up2', (homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'video/quicktime') ->> 'id')::uuid;
select throws_ok($$select homework_upload_path(pg_temp.v('up1'))$$, '22023', 'not uploading', 'новая загрузка заменяет оборванную');
select ok(homework_upload_path(pg_temp.v('up2')) ~ '\.mov$', 'путь загрузки получает семья');
select throws_ok($$select homework_video_path(pg_temp.v('up2'))$$, '42501', 'forbidden', 'В2: непроверенный файл не смотрят');
select throws_ok($$select homework_submit_finish(pg_temp.v('up2'), true, 10)$$, '42501', null, 'В2: завершает только сервер');
select pg_temp.act('d3');
select throws_ok($$select homework_upload_path(pg_temp.v('up2'))$$, '42501', 'forbidden', 'чужой родитель путь не получает');
set local role service_role;
select is(homework_submit_finish(pg_temp.v('up2'), true, 10), 'pending', 'сервер завершил загрузку');
select is(homework_submit_finish(pg_temp.v('up2'), true, 10), 'pending', 'повтор после потерянного ответа безопасен');
reset role;
select is((select count(*)::int from notifications where kind = 'homework_submitted' and user_id = pg_temp.id('b1')), 1, 'В7: тренер группы получил сообщение');
select is((select count(*)::int from notifications where kind = 'homework_submitted' and user_id = pg_temp.id('b2')), 0, 'тренер другой группы нет');
select pg_temp.act('d1');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'video/mp4')$$, '22023', 'already pending', 'второе видео по заданию ждёт решения');

-- Д4: просмотр
select lives_ok($$select homework_video_path(pg_temp.v('up2'))$$, 'родитель смотрит');
select pg_temp.act('e1'); select lives_ok($$select homework_video_path(pg_temp.v('up2'))$$, 'ребёнок смотрит');
select pg_temp.act('b1'); select lives_ok($$select homework_video_path(pg_temp.v('up2'))$$, 'тренер группы смотрит');
select pg_temp.act('a1'); select lives_ok($$select homework_video_path(pg_temp.v('up2'))$$, 'администратор смотрит');
select pg_temp.act('b2'); select throws_ok($$select homework_video_path(pg_temp.v('up2'))$$, '42501', 'forbidden', 'тренер другой группы нет');
select is((homework_queue() ->> 'total')::int, 0, 'и в очереди его нет');
select throws_ok($$select homework_review(pg_temp.v('up2'), true, 3, null)$$, '42501', 'forbidden', 'и не проверяет');
select pg_temp.act('d3'); select throws_ok($$select homework_video_path(pg_temp.v('up2'))$$, '42501', 'forbidden', 'чужой родитель нет');
select pg_temp.act('a2'); select throws_ok($$select homework_video_path(pg_temp.v('up2'))$$, '42501', 'forbidden', 'администратор другого клуба нет');
select throws_ok($$select homework_review(pg_temp.v('up2'), true, 3, null)$$, '42501', 'forbidden', 'и не проверяет');
select pg_temp.act('d1'); select throws_ok($$select homework_review(pg_temp.v('up2'), true, 3, null)$$, '42501', 'forbidden', 'родитель не принимает сам');

-- В3, В4: решение
select pg_temp.act('b1');
select is((homework_queue() ->> 'total')::int, 1, 'очередь тренера');
select throws_ok($$select homework_review(pg_temp.v('up2'), false, null, ' ')$$, '22023', 'comment required', 'повтор без комментария нельзя');
select throws_ok($$select homework_review(pg_temp.v('up2'), true, 4, null)$$, '22023', 'stars required', 'звёзд от 1 до 3');
select throws_ok($$select homework_review(pg_temp.v('up2'), null, 3, 'x')$$, '22023', 'stars required', 'решение обязательно');
select is(homework_review(pg_temp.v('up2'), false, null, 'Выше голову') ->> 'points', '0', 'повторить: без баллов');
select throws_ok($$select homework_review(pg_temp.v('up2'), true, 3, null)$$, '22023', 'already reviewed', 'В4: второе решение отклонено');
reset role;
update homework_submissions set created_at = created_at - interval '1 hour';
select pg_temp.send('d1', 'l1', 's1');
select pg_temp.act('b1');
select throws_ok($$select homework_review_cancel(pg_temp.v('up2'))$$, '22023', 'cannot cancel review', 'В5: после новой отправки решение не отменить');
select is(homework_review(pg_temp.v('s1'), true, 3, 'Отлично') ->> 'points', '3', 'принято: баллы задания');
reset role;
select is((select array_agg(points) from points_ledger where source_type = 'homework' and status = 'active'), array[3], 'В6: одна запись в журнале');
select is((select count(*)::int from notifications where kind = 'homework_reviewed' and text like '%принято%'), 2, 'оба родителя получили решение');
select pg_temp.act('d1');
select ok(pg_temp.open_of('l3') and not pg_temp.open_of('l5'), 'З2: открыт только следующий существующий уровень');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('l1'), 10, 'video/mp4')$$, '22023', 'already accepted', 'принятое не сдают снова');
select throws_ok($$select homework_withdraw(pg_temp.v('s1'))$$, '22023', 'already reviewed', 'проверенное не отозвать');

-- В5: отмена
select pg_temp.act('b1');
select lives_ok($$select homework_review_cancel(pg_temp.v('s1'))$$, 'решение отменено');
reset role;
select is((select coalesce(sum(points), 0)::int from points_ledger where source_type = 'homework' and status = 'active'), 0, 'баллы сняты');
select pg_temp.act('d1'); select ok(not pg_temp.open_of('l3'), 'уровень снова закрыт');
select pg_temp.act('b1'); select is(homework_review(pg_temp.v('s1'), true, 1, null) ->> 'points', '3', 'принято заново');

-- З2: новое задание ниже не закрывает открытое
insert into t select 'l2', pg_temp.task('Ведение 2', 'dribbling', 1, 1);
select homework_task_status(pg_temp.v('l2'), 'published');
select pg_temp.act('d1'); select ok(pg_temp.open_of('l3') and pg_temp.open_of('l2'), 'З2: открытый уровень не закрылся');

-- В6: предел месяца
select pg_temp.send('d1', 'l3', 's3');
select pg_temp.act('b1'); select is(homework_review(pg_temp.v('s3'), true, 2, null) ->> 'points', '5', '3 + 5');
select pg_temp.send('d1', 'l5', 's5');
select pg_temp.act('b1'); select is(homework_review(pg_temp.v('s5'), true, 2, null) ->> 'points', '2', 'не больше 10 в месяц');

-- З3: назначение
select pg_temp.act('b1');
insert into t select 'far', pg_temp.task('Удар 7', 'shooting', 7, 1);
insert into t select 'near', pg_temp.task('Удар 1', 'shooting', 1, 1);
select homework_task_status(v, 'published') from t where k in ('far', 'near');
select throws_ok($$select homework_assign(pg_temp.v('far'), array[pg_temp.id('92')], null, null)$$, '42501', 'forbidden', 'Д3: чужой группе не назначить');
select throws_ok($$select homework_assign(pg_temp.v('far'), null, pg_temp.id('f2'), null)$$, '42501', 'forbidden', 'Д3: чужому игроку не назначить');
select throws_ok($$select homework_assign(pg_temp.v('far'), '{}', null, null)$$, '22023', 'nobody to assign', 'некому');
select throws_ok($$select homework_assign(pg_temp.v('far'), array[pg_temp.id('91')], null, tbilisi_day(now()) - 1)$$, '22023', 'due in the past', 'срок не в прошлом');
select is(homework_assign(pg_temp.v('far'), array[pg_temp.id('91')], null, tbilisi_day(now()) + 3), 1, 'назначено группе');
select is(homework_assign(pg_temp.v('far'), array[pg_temp.id('91')], null, tbilisi_day(now()) + 5), 0, 'повтор меняет срок');
reset role;
select is((select count(*)::int from notifications where kind = 'homework_assigned'), 2, 'по одному сообщению родителю, хотя детей двое; повтор не шлёт');
select is((select cardinality(player_ids) from notifications where kind = 'homework_assigned' and user_id = pg_temp.id('d1')), 2, 'в сообщении оба ребёнка');
select pg_temp.act('d1'); select ok(pg_temp.open_of('far'), 'З3: назначенное открыто вне уровня');
select pg_temp.act('a1');
select throws_ok($$select homework_assign(pg_temp.v('far'), array[pg_temp.id('93')], null, null)$$, '42501', 'forbidden', 'группе другого клуба не назначить');

-- Отзыв согласия вторым родителем
select pg_temp.send('d1', 'far', 'sf');
select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f1'), false, 'v1');
select pg_temp.act('b1');
select throws_ok($$select homework_video_path(pg_temp.v('sf'))$$, '42501', 'forbidden', 'Д5: после отзыва тренер не смотрит');
select throws_ok($$select homework_video_path(pg_temp.v('s1'))$$, '42501', 'forbidden', 'в том числе проверенное');
select is((homework_queue() ->> 'total')::int, 0, 'и очередь пуста');
select throws_ok($$select homework_review(pg_temp.v('sf'), true, 1, null)$$, '42501', 'forbidden', 'и не проверяет');
select pg_temp.act('d1');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('near'), 10, 'video/mp4')$$, '22023', 'consent required', 'согласие одного не перекрывает отзыв другого');
select is(jsonb_array_length(jsonb_path_query_array(homework_player(pg_temp.id('f1')), '$.history[*] ? (@.has_video == true)')), 0, 'видео в истории нет, оценки остались');
set local role service_role;
create temp table pl as select * from homework_purge_list(100);
reset role;
select is((select count(*)::int from pl), 6, 'на удаление все завершённые файлы и оборванная загрузка');
select ok((select link_open from pl where id = pg_temp.v('up1')), 'В9: ссылка оборванной загрузки ещё действует: сервер закроет её заглушкой');
set local role service_role;
select is(homework_purge_done(array(select id from pl)), 6, 'удаление записано');
select is(homework_purge_done(array(select id from pl)), 0, 'повтор ничего не меняет');
select is((select count(*)::int from homework_purge_list(100)), 0, 'список пуст');

-- Сроки, отзыв и пределы
select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.send('e1', 'near', 'w1');
select pg_temp.act('d3'); select throws_ok($$select homework_withdraw(pg_temp.v('w1'))$$, '42501', 'forbidden', 'чужой родитель не отзывает');
select pg_temp.act('d1'); select lives_ok($$select homework_withdraw(pg_temp.v('w1'))$$, 'семья отзывает видео');
select pg_temp.act('b1'); select throws_ok($$select homework_review(pg_temp.v('w1'), true, 1, null)$$, '22023', 'not pending', 'отозванное не проверить');
select pg_temp.send('d1', 'near', 'old');
reset role;
update homework_submissions set purge_after = now() - interval '1 minute' where id = pg_temp.v('old');
select pg_temp.act('b1');
select is((homework_queue() ->> 'total')::int, 0, 'просроченное непроверенное ушло из очереди');
select throws_ok($$select homework_review(pg_temp.v('old'), true, 1, null)$$, '22023', 'not pending', 'и не принимается');
set local role service_role;
select is((select count(*)::int from homework_purge_list(100)), 2, 'просроченное и отозванное на удаление');
reset role;
select is((select status from homework_submissions where id = pg_temp.v('old')), 'expired', 'статус «истёк»');
insert into homework_submissions (club_id, task_id, player_id, status, storage_path, mime, size_bytes, purge_after)
  select pg_temp.id('c1'), pg_temp.v('near'), pg_temp.id('f1'), 'failed', 'x' || g, 'video/mp4', 1, now() from generate_series(1, 10) g;
select pg_temp.act('d1');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('near'), 10, 'video/mp4')$$, '22023', 'too many videos', 'В1: предел загрузок за сутки');
reset role;
delete from homework_submissions where storage_path like 'x%';
update players set status = 'inactive' where id = pg_temp.id('f1');
select pg_temp.act('d1');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.v('near'), 10, 'video/mp4')$$, '22023', 'homework is off', 'бывший игрок не отправляет');

-- Д6: раздел выключен, но отозвать разрешение и видео можно
reset role;
update players set status = 'active' where id = pg_temp.id('f1');
delete from homework_submissions where player_id = pg_temp.id('f1') and status in ('withdrawn', 'expired', 'failed');
select pg_temp.send('d1', 'near', 'off');
select pg_temp.act('a1'); select homework_set_enabled(false);
select pg_temp.act('d1');
select is(homework_state() ->> 'keep', 'true', 'Д6: выключено, но вход у семьи есть, пока хранится видео или разрешение');
select is(homework_player(pg_temp.id('f1')) #>> '{history,0,id}', pg_temp.v('off')::text, 'Д6: семья видит своё видео в выключенном разделе');
select is(jsonb_array_length(homework_player(pg_temp.id('f1')) -> 'tasks'), 0, 'Д6: а заданий нет');
select lives_ok($$select homework_withdraw(pg_temp.v('off'))$$, 'Д6: и отзывает его');
select pg_temp.act('d2'); select is(homework_state() ->> 'keep', 'true', 'Д6: второй родитель тоже может отозвать');
select pg_temp.act('d3'); select is(homework_state() ->> 'keep', 'false', 'чужому родителю отзывать нечего');
select pg_temp.act('a1'); select homework_set_enabled(true);

-- Версия текста разрешения
select pg_temp.act('d1');
select throws_ok($$select homework_consent_set(pg_temp.id('f1'), true, 'v0')$$, '22023', 'consent text changed', 'Д5: устаревший текст разрешения не принимается');
select throws_ok($$select homework_consent_set(pg_temp.id('f1'), true, null)$$, '22023', 'consent text changed', 'и без версии');
reset role;
select is((select string_agg(distinct text_version, ',') from homework_video_consents where player_id = pg_temp.id('f1')), 'v1', 'версия текста сохранена');

-- Повторная уборка: файл, удалённый раньше срока ссылки на загрузку, удаляется ещё раз
set local role service_role; select homework_purge_done(array(select id from homework_purge_list(100))); reset role;
select is((select count(*)::int from homework_purge_list(100)), 0, 'после уборки список пуст');
update homework_submissions set link_at = link_at - interval '4 hours', file_deleted_at = file_deleted_at - interval '3 hours' where id = pg_temp.v('off');
select is((select array_agg(id || ' ' || link_open) from homework_purge_list(100)), array[pg_temp.v('off') || ' false'], 'В9: когда ссылка истекла, удаляется и заглушка');
select is(homework_purge_done(array[pg_temp.v('off')]), 1, 'вторая уборка записана');
select is((select count(*)::int from homework_purge_list(100)), 0, 'третьей не будет');

-- Новый режим согласий и новая версия документа: доступ приостановлен, но видео и разрешение не удаляются
select pg_temp.send('d1', 'near', 'paused');
reset role;
insert into consent_doc_versions (id, consent_type, version, effective_from) values (pg_temp.id('71'), 'data_processing', 'hw-1', now() - interval '2 days');
select set_config('request.jwt.claims', '', true); -- режим меняет только владелец базы
insert into club_settings (club_id, key, scope, value) values (pg_temp.id('c1'), 'consent.mode', '', 'all');
select is(homework_consent_ok(pg_temp.id('f1')), false, 'новый режим: пока согласие не принято, видео закрыто');
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('paused')), 0, 'новый режим: видео не удаляется');
select is((select status from homework_submissions where id = pg_temp.v('paused')), 'pending', 'и остаётся на проверке');
select is((select count(*)::int from homework_video_consents where player_id = pg_temp.id('f1') and granted), 2, 'разрешения на месте');
select pg_temp.act('d1'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('71'));
select pg_temp.act('d2'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('71'));
reset role;
select is(homework_consent_ok(pg_temp.id('f1')), true, 'после принятия видео снова доступно');
insert into consent_doc_versions (id, consent_type, version, effective_from) values (pg_temp.id('72'), 'data_processing', 'hw-2', now() - interval '1 day');
select is(homework_consent_ok(pg_temp.id('f1')), false, 'новая версия документа: доступ приостановлен');
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('paused')), 0, 'новая версия: видео не удаляется');
-- старая отметка об отзыве, после которой родитель принял согласие, отзывом не считается
update player_guardians set consent_revoked_at = now() - interval '9 days' where player_id = pg_temp.id('f1');
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('paused')), 0, 'старая отметка об отзыве видео не удаляет');
update player_guardians set consent_revoked_at = null where player_id = pg_temp.id('f1');
-- настоящий отзыв по новой модели: один родитель, затем второй
select pg_temp.act('d2'); select revoke_consent(pg_temp.id('f1'));
reset role;
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('paused')), 0, 'отзыв одного: разрешение другого действует, видео остаётся');
select pg_temp.act('d1'); select revoke_consent(pg_temp.id('f1'));
reset role;
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('paused')), 1, 'отозвали оба: видео на удаление');
select set_config('request.jwt.claims', '', true); -- режим меняет только владелец базы
update club_settings set value = 'off' where club_id = pg_temp.id('c1') and key = 'consent.mode';
select pg_temp.act('d1'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('72')); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.act('d2'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('72')); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
reset role;

-- Отозвано общее согласие: видео уходят на удаление, прежнее разрешение не возвращается вместе с доступом
select pg_temp.send('d1', 'near', 'lost');
reset role;
update player_guardians set consent_revoked_at = now() where player_id = pg_temp.id('f1');
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('lost')), 1, 'Д5: без общего согласия видео в списке на удаление');
select is((select status from homework_submissions where id = pg_temp.v('lost')), 'withdrawn', 'и снято с проверки');
update player_guardians set consent_revoked_at = null where player_id = pg_temp.id('f1');
select is(homework_consent_ok(pg_temp.id('f1')), false, 'после возврата доступа нужно новое разрешение на видео');
select pg_temp.act('b1');
select throws_ok($$select homework_video_path(pg_temp.v('lost'))$$, '42501', 'forbidden', 'тренер прежнее видео не видит');
-- отказ второго родителя переживает потерю доступа
select pg_temp.act('d1'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f1'), false, null);
reset role;
update player_guardians set consent_revoked_at = now() where user_id = pg_temp.id('d2');
select count(*) from homework_purge_list(100);
update player_guardians set consent_revoked_at = null where user_id = pg_temp.id('d2');
select is(homework_consent_ok(pg_temp.id('f1')), false, 'отказ родителя сохраняется после возврата доступа');
select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.send('d1', 'near', 'gone');
reset role;
-- связь удалена (erase_parent удаляет её так же)
delete from player_guardians where player_id = pg_temp.id('f1');
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('gone')), 1, 'Д5: связь с родителем удалена, видео тоже');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('f1'), pg_temp.id('d1'), 'hw', now());

-- отозван доступ родителя (общее согласие)
reset role;
update player_guardians set consent_revoked_at = now() where player_id = pg_temp.id('f1');
select pg_temp.act('d1');
select throws_ok($$select homework_player(pg_temp.id('f1'))$$, '42501', 'forbidden', 'родитель без доступа не видит заданий');
select pg_temp.act('e1');
select throws_ok($$select homework_player(pg_temp.id('f1'))$$, '42501', 'forbidden', 'и ребёнок тоже');

-- ===== Независимое ревью 23.12: согласие и права на каждой стадии отправки =====
reset role;
update player_guardians set consent_revoked_at = null where player_id = pg_temp.id('f1');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('f1'), pg_temp.id('d2'), 'hw', now()) on conflict do nothing;
delete from homework_submissions where player_id = pg_temp.id('f1') and status in ('withdrawn', 'expired', 'failed');
delete from homework_video_consents where player_id = pg_temp.id('f1');
-- суточный предел здесь не проверяется: прежние попытки считаем вчерашними
create function pg_temp.yesterday() returns void language sql security definer as $$ update public.homework_submissions set created_at = created_at - interval '2 days', link_at = link_at - interval '2 days' where player_id = pg_temp.id('f1') and status in ('withdrawn', 'failed') $$;
create function pg_temp.start(who text, name text) returns void language plpgsql as $$
begin
  perform pg_temp.yesterday();
  perform pg_temp.act(who);
  insert into t values (name, (homework_submit_begin(pg_temp.id('f1'), pg_temp.v('near'), 1000, 'video/mp4') ->> 'id')::uuid);
end $$;
create function pg_temp.finish_as_server(name text, size bigint default 1000) returns text language plpgsql as $$
begin
  perform set_config('role', 'service_role', true);
  return homework_submit_finish(pg_temp.v(name), true, size);
end $$;
create function pg_temp.status_of(name text) returns text language sql security definer as $$ select status from public.homework_submissions where id = (select v from t where k = name) $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

select pg_temp.act('d1'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
-- смена аккаунта во время отправки
select pg_temp.start('d1', 'acc');
select pg_temp.act('d2'); select throws_ok($$select homework_upload_path(pg_temp.v('acc'))$$, '42501', 'forbidden', 'В10: второй родитель не завершает чужую отправку');
select pg_temp.act('e1'); select throws_ok($$select homework_upload_path(pg_temp.v('acc'))$$, '42501', 'forbidden', 'В10: и ребёнок тоже');
select pg_temp.act('d1'); select lives_ok($$select homework_upload_path(pg_temp.v('acc'))$$, 'В10: начавший отправку завершает');
-- неполный файл
select is(pg_temp.finish_as_server('acc', 999), 'failed', 'В2: размер меньше заявленного: файл не принят');
reset role;
select is(pg_temp.status_of('acc'), 'failed', 'В2: неполный файл тренеру не попадает');
-- отзыв и повторное разрешение видео между загрузкой и завершением
select pg_temp.start('d1', 'again');
select homework_consent_set(pg_temp.id('f1'), false, null); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select throws_ok($$select homework_upload_path(pg_temp.v('again'))$$, '22023', 'not uploading', 'В10: новое разрешение не продолжает прежнюю отправку');
select throws_ok($$select pg_temp.finish_as_server('again')$$, '22023', 'not uploading', 'В10: и сервер её не завершает');
-- отозвано общее согласие, затем принято снова, уборка между ними не запускалась
select pg_temp.start('d1', 'fast');
reset role;
update player_guardians set consent_revoked_at = now() where player_id = pg_temp.id('f1') and user_id = pg_temp.id('d1');
select is(pg_temp.status_of('fast'), 'withdrawn', 'Д5: отзыв общего согласия сразу снимает отправку');
update player_guardians set consent_revoked_at = null where player_id = pg_temp.id('f1') and user_id = pg_temp.id('d1');
select is(homework_consent_ok(pg_temp.id('f1')), false, 'Д5: возврат доступа без уборки прежнее разрешение не оживляет');
-- то же через удаление связи
select pg_temp.act('d1'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.start('d1', 'unlink');
reset role;
delete from player_guardians where player_id = pg_temp.id('f1') and user_id = pg_temp.id('d1');
select is(pg_temp.status_of('unlink'), 'withdrawn', 'Д5: удаление связи сразу снимает отправку');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('f1'), pg_temp.id('d1'), 'hw', now());
select is(homework_consent_ok(pg_temp.id('f1')), false, 'Д5: новая связь прежнее разрешение не оживляет');
-- и через функцию отзыва приложения
select set_config('request.jwt.claims', '', true);
update club_settings set value = 'all' where club_id = pg_temp.id('c1') and key = 'consent.mode';
select pg_temp.act('d1'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('72')); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.start('d1', 'model');
select revoke_consent(pg_temp.id('f1'));
select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('72'));
reset role;
select is(pg_temp.status_of('model') || ',' || homework_consent_ok(pg_temp.id('f1'))::text, 'withdrawn,false', 'Д5: отзыв и повторное принятие в приложении: отправка снята, разрешение не вернулось');
-- доступ отправителя пропал, но разрешение даёт другой родитель
select pg_temp.act('d1'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.act('d2'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('72')); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.start('d1', 'lostacc');
select revoke_consent(pg_temp.id('f1'));
select is(pg_temp.finish_as_server('lostacc'), 'withdrawn', 'В10: отправитель потерял доступ: видео не передаётся');
-- новая версия документа приостановила доступ во время загрузки
select pg_temp.start('d2', 'susp');
reset role;
insert into consent_doc_versions (id, consent_type, version, effective_from) values (pg_temp.id('73'), 'data_processing', 'hw-3', now() - interval '1 hour');
select is(pg_temp.finish_as_server('susp'), 'withdrawn', 'В10: доступ приостановлен: видео не передаётся');
reset role;
select set_config('request.jwt.claims', '', true);
update club_settings set value = 'off' where club_id = pg_temp.id('c1') and key = 'consent.mode';
-- раздел выключен во время загрузки
select pg_temp.start('d2', 'offmid');
select pg_temp.act('a1'); select homework_set_enabled(false);
select is(pg_temp.finish_as_server('offmid'), 'withdrawn', 'В10: раздел выключен: видео не передаётся');
select pg_temp.act('a1'); select homework_set_enabled(true);
-- отказ связанного родителя действует и при его приостановленном доступе
select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
reset role;
insert into homework_video_consents (player_id, parent_id, granted, text_version) values (pg_temp.id('f1'), pg_temp.id('d1'), false, 'v1')
  on conflict (player_id, parent_id) do update set granted = false;
update player_guardians set consent_revoked_at = now() where player_id = pg_temp.id('f1') and user_id = pg_temp.id('d1');
select is(homework_consent_ok(pg_temp.id('f1')), false, 'Д5: отказ родителя не теряется, пока его доступ закрыт');

-- Д7: доступ родителя, давшего разрешение, приостановлен. Тренеру и администратору видео закрыто, а семья с собственным действующим доступом
-- смотрит своё видео как раньше
delete from homework_submissions where player_id = pg_temp.id('f1');
delete from homework_video_consents where player_id = pg_temp.id('f1');
update player_guardians set consent_revoked_at = null where player_id = pg_temp.id('f1');
select pg_temp.act('d1'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('73')); select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select pg_temp.send('d1', 'near', 'hold');
reset role;
insert into consent_doc_versions (id, consent_type, version, effective_from) values (pg_temp.id('74'), 'data_processing', 'hw-4', now() - interval '30 minutes');
select set_config('request.jwt.claims', '', true);
update club_settings set value = 'all' where club_id = pg_temp.id('c1') and key = 'consent.mode';
select pg_temp.act('d2'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('74'));
select is((homework_player(pg_temp.id('f1')) ->> 'consent') || ',' || (homework_player(pg_temp.id('f1')) #>> '{history,0,has_video}'), 'false,true', 'Д7: второй родитель видит, что разрешение не действует, а видео хранится');
select lives_ok($$select homework_video_path(pg_temp.v('hold'))$$, 'Д7: второй родитель со своим доступом смотрит видео ребёнка');
select throws_ok($$select homework_submit_begin(pg_temp.id('f1'), pg_temp.id('12'), 10, 'video/mp4')$$, '22023', 'consent required', 'Д7: но новое видео не отправить');
select pg_temp.act('e1');
select lives_ok($$select homework_video_path(pg_temp.v('hold'))$$, 'Д7: ребёнок смотрит своё видео');
select pg_temp.act('d1');
select throws_ok($$select homework_video_path(pg_temp.v('hold'))$$, '42501', 'forbidden', 'Д7: родителю без действующего доступа видео закрыто');
select pg_temp.act('b1');
select throws_ok($$select homework_video_path(pg_temp.v('hold'))$$, '42501', 'forbidden', 'Д7: тренеру видео закрыто');
select is((homework_queue() ->> 'total')::int, 0, 'Д7: и в очереди его нет');
select pg_temp.act('a1');
select throws_ok($$select homework_video_path(pg_temp.v('hold'))$$, '42501', 'forbidden', 'Д7: администратору видео закрыто');
select pg_temp.act('d1'); select accept_consent(pg_temp.id('f1'), 'data_processing', pg_temp.id('74'));
select pg_temp.act('b1');
select lives_ok($$select homework_video_path(pg_temp.v('hold'))$$, 'Д7: родитель принял новую версию: тренер снова смотрит');
select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f1'), false, 'v1');
select throws_ok($$select homework_video_path(pg_temp.v('hold'))$$, '42501', 'forbidden', 'Д7: отзыв разрешения любым родителем закрывает видео и семье');
reset role;
select is((select count(*)::int from homework_purge_list(100) where id = pg_temp.v('hold')), 1, 'Д7: и ставит его на удаление');
select set_config('request.jwt.claims', '', true);
update club_settings set value = 'off' where club_id = pg_temp.id('c1') and key = 'consent.mode';
delete from homework_video_consents where player_id = pg_temp.id('f1');
select pg_temp.act('d2'); select homework_consent_set(pg_temp.id('f1'), true, 'v1');

-- В12, В13: пределы хранилища и числа видео. Схемы storage в проверочной базе нет, поэтому таблица файлов создаётся здесь
reset role;
delete from homework_submissions where player_id in (pg_temp.id('f1'), pg_temp.id('f3'));
delete from homework_video_consents where player_id = pg_temp.id('f3');
delete from player_guardians where player_id = pg_temp.id('f3');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('f3'), pg_temp.id('d3'), 'hw', now());
insert into homework_video_consents (player_id, parent_id, granted, text_version) values (pg_temp.id('f3'), pg_temp.id('d3'), true, 'v1');
update players set status = 'active' where id = pg_temp.id('f3');
insert into club_settings as s (club_id, key, scope, value) values (pg_temp.id('c1'), 'homework.enabled', '', 'on') on conflict (club_id, key, scope) do update set value = 'on';
insert into homework_tasks (id, club_id, skill, level, title, status) select pg_temp.id('8' || g), pg_temp.id('c1'), 'fitness', 1, 'Предел ' || g, 'published' from generate_series(1, 5) g;
create function pg_temp.begin_as(tk text, bytes bigint) returns uuid language sql as $$ select (homework_submit_begin(pg_temp.id('f3'), pg_temp.id(tk), bytes, 'video/mp4') ->> 'id')::uuid $$;
grant execute on function pg_temp.begin_as(text, bigint) to authenticated;
select is(homework_storage_free(), 700000000::bigint, 'В12: пустое хранилище: свободно ровно 700 000 000 байт');
create schema if not exists storage;
create table if not exists storage.objects (bucket_id text, name text, metadata jsonb);
create function pg_temp.obj(k0 text, bytes bigint) returns void language sql security definer as $$
  delete from storage.objects where name = (select storage_path from public.homework_submissions where id = (select v from t where k = k0));
  insert into storage.objects select 'homework', storage_path, jsonb_build_object('size', bytes) from public.homework_submissions where id = (select v from t where k = k0) $$;
create function pg_temp.fill(bucket text, bytes bigint) returns void language sql security definer as $$
  delete from storage.objects where name = 'fill'; insert into storage.objects values (bucket, 'fill', jsonb_build_object('size', bytes)) $$;
create function pg_temp.free() returns bigint language sql security definer as $$ select public.homework_storage_free() $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;
select pg_temp.act('d3');
select throws_ok($$select pg_temp.begin_as('81', 52428801)$$, '22023', 'video too large', 'В1: 50 МБ и один байт не принимаются');
insert into t values ('lim1', pg_temp.begin_as('81', 1000));
select is(pg_temp.free(), 700000000 - 52428800::bigint, 'В12: под ссылку занято 50 МБ, сколько бы семья ни заявила');
insert into t values ('lim2', pg_temp.begin_as('82', 52428800)), ('lim3', pg_temp.begin_as('83', 1000));
select throws_ok($$select pg_temp.begin_as('84', 1000)$$, '22023', 'too many videos', 'В13: незавершённые загрузки занимают место в пределе трёх видео');
select is(pg_temp.free(), 700000000 - 3 * 52428800::bigint, 'В12: место под начатые загрузки занято сразу');
select pg_temp.obj('lim1', 52428800);
select is(pg_temp.free(), 700000000 - 3 * 52428800::bigint, 'В12: дошедший файл не считается дважды');
select pg_temp.obj('lim1', 1000);
select is(pg_temp.free(), 700000000 - 2 * 52428800 - 1000::bigint, 'В12: у дошедшего файла считается настоящий размер');
reset role;
update storage.objects set metadata = null;
select is(pg_temp.free(), 700000000 - 3 * 52428800::bigint, 'В12: размер ещё не записан: считается наибольший');
select pg_temp.obj('lim1', 1000);
-- отзыв ссылку не отменяет
select pg_temp.act('d3');
select homework_withdraw(pg_temp.v('lim2'));
select is(pg_temp.free(), 700000000 - 2 * 52428800 - 1000::bigint, 'В12: отправку отозвали, но ссылка действует: место держится');
select throws_ok($$select pg_temp.begin_as('84', 1000)$$, '22023', 'too many videos', 'В13: снять отправку и сразу занять новое место нельзя');
select pg_temp.obj('lim2', 52428800);
select is(pg_temp.free(), 700000000 - 2 * 52428800 - 1000::bigint, 'В12: поздний файл по отозванной ссылке укладывается в занятое место');
reset role; delete from storage.objects where metadata ->> 'size' = '52428800';
select is(pg_temp.free(), 700000000 - 2 * 52428800 - 1000::bigint, 'В12: файл удалён, а ссылка жива: место снова держится');
select pg_temp.obj('lim2', 1);
select is(pg_temp.free(), 700000000 - 52428800 - 1001::bigint, 'В9: заглушка закрывает ссылку и освобождает место');
select pg_temp.act('d3');
select lives_ok($$insert into t values ('lim4', pg_temp.begin_as('84', 40000000))$$, 'В13: после уборки можно отправить другое видео');
reset role;
-- обе границы, до байта: проверяем, начав последнюю возможную загрузку
delete from homework_submissions where id = pg_temp.v('lim4');
delete from t where k = 'lim4';
update homework_submissions set link_at = now() - interval '3 hours', purge_after = now() - interval '1 minute' where id = pg_temp.v('lim3');
delete from storage.objects;
select pg_temp.obj('lim1', 1000), pg_temp.obj('lim2', 1);
select is(pg_temp.free(), 700000000 - 1001::bigint, 'В12: брошенная загрузка через 3 часа место не держит');
select pg_temp.fill('homework', 700000000 - 1001 - 52428799);
select pg_temp.act('d3');
select throws_ok($$select pg_temp.begin_as('84', 1)$$, '22023', 'storage full', 'В12: 700 МБ: не хватает одного байта до полного видео');
select pg_temp.fill('photos', 1000000000 - 1001 - 52428799);
select throws_ok($$select pg_temp.begin_as('84', 1)$$, '22023', 'storage full', 'В12: 1 ГБ на все файлы: не хватает одного байта');
reset role;
select is((select count(*)::int from homework_submissions where player_id = pg_temp.id('f3')), 3, 'В12: отказ не оставляет строки');
select pg_temp.fill('photos', 100000000);
select is(pg_temp.free(), 700000000 - 1001::bigint, 'В12: другие файлы клуба видео не мешают, пока общий предел далеко');
select pg_temp.fill('photos', 1000000000 - 1001 - 52428800);
select pg_temp.act('d3');
select lives_ok($$insert into t values ('all', pg_temp.begin_as('84', 1))$$, 'В12: 1 ГБ: ровно в остаток проходит');
reset role;
select pg_temp.obj('all', 52428800);
select is((select sum((metadata ->> 'size')::bigint) from storage.objects), 1000000000::numeric, 'В12: даже наибольший файл вместо заявленного байта не выводит за 1 ГБ');
delete from homework_submissions where id = pg_temp.v('all'); delete from storage.objects;
select pg_temp.obj('lim1', 1000), pg_temp.obj('lim2', 1), pg_temp.fill('homework', 700000000 - 1001 - 52428800);
select pg_temp.act('d3');
select lives_ok($$insert into t values ('lim4', pg_temp.begin_as('84', 40000000))$$, 'В12: 700 МБ: ровно в остаток проходит; брошенные загрузки в пределе трёх не мешают');
-- повтор держит то же место; если общий предел уже превышен другими файлами, ссылка не продлевается
select is(pg_temp.begin_as('84', 40000000), pg_temp.v('lim4'), 'В12: повтор при полном хранилище продолжает ту же отправку');
select pg_temp.fill('photos', 990000000);
select throws_ok($$select pg_temp.begin_as('84', 40000000)$$, '22023', 'storage full', 'В12: общий предел превышен: повтор не продлевает ссылку');
reset role;
select is((select homework_submit_finish(id, true, size_bytes) from homework_submissions where player_id = pg_temp.id('f3') and task_id = pg_temp.id('83')), 'failed', 'В13: загрузка с истёкшим сроком не завершается в обход предела');
select is(homework_submit_finish(pg_temp.v('lim4'), true, 40000000), 'pending', 'В12: начатая отправка завершается и при полном хранилище');
select is((select purge_after - submitted_at from homework_submissions where id = pg_temp.v('lim4')), interval '60 days', 'непроверенное хранится 60 дней');
select pg_temp.act('a1');
select homework_review(pg_temp.v('lim4'), true, 3, null);
reset role;
select is((select purge_after - reviewed_at from homework_submissions where id = pg_temp.v('lim4')), interval '30 days', 'проверенное хранится 30 дней');
-- В5: отмена решения не продлевает хранение: видео снова ждёт проверки, но не дольше 60 дней от отправки
update homework_submissions set submitted_at = now() - interval '50 days', reviewed_at = now() - interval '1 day', purge_after = now() + interval '29 days' where id = pg_temp.v('lim4');
select pg_temp.act('a1');
select lives_ok($$select homework_review_cancel(pg_temp.v('lim4'))$$, 'В5: на 50-й день решение отменяется');
reset role;
select is((select status || ' ' || (purge_after - submitted_at)::text from homework_submissions where id = pg_temp.v('lim4')), 'pending 60 days', 'В5: после отмены действует прежняя граница 60 дней от отправки');
select pg_temp.act('a1');
select homework_review(pg_temp.v('lim4'), true, 3, null);
reset role;
select is((select purge_after - reviewed_at from homework_submissions where id = pg_temp.v('lim4')), interval '30 days', 'В5: новая проверка: 30 дней от неё');
update homework_submissions set submitted_at = now() - interval '61 days', reviewed_at = now() - interval '5 days', purge_after = now() + interval '25 days' where id = pg_temp.v('lim4');
select pg_temp.act('a1');
select throws_ok($$select homework_review_cancel(pg_temp.v('lim4'))$$, '22023', 'cannot cancel review', 'В5: после 60 дней от отправки решение не отменить');
reset role;
select is((select status || ' ' || (purge_after = now() + interval '25 days')::text from homework_submissions where id = pg_temp.v('lim4')), 'accepted true', 'В5: отказ ничего не меняет');

-- В13: отмена решения не создаёт четвёртую работу
delete from homework_submissions where player_id = pg_temp.id('f3'); delete from storage.objects;
select pg_temp.act('d3'); insert into t values ('ca', pg_temp.begin_as('81', 1000));
reset role; select pg_temp.obj('ca', 1000), homework_submit_finish(pg_temp.v('ca'), true, 1000);
select pg_temp.act('a1'); select homework_review(pg_temp.v('ca'), true, 3, 'Молодец');
select pg_temp.act('d3'); insert into t values ('cb', pg_temp.begin_as('82', 1000)), ('cc', pg_temp.begin_as('83', 1000)), ('cd', pg_temp.begin_as('84', 1000));
reset role; select pg_temp.obj(k, 1000), homework_submit_finish(pg_temp.v(k), true, 1000) from unnest(array['cb', 'cc']) k;
create temp table ca_before as select s::text as h, (select string_agg(l::text, ',' order by l.id) from points_ledger l where l.source_id = s.id) as p from homework_submissions s where s.id = pg_temp.v('ca');
select pg_temp.act('a1');
select throws_ok($$select homework_review_cancel(pg_temp.v('ca'))$$, '22023', 'three videos already', 'В13: два видео ждут, третье загружается: отмена решения отклонена');
reset role; select pg_temp.obj('cd', 1000), homework_submit_finish(pg_temp.v('cd'), true, 1000);
select pg_temp.act('a1');
select throws_ok($$select homework_review_cancel(pg_temp.v('ca'))$$, '22023', 'three videos already', 'В13: три видео ждут проверки: отмена решения отклонена');
reset role;
select ok((select b.h = s::text and b.p is not distinct from (select string_agg(l::text, ',' order by l.id) from points_ledger l where l.source_id = s.id)
             from ca_before b, homework_submissions s where s.id = pg_temp.v('ca')), 'В13: отказ не меняет оценку, баллы и срок хранения');
select pg_temp.act('a1'); select homework_review(pg_temp.v('cb'), false, null, 'Ещё раз');
select lives_ok($$select homework_review_cancel(pg_temp.v('ca'))$$, 'В13: место освободилось: решение отменяется');
reset role;
select is((select count(*)::int from homework_submissions where player_id = pg_temp.id('f3') and status = 'pending'), 3, 'В13: на проверке ровно три');
select pg_temp.act('a1');
select throws_ok($$select homework_review_cancel(pg_temp.v('cb'))$$, '22023', 'three videos already', 'В13: вторая отмена уже не помещается');
reset role;

-- В12: плохая связь: повторы одной отправки держат место один раз, иначе одна семья остановила бы загрузку всему клубу
delete from homework_submissions where player_id = pg_temp.id('f3'); delete from storage.objects;
select pg_temp.act('d3');
select lives_ok($$select pg_temp.begin_as('85', 1000 + g) from generate_series(1, 12) g$$, 'двенадцать попыток одного видео не упираются в суточный предел');
reset role;
select is((select count(*) || ' ' || min(size_bytes) from homework_submissions where player_id = pg_temp.id('f3')), '1 1012', 'В12: повтор получает тот же путь, размер берётся последний');
select is(pg_temp.free(), 700000000 - 52428800::bigint, 'В12: повторы занимают место один раз');
insert into t select 'late', id from homework_submissions where player_id = pg_temp.id('f3');
update homework_submissions set link_at = now() - interval '2 hours' where id = pg_temp.v('late');
select pg_temp.act('d3'); select pg_temp.begin_as('85', 1000);
reset role;
select is((select link_at = now() and purge_after = now() + interval '3 hours' from homework_submissions where id = pg_temp.v('late')), true, 'В12: новая ссылка держит место заново три часа');
-- файл по прежней ссылке дошёл поздно: следующая попытка идёт новым путём, прежний файл уходит на удаление и до него считается
select pg_temp.obj('late', 1000);
select pg_temp.act('d3'); insert into t values ('next', pg_temp.begin_as('85', 1000));
reset role;
select isnt(pg_temp.v('next'), pg_temp.v('late'), 'В12: по занятому пути вторая запись невозможна, поэтому путь новый');
select is(pg_temp.free(), 700000000 - 52428800 - 1000::bigint, 'В12: поздний файл и новая загрузка считаются вместе');
set local role service_role;
select is((select link_open from homework_purge_list(100) where id = pg_temp.v('late')), true, 'В9: поздний файл уходит на удаление сразу');
reset role;
select * from finish();
rollback;
