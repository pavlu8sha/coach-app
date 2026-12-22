-- pgTAP: «Месяц ребенка» (0392). Условия: docs/CHILD_MONTH_ACCEPTANCE.md. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select no_plan();

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб'), ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 8001, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000a2', 8002, 'Админ другого клуба', true, '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000c1', 8003, 'Тренер G1', false, null),
  ('00000000-0000-0000-0000-0000000000c2', 8004, 'Тренер G2', false, null),
  ('00000000-0000-0000-0000-0000000000b1', 8005, 'Родитель', false, null),
  ('00000000-0000-0000-0000-0000000000b2', 8006, 'Чужой родитель', false, null),
  ('00000000-0000-0000-0000-0000000000b3', 8007, 'Отозванный', false, null);
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'G1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'G2');
insert into coach_groups (user_id, group_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e2');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Тестов Марк', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Боря', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Пауза', 'paused');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v1', now(), null),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'v1', now(), null),
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b3', 'v1', now(), now());

create temp table t as select date_trunc('month', tbilisi_day(now()))::date as cur, (date_trunc('month', tbilisi_day(now())) - interval '1 month')::date as prev;
grant select on t to authenticated;
-- прошлый месяц: первый и последний день месяца по Тбилиси «Был», один «Не был»; соседние месяцы не входят
insert into sessions (id, group_id, starts_at, kind) values
  ('00000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-0000000000e1', ((select prev from t)::timestamp + time '00:30') at time zone 'Asia/Tbilisi', 'training'),
  ('00000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-0000000000e1', ((select cur - 1 from t)::timestamp + time '23:30') at time zone 'Asia/Tbilisi', 'training'),
  ('00000000-0000-0000-0000-000000000703', '00000000-0000-0000-0000-0000000000e1', ((select prev + 9 from t)::timestamp + time '18:00') at time zone 'Asia/Tbilisi', 'training'),
  ('00000000-0000-0000-0000-000000000704', '00000000-0000-0000-0000-0000000000e1', ((select prev - 1 from t)::timestamp + time '18:00') at time zone 'Asia/Tbilisi', 'training');
insert into attendance (session_id, player_id, status) values
  ('00000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-00000000d001', 'present'),
  ('00000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-00000000d001', 'present'),
  ('00000000-0000-0000-0000-000000000703', '00000000-0000-0000-0000-00000000d001', 'absent'),
  ('00000000-0000-0000-0000-000000000704', '00000000-0000-0000-0000-00000000d001', 'present');
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against) values
  ('00000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-00000000c001', (select prev + 3 from t), 'G1', 'А', 1, 0),
  ('00000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-00000000c001', (select prev + 4 from t), 'G1', 'Б', 1, 0),
  ('00000000-0000-0000-0000-000000000803', '00000000-0000-0000-0000-00000000c001', (select cur from t), 'G1', 'В', 1, 0);
insert into match_players (match_id, player_id, played) values
  ('00000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-00000000d001', true),
  ('00000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-00000000d001', false),
  ('00000000-0000-0000-0000-000000000803', '00000000-0000-0000-0000-00000000d001', true);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- МР-06: тренер группы
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), E'  Стал смелее \n играть.  ')$$, 'МР-06: тренер группы пишет за прошлый месяц');
select lives_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select cur from t), 'Текущий месяц')$$, 'МР-06: и за текущий');
select results_eq($$select full_name, note from month_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t))$$,
  $$values ('Боря', null::text), ('Тестов Марк', 'Стал смелее играть.')$$, 'МР-07: активные дети группы, пробелы убраны');
select throws_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select (prev - interval '1 month')::date from t), 'x')$$, '22023', 'month closed', 'МР-06: более ранний месяц закрыт');
select throws_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select (cur + interval '1 month')::date from t), 'x')$$, '22023', 'month closed', 'МР-06: будущий месяц закрыт');
select throws_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select prev + 1 from t), 'x')$$, '22023', 'month closed', 'не первое число');
select throws_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), repeat('я', 301))$$, '22023', 'note too long', 'МР-05: 301 символ');
select lives_ok($$select month_note_set('00000000-0000-0000-0000-00000000d002', (select prev from t), repeat('я', 300))$$, 'МР-05: 300 символов');
select lives_ok($$select month_note_set('00000000-0000-0000-0000-00000000d002', (select prev from t), '   ')$$, 'МР-06: пустой текст удаляет');
select is((select note from month_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t)) where full_name = 'Боря'), null, 'МР-06: слово удалено');
select throws_ok($$select * from child_month_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, '42501', 'forbidden', 'МР-08: сводка только родителю');

select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'x')$$, '42501', 'forbidden', 'МР-06: тренер другой группы не пишет');
select throws_ok($$select * from month_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t))$$, '42501', 'forbidden', 'МР-06: и не читает');
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'x')$$, '42501', 'forbidden', 'МР-06: администратор другого клуба');

-- МР-02, МР-05, МР-08: родитель
select as_user('00000000-0000-0000-0000-0000000000b1');
select results_eq($$select first_name, group_name, trainings, matches, note, note_group from child_month_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$,
  $$values ('Тестов Марк', 'G1', 2, 1, 'Стал смелее играть.', 'G1')$$, 'МР-02: границы месяца по Тбилиси, только «Был» и сыгранные');
select throws_ok($$select * from child_month_summary('00000000-0000-0000-0000-00000000d001', (select cur from t))$$, '22023', 'invalid month', 'МР-05: текущий месяц еще закрыт');
select throws_ok($$select * from child_month_summary('00000000-0000-0000-0000-00000000d002', (select prev from t))$$, '42501', 'forbidden', 'МР-08: чужой ребенок');
select throws_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'x')$$, '42501', 'forbidden', 'МР-06: родитель не пишет');
select throws_ok($$select * from month_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t))$$, '42501', 'forbidden', 'МР-06: родитель не видит список');
select as_user('00000000-0000-0000-0000-0000000000b3');
select throws_ok($$select * from child_month_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, '42501', 'forbidden', 'МР-08: доступ отозван');

-- администратор своего клуба правит, имя из профиля
reset role;
insert into player_profiles (player_id, first_name) values ('00000000-0000-0000-0000-00000000d001', 'Марк') on conflict (player_id) do update set first_name = excluded.first_name;
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select month_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'Новый текст')$$, 'МР-06: администратор своего клуба правит');
select as_user('00000000-0000-0000-0000-0000000000b1');
select results_eq($$select first_name, note from child_month_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, $$values ('Марк', 'Новый текст')$$, 'МР-02: имя из профиля, правка видна');

reset role;
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select * from child_month_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, '42501', 'not authenticated', 'без входа');
select ok(not has_function_privilege('anon', p, 'execute'), 'anon не выполняет ' || p) from unnest(array['public.month_notes_list(uuid,date)', 'public.month_note_set(uuid,date,text)', 'public.child_month_summary(uuid,date)', 'public.month_note_access(uuid)']) p;
select ok(not has_function_privilege('authenticated', 'public.month_note_access(uuid)', 'execute'), 'служебная закрыта');
select ok(not has_table_privilege(r, 'public.player_month_notes', v), 'МР-08: ' || r || ' без ' || v) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) v;

select * from finish();
rollback;
