-- 0441 (#1339): напоминание родителю о привязке ребенка. Условия Н1-Н10: docs/LINK_REMINDER_ACCEPTANCE.md. Все данные вымышлены, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('1339/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.row_(k text) returns jsonb language sql stable as $$
  select x from jsonb_array_elements(public.link_reminder_list()->'parents') x where x->>'user_id' = pg_temp.id(k)::text $$;
create function pg_temp.send(k text, r text) returns jsonb language sql volatile as $$ select public.link_reminder_send(pg_temp.id(k), pg_temp.id(r)) $$;

insert into clubs (id, name) values (pg_temp.id('club'), 'Тестовый клуб'), (pg_temp.id('other'), 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role, notifications_enabled)
select pg_temp.id(k), 99133900 + n, k, adm, case when cl is null then null else pg_temp.id(cl) end, role, k <> 'off' from (values
  (1, 'admin', true, 'club', null), (2, 'admin2', true, 'other', null), (3, 'free', false, 'club', 'parent'), (4, 'linked', false, 'club', 'parent'),
  (5, 'pending', false, 'club', 'parent'), (6, 'child', false, 'club', 'child'), (7, 'guest', false, 'club', 'guest'), (8, 'coach', false, 'club', 'parent'),
  (9, 'foreign', false, 'other', 'parent'), (10, 'noclub', false, null, 'parent'), (11, 'off', false, 'club', 'parent'), (12, 'closed', false, 'club', 'parent'),
  (13, 'revoked', false, 'club', 'parent'), (14, 'again', false, 'club', 'parent')) v(n, k, adm, cl, role);
insert into groups (id, club_id, name) values (pg_temp.id('g'), pg_temp.id('club'), 'Т-1339');
insert into players (id, club_id, full_name, status, group_id) values (pg_temp.id('kid'), pg_temp.id('club'), 'Игрок', 'active', pg_temp.id('g'));
insert into coach_groups (user_id, group_id) values (pg_temp.id('coach'), pg_temp.id('g'));
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (pg_temp.id('kid'), pg_temp.id('linked'), 'v', now(), null), (pg_temp.id('kid'), pg_temp.id('revoked'), 'v', now(), now());
insert into link_requests (user_id, player_id, status) values (pg_temp.id('pending'), pg_temp.id('kid'), 'pending'), (pg_temp.id('again'), pg_temp.id('kid'), 'rejected');
insert into notifications (user_id, kind, text, state, last_error) values (pg_temp.id('closed'), 'x', 'x', 'failed', '403 {"description":"Forbidden: bot was blocked by the user"}');

-- Н2, Н3, Н4: кто в списке и почему нельзя
select pg_temp.actor('admin');
create temp table link_reminders (junk int); create temp table users (junk int); create temp table notifications (junk int); create temp table player_guardians (junk int);
select is((pg_temp.row_('free')->>'block'), null, '[public.link_reminder_list()] direct');
select ok(pg_temp.row_('free') is not null, 'Н2. подходящий родитель есть в списке');
select is((pg_temp.send('free', 'r1')->>'sent')::boolean, true, '[public.link_reminder_send(uuid,uuid)] direct');
select is((select count(*)::int from pg_temp.link_reminders) + (select count(*)::int from pg_temp.notifications), 0, 'временные таблицы с теми же именами не подменяют настоящие');
drop table pg_temp.link_reminders, pg_temp.users, pg_temp.notifications, pg_temp.player_guardians;
select is(pg_temp.row_('pending')->>'block', 'pending', 'Н3. заявка ждет администратора');
select is(pg_temp.row_('revoked')->>'block', 'no_consent', 'Н3. привязка без действующего согласия названа отдельно');
select is(pg_temp.row_('off')->>'block', 'notifications_off', 'Н4. уведомления отключены');
select is(pg_temp.row_('closed')->>'block', 'bot_closed', 'Н4. Telegram отказал боту');
select is(pg_temp.row_('again')->>'block', null, 'отклоненная заявка не мешает напомнить');
select is((select count(*)::int from unnest(array['linked', 'child', 'guest', 'coach', 'foreign', 'noclub', 'admin']) k where pg_temp.row_(k) is not null), 0,
  'Н2. привязанных, детей, гостей, сотрудников и чужих людей в списке нет');

-- Н5: отправка повторяет проверки
select is(pg_temp.send(k, 'x' || k), jsonb_build_object('sent', false, 'block', b), 'Н5. отказ: ' || b)
  from (values ('pending', 'pending'), ('revoked', 'no_consent'), ('off', 'notifications_off'), ('closed', 'bot_closed'), ('linked', 'linked')) v(k, b);
select throws_ok(format('select pg_temp.send(%L, %L)', k, 'y' || k), '42501', 'forbidden', 'Н2. отправка закрыта: ' || k)
  from unnest(array['child', 'guest', 'coach', 'foreign', 'noclub', 'admin', 'nobody']) k;
select throws_ok($$select public.link_reminder_send(null, pg_temp.id('z'))$$, '22023', 'bad value', 'пустой получатель');
select throws_ok($$select public.link_reminder_send(pg_temp.id('again'), null)$$, '22023', 'bad value', 'пустой ключ запроса');

-- Н6: повтор и сутки
select is(pg_temp.send('free', 'r1'), '{"sent": true, "block": null}'::jsonb, 'Н6. повтор запроса подтверждает первую отправку');
select is(pg_temp.send('free', 'r2'), '{"sent": false, "block": "recent"}'::jsonb, 'Н6. второе напоминание в те же сутки не ставится');
select throws_ok($$select pg_temp.send('again', 'r1')$$, '22023', 'request id reused', 'ключ другого получателя отклонен');
select is(pg_temp.row_('free')->>'last_state', 'pending', 'Н7. в очереди');
reset role;
select is((select count(*)::int from notifications n join users u on u.id = n.user_id where n.kind = 'link_reminder' and u.club_id = pg_temp.id('club')), 1, 'Н6. в очереди ровно одно сообщение, отказы ничего не добавили');
select is((select text from notifications where kind = 'link_reminder' and user_id = pg_temp.id('free')), link_reminder_text(), 'Н1. в очереди тот же текст, что в предпросмотре');
select is((select count(*)::int from notifications where kind = 'link_reminder' and user_id = pg_temp.id('free') and (player_ids is not null or buttons is not null)), 0, 'Н8. детей и кнопок с данными в сообщении нет');
select is((select created_by from link_reminders where request_id = pg_temp.id('r1')), pg_temp.id('admin'), 'кто напомнил, записано');
select is((select count(*)::int from claim_notifications(50) c where c.id = (select notification_id from link_reminders where request_id = pg_temp.id('r1'))), 1, 'очередь бота выдает сообщение родителю без ребенка');
update notifications set state = 'sent', sent_at = now() where kind = 'link_reminder' and user_id = pg_temp.id('free');
select pg_temp.actor('admin');
select is(pg_temp.row_('free')->>'last_state', 'sent', 'Н7. отправлено');
select is(pg_temp.row_('free')->>'block', 'recent', 'Н6. после отправки ждем сутки');
reset role; delete from notifications where kind = 'link_reminder' and user_id = pg_temp.id('free');
select pg_temp.actor('admin');
select is(pg_temp.row_('free')->>'last_state', 'sent', 'Н7. строка очереди удалена по сроку: осталось «отправлено»');
reset role; update link_reminders set created_at = now() - interval '25 hours' where user_id = pg_temp.id('free');
select pg_temp.actor('admin');
select is((pg_temp.send('free', 'r3')->>'sent')::boolean, true, 'Н6. через сутки можно снова');
reset role; update notifications set state = 'failed', last_error = '500 oops' where kind = 'link_reminder' and user_id = pg_temp.id('free');
select pg_temp.actor('admin');
select is(pg_temp.row_('free') - 'last_at', jsonb_build_object('user_id', pg_temp.id('free'), 'block', null, 'last_state', 'failed'), 'Н6, Н7. не отправлено: видно и можно повторить сразу');
reset role; update notifications set created_at = now() - interval '8 days' where user_id = pg_temp.id('closed');
select pg_temp.actor('admin');
select is(pg_temp.row_('closed')->>'block', null, 'Н4. через неделю после отказа Telegram можно попробовать снова');
reset role; insert into link_requests (user_id, player_id, status) values (pg_temp.id('free'), pg_temp.id('kid'), 'pending');
select pg_temp.actor('admin');
select is(pg_temp.send('free', 'r4'), '{"sent": false, "block": "pending"}'::jsonb, 'Н5. заявка пришла между предпросмотром и отправкой');

-- Права и клубы
select pg_temp.actor('admin2');
select ok(pg_temp.row_('again') is null and pg_temp.row_('foreign') is not null, '[public.link_reminder_list()] cross-club');
select throws_ok($$select pg_temp.send('again', 'c1')$$, '42501', 'forbidden', '[public.link_reminder_send(uuid,uuid)] cross-club');
select throws_ok($$select pg_temp.send('free', 'r1')$$, '22023', 'request id reused', 'чужой ключ запроса не подтверждает чужую отправку');
select pg_temp.actor('again');
select throws_ok($$select public.link_reminder_list()$$, '42501', 'forbidden', 'родителю список закрыт');
select throws_ok($$select pg_temp.send('again', 'c2')$$, '42501', 'forbidden', 'родитель не может отправить');
select throws_ok($$select 1 from public.link_reminders$$, '42501', null, '[public.link_reminders] rls');
select throws_ok($$select public.link_reminder_block(pg_temp.id('again'), pg_temp.id('club'))$$, '42501', null, 'внутренняя проверка клиенту закрыта');
reset role;
select is((select count(*)::int from link_reminders where user_id = pg_temp.id('again')), 0, 'отказы ничего не записали');
select throws_ok($$insert into link_reminders (club_id, user_id, request_id) values (pg_temp.id('club'), pg_temp.id('again'), pg_temp.id('r3'))$$, '23505', null, '[public.link_reminders] constraint');
select is((select count(*)::int from pg_proc where proname like 'link\_reminder\_%' and pronamespace = 'public'::regnamespace and prosecdef and proconfig = array['search_path=""']), 4, 'все функции на пустом search_path');
select ok(not has_function_privilege('anon', 'public.link_reminder_list()', 'execute') and not has_function_privilege('anon', 'public.link_reminder_send(uuid,uuid)', 'execute'), 'без входа закрыто');
select * from finish();
rollback;
