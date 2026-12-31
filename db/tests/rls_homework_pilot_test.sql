-- pgTAP: пробный запуск домашних заданий для выбранных групп (0413). Условия: docs/HOMEWORK_ACCEPTANCE.md, П1–П7.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(t text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0413-' || lpad(t, 12, '0'))::uuid $$;
insert into clubs (id, name) values (pg_temp.id('c1'), 'Клуб'), (pg_temp.id('c2'), 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (pg_temp.id('a1'), 41301, 'Админ', true, pg_temp.id('c1'), true), (pg_temp.id('a2'), 41302, 'Админ 2', true, pg_temp.id('c2'), true),
  (pg_temp.id('b1'), 41303, 'Тренер', false, pg_temp.id('c1'), true), (pg_temp.id('d1'), 41304, 'Мама', false, pg_temp.id('c1'), true),
  (pg_temp.id('d2'), 41305, 'Папа другого клуба', false, pg_temp.id('c2'), true), (pg_temp.id('e1'), 41306, 'Ребёнок', false, pg_temp.id('c1'), true);
insert into groups (id, club_id, name) values (pg_temp.id('91'), pg_temp.id('c1'), 'U9'), (pg_temp.id('92'), pg_temp.id('c1'), 'U11'), (pg_temp.id('93'), pg_temp.id('c2'), 'U9');
insert into coach_groups (user_id, group_id) values (pg_temp.id('b1'), pg_temp.id('91')), (pg_temp.id('b1'), pg_temp.id('92'));
insert into players (id, club_id, group_id, full_name) values
  (pg_temp.id('f1'), pg_temp.id('c1'), pg_temp.id('91'), 'Старший'), (pg_temp.id('f2'), pg_temp.id('c1'), pg_temp.id('92'), 'Младший'),
  (pg_temp.id('f3'), pg_temp.id('c1'), null, 'Без группы'), (pg_temp.id('f4'), pg_temp.id('c2'), pg_temp.id('93'), 'Из другого клуба');
insert into consent_versions (version, coach_contacts) values ('hwp', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
  select pg_temp.id('f' || n), pg_temp.id('d1'), 'hwp', now() from generate_series(1, 3) n;
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('f4'), pg_temp.id('d2'), 'hwp', now());
insert into child_links (user_id, player_id) values (pg_temp.id('e1'), pg_temp.id('f1'));
insert into homework_tasks (id, club_id, skill, level, title, status) values
  (pg_temp.id('11'), pg_temp.id('c1'), 'passing', 1, 'Пас', 'published'), (pg_temp.id('12'), pg_temp.id('c2'), 'passing', 1, 'Пас', 'published');
create function pg_temp.act(t text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(t), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.begin_as(pl text, tk text) returns uuid language sql as $$ select (homework_submit_begin(pg_temp.id(pl), pg_temp.id(tk), 10, 'video/mp4') ->> 'id')::uuid $$;
-- включить с тем состоянием, которое администратор видит сейчас
create function pg_temp.show(g uuid[]) returns void language sql volatile as $$ select homework_show(g, homework_state() ->> 'audience') $$;
create temp table t (k text primary key, v uuid);
create temp table seen (k text primary key, v text);
grant all on seen to authenticated;
grant all on t to authenticated, service_role;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- П1: права и проверка списка
select pg_temp.act('b1');
select throws_ok($$select homework_show(array[pg_temp.id('91')], 'off|all|0')$$, '42501', 'forbidden', 'П1: тренер не выбирает группы');
select pg_temp.act('d1');
select throws_ok($$select homework_show(null, 'off|all|0')$$, '42501', 'forbidden', 'П1: родитель не выбирает группы');
select throws_ok($$select homework_on_for(pg_temp.id('f1'))$$, '42501', null, 'П1: внутренняя проверка приложению закрыта');
select pg_temp.act('a1');
select throws_ok($$select homework_show('{}'::uuid[], 'off|all|0')$$, '22023', 'choose groups', 'П1: пустой список не принимается');
select throws_ok($$select homework_show(array[pg_temp.id('91'), pg_temp.id('93')], 'off|all|0')$$, '42501', 'forbidden', '[public.homework_show(uuid[],text)] cross-club');
select throws_ok($$select homework_show(array[pg_temp.id('91'), null], 'off|all|0')$$, '42501', 'forbidden', 'П1: пустой элемент не принимается');
select is(homework_state() -> 'groups', 'null'::jsonb, 'П1: отказы ничего не записали');

-- П3: включение и список групп одним действием, только если состояние не изменилось
select is(homework_state() ->> 'audience', 'off|all|0', 'П3: администратор видит состояние');
select throws_ok($$select homework_show(array[pg_temp.id('91')], null)$$, '22023', 'audience changed', 'П3: без увиденного состояния отказ');
select throws_ok($$select homework_show(array[pg_temp.id('91')], 'on|all|0')$$, '22023', 'audience changed', 'П3: устаревшее состояние: отказ');
select is(homework_state() ->> 'audience', 'off|all|0', 'П3: отказ ничего не записал');
select lives_ok($$select homework_show(array[pg_temp.id('91'), pg_temp.id('91')], 'off|all|0')$$, '[public.homework_show(uuid[],text)] direct');
select matches(homework_state() ->> 'audience', '^on\|' || pg_temp.id('91') || '\|\d+$', 'П3: включён и показан одной группе, группа записана один раз');
-- второй администратор со старым экраном «выключено, весь клуб»
select throws_ok($$select homework_show(null, 'off|all|0')$$, '22023', 'audience changed', 'П3: старый экран не открывает раздел всему клубу');
select homework_set_enabled(false);
insert into seen select 'off', homework_state() ->> 'audience';
select pg_temp.show(array[pg_temp.id('91')]); select homework_set_enabled(false);
select is(regexp_replace(homework_state() ->> 'audience', '\d+$', ''), (select regexp_replace(v, '\d+$', '') from seen where k = 'off'), 'П3: раздел включили и снова выключили, выбор прежний');
select throws_ok($$select homework_show(array[pg_temp.id('91')], (select v from seen where k = 'off'))$$, '22023', 'audience changed', 'П3: но старое подтверждение его не включает');
select pg_temp.show(null); insert into seen select 'all', homework_state() ->> 'audience';
select pg_temp.show(array[pg_temp.id('91')]); select pg_temp.show(null);
select throws_ok($$select homework_show(array[pg_temp.id('92')], (select v from seen where k = 'all'))$$, '22023', 'audience changed', 'П3: группу выбрали и вернули весь клуб: старое подтверждение отклонено');
select pg_temp.show(array[pg_temp.id('91')]); select homework_set_enabled(false);
-- часы сервера перевели назад: время прежней записи осталось самым поздним, но старое подтверждение всё равно отклонено
reset role;
set local session_replication_role = replica;
update club_settings set changed_at = now() + interval '1 day' where club_id = pg_temp.id('c1') and key = 'homework.groups';
set local session_replication_role = origin;
select pg_temp.act('a1'); insert into seen select 'clock', homework_state() ->> 'audience';
select pg_temp.show(array[pg_temp.id('91')]); select homework_set_enabled(false);
select throws_ok($$select homework_show(array[pg_temp.id('91')], (select v from seen where k = 'clock'))$$, '22023', 'audience changed', 'П3: перевод часов не оживляет старое подтверждение');
select is(homework_state() ->> 'enabled', 'false', 'П3: раздел остался выключен');
select pg_temp.act('b1');
select is(homework_state() ->> 'audience', null, 'П3: тренеру состояние для включения не отдаётся');
select pg_temp.act('d1');
select is(homework_state() -> 'players', '[]'::jsonb, 'П3: до включения семьи раздел не видят');
select throws_ok($$select homework_audience(pg_temp.id('c1'))$$, '42501', null, 'П3: внутренняя функция приложению закрыта');
select throws_ok($$select homework_admin_still(pg_temp.id('c1'))$$, '42501', null, 'П3: и проверка права тоже');
select pg_temp.act('a1'); select pg_temp.show(array[pg_temp.id('91')]);
select pg_temp.act('a2'); select homework_set_enabled(true);

-- П2, П6: кто видит
select pg_temp.act('d1');
select is(homework_state() -> 'players', jsonb_build_array(pg_temp.id('f1')), 'П6: раздел только у ребёнка из выбранной группы');
select is(homework_state() -> 'groups', 'null'::jsonb, 'семья список групп не получает');
select is(homework_player(pg_temp.id('f1')) ->> 'enabled', 'true', 'П2: выбранная группа видит раздел');
select is(jsonb_array_length(homework_player(pg_temp.id('f1')) -> 'tasks'), 1, 'П2: и задания');
select is(homework_player(pg_temp.id('f2')) ->> 'enabled', 'false', 'П2: другая группа не видит');
select is(jsonb_array_length(homework_player(pg_temp.id('f2')) -> 'tasks'), 0, 'П2: и заданий не получает');
select is(homework_player(pg_temp.id('f3')) ->> 'enabled', 'false', 'П2: игрок без группы не видит');
select throws_ok($$select pg_temp.begin_as('f2', '11')$$, '22023', 'homework is off', 'П2: другая группа не отправляет');
select throws_ok($$select pg_temp.begin_as('f3', '11')$$, '22023', 'homework is off', 'П2: игрок без группы не отправляет');
select homework_consent_set(pg_temp.id('f1'), true, 'v1');
select is(homework_state() -> 'players', jsonb_build_array(pg_temp.id('f1')), 'П6: разрешение для одного ребёнка не открывает вход у другого');
select lives_ok($$insert into t values ('mid', pg_temp.begin_as('f1', '11'))$$, 'П2: выбранная группа отправляет');
select pg_temp.act('e1');
select is(homework_state() -> 'players', jsonb_build_array(pg_temp.id('f1')), 'П2: ребёнок видит свой раздел');
select pg_temp.act('d2');
select is(homework_state() -> 'players', jsonb_build_array(pg_temp.id('f4')), 'П7: в другом клубе без списка раздел у всех');

-- П4: сообщения
select pg_temp.act('b1');
select is(homework_state() -> 'groups', jsonb_build_array(pg_temp.id('91')), 'тренер видит, кому показан раздел');
select is(homework_assign(pg_temp.id('11'), array[pg_temp.id('91'), pg_temp.id('92')], null, null), 2, 'П4: назначить можно обеим группам');
reset role;
select is((select array_agg(player_ids) from notifications where kind = 'homework_assigned' and user_id = pg_temp.id('d1'))::text,
  array[array[pg_temp.id('f1')]]::text, 'П4: сообщение только о ребёнке из выбранной группы');

-- П5: группу убрали во время загрузки
select pg_temp.act('a1'); select pg_temp.show(array[pg_temp.id('92')]);
set local role service_role;
select is(homework_submit_finish((select v from t where k = 'mid'), true, 10), 'withdrawn', 'П5: начатая отправка тренеру не передаётся');
select pg_temp.act('a1'); select pg_temp.show(array[pg_temp.id('91')]);
select pg_temp.act('d1'); insert into t values ('sent', pg_temp.begin_as('f1', '11'));
set local role service_role; select homework_submit_finish((select v from t where k = 'sent'), true, 10);
select pg_temp.act('a1'); select pg_temp.show(array[pg_temp.id('92')]);
select pg_temp.act('d1');
select is(homework_state() -> 'players', jsonb_build_array(pg_temp.id('f1'), pg_temp.id('f2')), 'П5: вход остаётся, пока есть что отозвать; у выбранной группы он появился');
select is(jsonb_array_length(homework_player(pg_temp.id('f1')) -> 'history'), 1, 'П5: своё видео видно');
select pg_temp.act('b1');
select is((homework_queue() ->> 'total')::int, 1, 'П5: тренер видит уже отправленное');
select lives_ok($$select homework_review((select v from t where k = 'sent'), false, null, 'Ещё раз')$$, 'П5: и проверяет');
reset role;
select is((select count(*)::int from notifications where kind = 'homework_reviewed' and user_id = pg_temp.id('d1')), 0, 'П4: сообщения о проверке невыбранной группе нет');
update players set group_id = pg_temp.id('92') where id = pg_temp.id('f1');
select is(homework_on_for(pg_temp.id('f1')), true, 'П5: решает текущая группа игрока');

-- П3, П7: выключение и весь клуб
select pg_temp.act('a1'); select homework_set_enabled(false);
select is(homework_state() -> 'groups', jsonb_build_array(pg_temp.id('92')), 'П3: выключение список не стирает');
select pg_temp.show(null);
select is(homework_state() -> 'groups', 'null'::jsonb, 'П7: список снят');
select pg_temp.act('d1');
select is(jsonb_array_length(homework_state() -> 'players'), 3, 'П7: раздел видит весь клуб, и игрок без группы');
select * from finish();
rollback;
