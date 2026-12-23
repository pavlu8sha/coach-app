-- pgTAP: итоги за 3 месяца (0397). Условия: docs/CHILD_QUARTER_ACCEPTANCE.md. Фикстуры вымышленные.
-- «Сегодня» в тесте 2 апреля 2027: tbilisi_day подменяется внутри транзакции и откатывается вместе с ней.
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

create temp table clock as select date '2027-04-02' as today;
grant select on clock to authenticated;
create or replace function tbilisi_day(ts timestamptz) returns date language sql stable set search_path = '' as
  $$ select case when ts = now() then (select today from pg_temp.clock) else (ts at time zone 'Asia/Tbilisi')::date end $$;
-- 0428: функции зовут tbilisi_day(пояс, время); то же «сегодня», только если такая функция уже есть
do $d$ begin
  if to_regprocedure('public.tbilisi_day(text,timestamptz)') is not null then
    execute $f$create or replace function public.tbilisi_day(tz text, ts timestamptz) returns date language sql stable
      as $b$ select case when ts = now() then (select today from pg_temp.clock) else (ts at time zone tz)::date end $b$ $f$;
  end if;
end $d$;
create temp table t as select date '2027-04-01' as cur, date '2027-01-01' as prev;
grant select on t to authenticated;
-- прошлый период: первый и последний день по Тбилиси «Был», один «Не был»; соседние периоды не входят
insert into sessions (id, group_id, starts_at, kind) values
  ('00000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-0000000000e1', ((select prev from t)::timestamp + time '00:30') at time zone 'Asia/Tbilisi', 'training'),
  ('00000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-0000000000e1', ((select cur - 1 from t)::timestamp + time '23:30') at time zone 'Asia/Tbilisi', 'training'),
  ('00000000-0000-0000-0000-000000000703', '00000000-0000-0000-0000-0000000000e1', ((select prev + 40 from t)::timestamp + time '18:00') at time zone 'Asia/Tbilisi', 'training'),
  ('00000000-0000-0000-0000-000000000704', '00000000-0000-0000-0000-0000000000e1', ((select prev - 1 from t)::timestamp + time '18:00') at time zone 'Asia/Tbilisi', 'training');
insert into attendance (session_id, player_id, status) values
  ('00000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-00000000d001', 'present'),
  ('00000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-00000000d001', 'present'),
  ('00000000-0000-0000-0000-000000000703', '00000000-0000-0000-0000-00000000d001', 'absent'),
  ('00000000-0000-0000-0000-000000000704', '00000000-0000-0000-0000-00000000d001', 'present');
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against) values
  ('00000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-00000000c001', (select prev + 33 from t), 'G1', 'А', 1, 0),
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

-- ИТ-06: тренер группы
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), E'  Стал смелее \n играть.  ')$$, 'ИТ-06: тренер группы пишет за прошлый период');
select lives_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select cur from t), 'Текущий период')$$, 'ИТ-06: и за текущий');
select results_eq($$select full_name, note from quarter_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t))$$,
  $$values ('Боря', null::text), ('Тестов Марк', 'Стал смелее играть.')$$, 'ИТ-07: активные дети группы, пробелы убраны');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select (prev - interval '3 months')::date from t), 'x')$$, '22023', 'quarter closed', 'ИТ-06: более ранний период закрыт');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select (cur + interval '3 months')::date from t), 'x')$$, '22023', 'quarter closed', 'ИТ-06: будущий период закрыт');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select prev + 1 from t), 'x')$$, '22023', 'quarter closed', 'не первое число');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), repeat('я', 301))$$, '22023', 'note too long', 'ИТ-05: 301 символ');
select lives_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d002', (select prev from t), repeat('я', 300))$$, 'ИТ-05: 300 символов');
select lives_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d002', (select prev from t), '   ')$$, 'ИТ-06: пустой текст удаляет');
select is((select note from quarter_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t)) where full_name = 'Боря'), null, 'ИТ-06: слово удалено');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, '42501', 'forbidden', 'ИТ-08: сводка только родителю');

select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'x')$$, '42501', 'forbidden', 'ИТ-06: тренер другой группы не пишет');
select throws_ok($$select * from quarter_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t))$$, '42501', 'forbidden', 'ИТ-06: и не читает');
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'x')$$, '42501', 'forbidden', 'ИТ-06: администратор другого клуба');

-- ИТ-03, ИТ-05, ИТ-08: родитель
select as_user('00000000-0000-0000-0000-0000000000b1');
select results_eq($$select first_name, group_name, trainings, matches, note, note_group from child_quarter_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$,
  $$values ('Тестов Марк', 'G1', 2, 1, 'Стал смелее играть.', 'G1')$$, 'ИТ-03: границы периода по Тбилиси, только «Был» и сыгранные');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', (select cur from t))$$, '22023', 'invalid quarter', 'ИТ-05: текущий период еще закрыт');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d002', (select prev from t))$$, '42501', 'forbidden', 'ИТ-08: чужой ребенок');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'x')$$, '42501', 'forbidden', 'ИТ-06: родитель не пишет');
select throws_ok($$select * from quarter_notes_list('00000000-0000-0000-0000-0000000000e1', (select prev from t))$$, '42501', 'forbidden', 'ИТ-06: родитель не видит список');
select as_user('00000000-0000-0000-0000-0000000000b3');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, '42501', 'forbidden', 'ИТ-08: доступ отозван');

-- администратор своего клуба правит, имя из профиля
reset role;
insert into player_profiles (player_id, first_name) values ('00000000-0000-0000-0000-00000000d001', 'Марк') on conflict (player_id) do update set first_name = excluded.first_name;
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', (select prev from t), 'Новый текст')$$, 'ИТ-06: администратор своего клуба правит');
select as_user('00000000-0000-0000-0000-0000000000b1');
select results_eq($$select first_name, note from child_quarter_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, $$values ('Марк', 'Новый текст')$$, 'ИТ-03: имя из профиля, правка видна');

-- ИТ-01: только с 2027 года и только начало периода
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', date '2027-02-01')$$, '22023', 'invalid quarter', 'ИТ-01: февраль не начало периода');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', date '2026-10-01')$$, '22023', 'invalid quarter', 'ИТ-01: 2026 год не показываем');
reset role;
update clock set today = date '2027-03-31';
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', date '2027-01-01')$$, '22023', 'invalid quarter', 'ИТ-02: 31 марта итогов еще нет');
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', date '2027-01-01', 'Пишу заранее')$$, 'ИТ-06: в текущем периоде тренер пишет');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', date '2026-10-01', 'x')$$, '22023', 'quarter closed', 'ИТ-01: за 2026 год слово не пишется');
reset role;
update clock set today = date '2026-12-31';
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d001', date '2026-10-01', 'x')$$, '22023', 'quarter closed', 'ИТ-01: до 2027 года писать нельзя');
reset role;
update clock set today = date '2028-04-01';
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from child_quarter_summary('00000000-0000-0000-0000-00000000d001', date '2027-04-01')), 1, 'ИТ-04: четвертый с конца период доступен');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', date '2027-01-01')$$, '22023', 'invalid quarter', 'ИТ-04: пятый закрыт');
reset role;
select ok(to_regprocedure(f) is null, 'ИТ-01: функции месяца нет: ' || f) from unnest(array['public.child_month_summary(uuid,date)', 'public.month_notes_list(uuid,date)', 'public.month_note_set(uuid,date,text)']) f;

-- Контракты #919: прямой вызов под ролью, чужой клуб.
update clock set today = date '2027-04-02';
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e9', '00000000-0000-0000-0000-00000000c002', 'X1');
insert into players (id, club_id, group_id, full_name, status) values ('00000000-0000-0000-0000-00000000d009', '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000e9', 'Чужой клуб', 'active');
insert into player_month_notes (player_id, month, note) values ('00000000-0000-0000-0000-00000000d009', date '2027-01-01', 'Слово другого клуба');
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d002', date '2027-01-01', 'Контракт')$$, '[public.quarter_note_set(uuid,date,text)] direct');
select is((select note from quarter_notes_list('00000000-0000-0000-0000-0000000000e1', date '2027-01-01') where player_id = '00000000-0000-0000-0000-00000000d002'), 'Контракт', '[public.quarter_notes_list(uuid,date)] direct');
select as_user('00000000-0000-0000-0000-0000000000b2');
select is((select note from child_quarter_summary('00000000-0000-0000-0000-00000000d002', date '2027-01-01')), 'Контракт', '[public.child_quarter_summary(uuid,date)] direct');
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d009', date '2027-01-01')$$, '42501', 'forbidden', '[public.child_quarter_summary(uuid,date)] cross-club');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select * from quarter_notes_list('00000000-0000-0000-0000-0000000000e9', date '2027-01-01')$$, '42501', 'forbidden', '[public.quarter_notes_list(uuid,date)] cross-club');
select throws_ok($$select quarter_note_set('00000000-0000-0000-0000-00000000d009', date '2027-01-01', 'x')$$, '42501', 'forbidden', '[public.quarter_note_set(uuid,date,text)] cross-club');
reset role;
select is((select note from player_month_notes where player_id = '00000000-0000-0000-0000-00000000d009'), 'Слово другого клуба', 'слово другого клуба не изменилось');

reset role;
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select * from child_quarter_summary('00000000-0000-0000-0000-00000000d001', (select prev from t))$$, '42501', 'not authenticated', 'без входа');
select ok(not has_function_privilege('anon', p, 'execute'), 'anon не выполняет ' || p) from unnest(array['public.quarter_notes_list(uuid,date)', 'public.quarter_note_set(uuid,date,text)', 'public.child_quarter_summary(uuid,date)', 'public.month_note_access(uuid)']) p;
select ok(not has_function_privilege('authenticated', 'public.month_note_access(uuid)', 'execute'), 'служебная закрыта');
select ok(not has_table_privilege(r, 'public.player_month_notes', v), 'ИТ-08: ' || r || ' без ' || v) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) v;

select * from finish();
rollback;
