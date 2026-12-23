-- pgTAP: «Не придем» (0390). Условия: docs/TRAINING_ABSENCE_ACCEPTANCE.md. Фикстуры вымышленные, даты относительно сегодняшнего дня Тбилиси.
begin;
create extension if not exists pgtap;
select no_plan();

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб'), ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 7801, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000a2', 7802, 'Админ другого клуба', true, '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000c1', 7803, 'Тренер', false, null),
  ('00000000-0000-0000-0000-0000000000c2', 7804, 'Тренер другого клуба', false, null),
  ('00000000-0000-0000-0000-0000000000b1', 7805, 'Родитель', false, null),
  ('00000000-0000-0000-0000-0000000000b2', 7806, 'Чужой родитель', false, null),
  ('00000000-0000-0000-0000-0000000000b3', 7807, 'Родитель с отозванным доступом', false, null);
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'G1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'G2'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c002', 'X1');
insert into coach_groups (user_id, group_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e3');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Боря', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v1', now(), null),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'v1', now(), null),
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b3', 'v1', now(), now());

create temp table t as select tbilisi_day(now()) as today;
grant select on t to authenticated;
-- G1: групповая каждый день недели. Сегодняшняя еще не началась (23:59:59) или уже началась (00:00): время ставится ниже.
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, kind)
  select ('00000000-0000-0000-0000-0000000005' || lpad(w::text, 2, '0'))::uuid, '00000000-0000-0000-0000-0000000000e1', w,
         case when w = extract(isodow from (select today from t))::int then time '23:59:59' else time '18:00' end, null, 'Групповая'
  from generate_series(1, 7) w;
-- вратарская раньше групповой: началом считается групповая
insert into weekly_schedule (group_id, weekday, starts_at, ends_at, kind) select '00000000-0000-0000-0000-0000000000e1', w, time '00:00', null, 'Вратарская' from generate_series(1, 7) w;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- НП-02, НП-03, НП-09: родитель предупреждает, повтор не дает дублей
select as_user('00000000-0000-0000-0000-0000000000b1');
select lives_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 1 from t), (select today + 3 from t), true)$$, 'НП-02: период сохранен');
select lives_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 1 from t), (select today + 3 from t), true)$$, 'НП-09: повтор без ошибки');
select lives_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today from t), (select today from t), true)$$, 'НП-05: сегодня до начала можно (вратарская 00:00 не мешает)');
select results_eq($$select day - (select today from t), absent, until - (select today from t), can_change from training_absence_days('00000000-0000-0000-0000-00000000d001', (select today - 2 from t), (select today + 5 from t))$$,
  $$values (0, true, 3, true), (1, true, 3, true), (2, true, 3, true), (3, true, 3, true), (4, false, null::int, true), (5, false, null::int, true)$$, 'НП-03: дни с сегодняшнего, прошлых нет, период виден');
select is((select starts_at from training_absence_days('00000000-0000-0000-0000-00000000d001', (select today + 1 from t), (select today + 1 from t))), time '18:00', 'время групповой, а не вратарской');
reset role;
select is((select count(*)::int from training_absences), 4, 'НП-09: четыре строки, по одной на день');

-- НП-04: снять один день из периода
select as_user('00000000-0000-0000-0000-0000000000b1');
select lives_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 2 from t), (select today + 2 from t), false)$$, 'НП-04: один день снят');
select results_eq($$select day - (select today from t), absent, until - (select today from t) from training_absence_days('00000000-0000-0000-0000-00000000d001', (select today from t), (select today + 3 from t))$$,
  $$values (0, true, 1), (1, true, 1), (2, false, null::int), (3, true, 3)$$, 'НП-04: период разделился');

-- входные данные
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today - 1 from t), (select today from t), true)$$, '22023', 'training already started', 'НП-05: прошлый день нельзя');
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today - 1 from t), (select today from t), false)$$, '22023', 'training already started', 'НП-05: прошлое предупреждение не снять');
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today from t), (select today + 93 from t), true)$$, '22023', 'date range too large', 'НП-02: больше 92 дней нельзя');
select lives_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 5 from t), (select today + 97 from t), true)$$, 'НП-02: 92 дня можно');
select lives_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 5 from t), (select today + 97 from t), false)$$, 'НП-04: и снять');
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 3 from t), (select today + 1 from t), true)$$, '22023', 'invalid date range', 'перевернутый период');
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 1 from t), (select today + 1 from t), null)$$, '22023', 'invalid date range', 'пустой признак');

-- НП-06: права
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d002', (select today + 1 from t), (select today + 1 from t), true)$$, '42501', 'forbidden', 'НП-06: чужой ребенок');
select throws_ok($$select * from training_absence_days('00000000-0000-0000-0000-00000000d002', (select today from t), (select today from t))$$, '42501', 'forbidden', 'НП-06: чужие дни не прочитать');
select throws_ok($$select * from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))$$, '42501', 'forbidden', 'НП-06: родитель не видит группу');
select throws_ok($$select * from training_absences$$, '42501', null, 'НП-06: прямое чтение закрыто');
select throws_ok($$insert into training_absences (player_id, day) values ('00000000-0000-0000-0000-00000000d001', current_date)$$, '42501', null, 'НП-06: прямая запись закрыта');
select throws_ok($$delete from training_absences$$, '42501', null, 'НП-06: прямое удаление закрыто');
select throws_ok($$select training_absence_until('00000000-0000-0000-0000-00000000d002', current_date)$$, '42501', null, 'НП-06: служебная функция закрыта');
select as_user('00000000-0000-0000-0000-0000000000b3');
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 1 from t), (select today + 1 from t), true)$$, '42501', 'forbidden', 'НП-06: доступ отозван');
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today + 1 from t), (select today + 1 from t), true)$$, '42501', 'forbidden', 'НП-06: тренер не предупреждает за родителя');

-- НП-07: тренер и администратор своего клуба видят, чужие нет
select results_eq($$select player_id, until - (select today from t) from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))$$,
  $$values ('00000000-0000-0000-0000-00000000d001'::uuid, 1)$$, 'НП-07: тренер видит ребенка и последний день');
select is((select count(*)::int from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))), 1, '[public.group_absences_on_date(uuid,date)] direct');
-- старое приложение читает только player_id и until: имена и значения прежние
select results_eq($$select x->>'player_id', (x->>'until')::date - (select today from t) from (select to_jsonb(r) as x from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t)) r) j$$, $$values ('00000000-0000-0000-0000-00000000d001', 1)$$, '[public.group_absences_on_date(uuid,date)] legacy');
select is((select marked_by from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))), 'Родитель', 'НП-07а: тренер видит, кто из родителей отметил');
select is((select count(*)::int from group_absences_on_date('00000000-0000-0000-0000-0000000000e2', (select today from t))), 0, 'НП-07: в другой группе его нет');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))), 1, 'НП-07: администратор видит');
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select * from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))$$, '42501', 'forbidden', 'НП-07: админ другого клуба');
select throws_ok($$select * from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))$$, '42501', 'forbidden', '[public.group_absences_on_date(uuid,date)] cross-club');
select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select * from group_absences_on_date('00000000-0000-0000-0000-0000000000e1', (select today from t))$$, '42501', 'forbidden', 'НП-07: тренер другого клуба');
reset role;

-- НП-05: перенос на день и отмена учитываются
insert into schedule_day_changes (group_id, day, slot_id, new_starts) select '00000000-0000-0000-0000-0000000000e1', today, w.id, time '00:00' from t join weekly_schedule w on w.kind = 'Групповая' and w.weekday = extract(isodow from today)::int;
insert into schedule_day_changes (group_id, day, slot_id, cancelled) select '00000000-0000-0000-0000-0000000000e1', today + 4, w.id, true from t join weekly_schedule w on w.kind = 'Групповая' and w.weekday = extract(isodow from today + 4)::int;
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select training_absence_set('00000000-0000-0000-0000-00000000d001', (select today from t), (select today from t), false)$$, '22023', 'training already started', 'НП-05: перенесенная тренировка уже началась');
select results_eq($$select day - (select today from t), can_change from training_absence_days('00000000-0000-0000-0000-00000000d001', (select today from t), (select today + 5 from t))$$,
  $$values (0, false), (1, true), (2, true), (3, true), (5, true)$$, 'НП-05: начатую не изменить, отмененного дня нет');
reset role;

-- НП-08: посещаемость и баллы не тронуты
select is((select count(*)::int from attendance) + (select count(*)::int from sessions) + (select count(*)::int from point_events), 0, 'НП-08: отметок, занятий и баллов не появилось');

-- права функций при привилегиях Supabase по умолчанию
select ok(not has_function_privilege('anon', p, 'execute'), 'anon не выполняет ' || p) from unnest(array['public.training_absence_set(uuid,date,date,boolean)', 'public.training_absence_days(uuid,date,date)', 'public.group_absences_on_date(uuid,date)', 'public.training_day_start(uuid,date)', 'public.training_absence_until(uuid,date)']) p;
select ok(not has_function_privilege('authenticated', p, 'execute'), 'служебная закрыта: ' || p) from unnest(array['public.training_day_start(uuid,date)', 'public.training_absence_until(uuid,date)']) p;
select ok(not has_table_privilege(r, 'public.training_absences', v), r || ' без ' || v) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) v;
select is((select count(*)::int from pg_proc where proname in ('training_absence_set', 'training_absence_days', 'group_absences_on_date', 'training_day_start', 'training_absence_until') and prosecdef and proconfig = array['search_path=""']), 5, 'пустой search_path у всех пяти');
select * from finish();
rollback;
