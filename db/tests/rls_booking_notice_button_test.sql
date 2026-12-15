-- pgTAP: кнопка «Записаться» под сообщениями «Открыта запись» и приглашением на доп. тренировку (0293,
-- docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md). booking_family_notice вызывается напрямую с занятиями-заглушками (ref).
begin;
create extension if not exists pgtap;
select plan(18);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-00000000c001', 'booking.notify', 'on', '');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000b1', 9931, 'Родитель 1 (двое детей)', false),
  ('00000000-0000-0000-0000-0000000000b2', 9932, 'Родитель 2', false),
  ('00000000-0000-0000-0000-0000000000b3', 9933, 'Родитель 3 (уведомления выключены)', false);
update users set notifications_enabled = false where id = '00000000-0000-0000-0000-0000000000b3';
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Боря', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Вера', 'active'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Гриша', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'test', now()),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000b3', 'test', now());

-- К0. сообщение той же семьи из прошлой транзакции (тот же вид и текст, без кнопки) не трогается
insert into notifications (user_id, kind, text, created_at) values
  ('00000000-0000-0000-0000-0000000000b2', 'booking_open', 'Открыта запись: сб 19:00. Можно записать: Боря. Запись: «Расписание» → «Запись на занятия».', now() - interval '1 hour');

create function btn_of(u uuid, k text, t text) returns jsonb language sql as $$
  select buttons from notifications where user_id = u and kind = k and text like t and created_at = now()
$$;
create function bs(s text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_array(jsonb_build_object('text', 'Записаться', 'data', 'bs:' || s)))
$$;

-- К1. «Открыта запись» на занятие s1: у каждой семьи своя строка с кнопкой bs:<занятие>, дети в player_ids как раньше
select booking_family_notice('00000000-0000-0000-0000-00000000c001', null, 'booking_open', '00000000-0000-0000-0000-0000000005e1',
  array['00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000d004']::uuid[],
  'Открыта запись: сб 19:00. Можно записать: ', '. Запись: «Расписание» → «Запись на занятия».');
select is(btn_of('00000000-0000-0000-0000-0000000000b1', 'booking_open', '%сб 19:00%'), bs('00000000-0000-0000-0000-0000000005e1'), 'К1. родитель с двумя детьми: кнопка «Записаться» с занятием');
select is((select player_ids from notifications where user_id = '00000000-0000-0000-0000-0000000000b1' and kind = 'booking_open' and created_at = now()),
  array['00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d004']::uuid[], 'К1б. дети получателя в player_ids, согласие проверяется при выдаче как раньше');
select is(btn_of('00000000-0000-0000-0000-0000000000b2', 'booking_open', '%сб 19:00%'), bs('00000000-0000-0000-0000-0000000005e1'), 'К1в. второй родитель: своя строка с кнопкой');
select is((select count(*)::int from notifications where user_id = '00000000-0000-0000-0000-0000000000b3'), 0, 'К1г. уведомления выключены: строки нет, кнопку дописывать некуда');
select is((select buttons from notifications where user_id = '00000000-0000-0000-0000-0000000000b2' and created_at < now()), null, 'К0. сообщение из прошлой транзакции с тем же текстом без кнопки осталось без кнопки');

-- К2. второе занятие в той же транзакции (как утренняя рассылка по шаблонам): у каждой строки своя кнопка
select booking_family_notice('00000000-0000-0000-0000-00000000c001', null, 'booking_open', '00000000-0000-0000-0000-0000000005e2',
  array['00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d004']::uuid[],
  'Открыта запись: вс 18:00. Можно записать: ', '. Запись: «Расписание» → «Запись на занятия».');
select is(btn_of('00000000-0000-0000-0000-0000000000b1', 'booking_open', '%вс 18:00%'), bs('00000000-0000-0000-0000-0000000005e2'), 'К2. второе занятие: кнопка со своим занятием');
select is(btn_of('00000000-0000-0000-0000-0000000000b1', 'booking_open', '%сб 19:00%'), bs('00000000-0000-0000-0000-0000000005e1'), 'К2б. кнопка первого занятия не перезаписана');

-- К3. повтор по тому же занятию (booking_notice_once): новой строки нет, кнопка прежняя
select booking_family_notice('00000000-0000-0000-0000-00000000c001', null, 'booking_open', '00000000-0000-0000-0000-0000000005e1',
  array['00000000-0000-0000-0000-00000000d001']::uuid[], 'Открыта запись: сб 19:00. Можно записать: ', '. Запись: «Расписание» → «Запись на занятия».');
select is((select count(*)::int from notifications where user_id = '00000000-0000-0000-0000-0000000000b1' and kind = 'booking_open'), 2, 'К3. повтор по тому же занятию не ставит новое сообщение');

-- К2в. другое занятие с тем же текстом (тот же день и время, те же дети) в той же транзакции: у каждой строки своя кнопка
select booking_family_notice('00000000-0000-0000-0000-00000000c001', null, 'booking_open', '00000000-0000-0000-0000-0000000005e5',
  array['00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d004']::uuid[],
  'Открыта запись: сб 19:00. Можно записать: ', '. Запись: «Расписание» → «Запись на занятия».');
select is((select count(*)::int from notifications where user_id = '00000000-0000-0000-0000-0000000000b1' and kind = 'booking_open' and text like '%сб 19:00%' and created_at = now()), 2,
  'К2в. две строки с одинаковым текстом');
select is((select array_agg(buttons->0->0->>'data' order by buttons->0->0->>'data') from notifications
            where user_id = '00000000-0000-0000-0000-0000000000b1' and kind = 'booking_open' and text like '%сб 19:00%' and created_at = now()),
  array['bs:00000000-0000-0000-0000-0000000005e1', 'bs:00000000-0000-0000-0000-0000000005e5'], 'К2г. одинаковый текст: каждая строка сохранила кнопку своего занятия');

-- К4. приглашение на дополнительную тренировку (по направлению): тоже с кнопкой
select booking_family_notice('00000000-0000-0000-0000-00000000c001', 'extra', 'booking_extra_invite', '00000000-0000-0000-0000-0000000005e3',
  array['00000000-0000-0000-0000-00000000d002']::uuid[], 'Дополнительная тренировка: пн 17:00. Приглашены: ', '. Запись: «Расписание» → «Запись на занятия».');
select is(btn_of('00000000-0000-0000-0000-0000000000b2', 'booking_extra_invite', '%'), bs('00000000-0000-0000-0000-0000000005e3'), 'К4. приглашение на доп. тренировку: кнопка «Записаться»');

-- К5. остальные виды без кнопки
select booking_family_notice('00000000-0000-0000-0000-00000000c001', null, 'booking_confirm', null,
  array['00000000-0000-0000-0000-00000000d002']::uuid[], 'Запись подтверждена: ', ' — сб 19:00.');
select booking_family_notice('00000000-0000-0000-0000-00000000c001', null, 'booking_auto', '00000000-0000-0000-0000-0000000005e1',
  array['00000000-0000-0000-0000-00000000d002']::uuid[], 'Автозапись на сб 19:00: ', '. Отменить запись можно в приложении до начала тренировки.');
select booking_family_notice('00000000-0000-0000-0000-00000000c001', null, 'first_wave_friday', '00000000-0000-0000-0000-0000000005e4',
  array['00000000-0000-0000-0000-00000000d002']::uuid[], 'Запись на индивидуальные теперь в приложении. Для: ', '.');
select is((select count(*)::int from notifications where user_id = '00000000-0000-0000-0000-0000000000b2' and kind in ('booking_confirm', 'booking_auto', 'first_wave_friday')), 3, 'К5. подтверждение, автозапись и первая волна поставлены');
select is((select count(*)::int from notifications where user_id = '00000000-0000-0000-0000-0000000000b2' and kind in ('booking_confirm', 'booking_auto', 'first_wave_friday') and buttons is not null), 0, 'К5б. у них кнопки нет');

-- К6. данные кнопки укладываются в 64 байта Telegram и разбираются ботом (bs:<uuid>)
select ok(octet_length('bs:00000000-0000-0000-0000-0000000005e1') <= 64, 'К6. данные кнопки не длиннее 64 байт');

-- К7. выдача очереди отдает кнопку боту
create temp table claimed as select * from claim_notifications(50);
select is((select c.buttons from claimed c join notifications n on n.id = c.id where n.user_id = '00000000-0000-0000-0000-0000000000b1' and n.text like '%вс 18:00%'),
  bs('00000000-0000-0000-0000-0000000005e2'), 'К7. claim_notifications возвращает кнопку «Записаться»');

-- К8. страж адресных уведомлений: функция по-прежнему ставит в очередь только через адресные формы, без прямого INSERT
select ok(pg_get_functiondef('booking_family_notice(uuid,text,text,uuid,uuid[],text,text)'::regprocedure) like '%enqueue_notification(r.user_id, nk, head || r.names || tail, r.pids)%', 'К8. адресный вызов enqueue_notification сохранен');
select ok(pg_get_functiondef('booking_family_notice(uuid,text,text,uuid,uuid[],text,text)'::regprocedure) !~* 'insert\s+into\s+(public\.)?notifications', 'К8б. прямого INSERT в notifications нет');
-- К9. права не изменились: родитель функцию не вызывает
select ok(not has_function_privilege('authenticated', 'booking_family_notice(uuid,text,text,uuid,uuid[],text,text)'::regprocedure, 'execute'), 'К9. authenticated не может вызвать booking_family_notice');

select * from finish();
rollback;
