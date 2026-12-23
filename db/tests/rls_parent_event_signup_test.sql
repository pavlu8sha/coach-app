-- pgTAP: запись на мероприятие родителем (#1353, 0438). Условия: docs/acceptance/parent-event-signup-1353.md. Фикстуры вымышленные.
\set migration `cat db/migrations/0438_parent_event_signup.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
\set rollback `cat db/ops/rollback-0438-parent-event-signup.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
begin;
create extension if not exists pgtap;
select plan(56);
create function u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into clubs (id, name) values (u(1), 'Клуб М'), (u(2), 'Другой клуб М');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (u(21), 943801, 'Админ М', true, u(1)), (u(22), 943802, 'Админ другого клуба', true, u(2)), (u(23), 943803, 'Мама', false, u(1)),
  (u(24), 943804, 'Папа другого ребенка', false, u(1)), (u(25), 943805, 'Тренер', false, u(1)), (u(26), 943806, 'Родитель другого клуба', false, u(2));
insert into groups (id, club_id, name) values (u(11), u(1), 'U9М'), (u(12), u(1), 'U11М');
insert into players (id, club_id, group_id, full_name, status) values (u(31), u(1), u(11), 'Аня М', 'active'), (u(32), u(1), u(12), 'Боря М', 'active'),
  (u(33), u(1), u(11), 'Вера М', 'active'), (u(34), u(2), null, 'Гриша М', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (u(31), u(23), 'test', now()), (u(32), u(23), 'test', now()), (u(33), u(24), 'test', now()), (u(34), u(26), 'test', now());
insert into club_events (id, club_id, name, starts_on, starts_time, base_price, capacity, status) values
  (u(51), u(1), 'Пикник', '2099-05-10', '12:00', 50, 2, 'active'), (u(52), u(1), 'Только U9', '2099-05-11', null, 0, null, 'active'), (u(53), u(1), 'Старое', '2099-05-12', null, 10, null, 'active');
insert into club_settings (club_id, key, value, scope) values (u(1), 'parent_debt_enabled', 'true', '');
insert into club_event_groups (event_id, group_id) values (u(52), u(11));

create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid), u(int) to authenticated;
create function st(e uuid, p uuid) returns text language sql stable as $$ select state || '|' || can_join || '|' || can_leave || '|' || coalesce(block, '-') from parent_events() where event_id = e and player_id = p $$;
grant execute on function st(uuid, uuid) to authenticated;

-- Р1. По умолчанию закрыто
select as_user(u(23));
select is((select count(*)::int from parent_events()), 0, 'Р1: прежние мероприятия родителю не видны');
select throws_ok($$select parent_event_join(u(51), u(31))$$, '55000', 'signup closed', 'Р1: и записаться нельзя');
select throws_ok($$select club_event_signup_set(u(51), true, null)$$, '42501', null, 'Р1: родитель не открывает запись');
select as_user(u(25));
select throws_ok($$select club_event_signup_set(u(51), true, null)$$, '42501', null, 'Р1: тренер не открывает запись');
select as_user(u(21));
select is((club_event_signup_set(u(51), true, null) ->> 'changed')::boolean, true, 'Р1: администратор открывает запись');
select is((club_event_signup_set(u(51), true, null) ->> 'changed')::boolean, false, 'Р1: повтор ничего не меняет');
select club_event_signup_set(u(52), true, null);
reset role;
select is((select after ->> 'parent_signup' from club_event_log where event_id = u(51) and action = 'updated'), 'true', 'Р1: изменение в истории мероприятия');
select is((select count(*)::int from club_event_log where event_id = u(51)), 1, 'Р1: повтор в историю не пишется');

-- Р3. Кто что видит
select as_user(u(23));
select is((select string_agg(name || ':' || player_name, ', ' order by name, player_name) from parent_events()), 'Пикник:Аня М, Пикник:Боря М, Только U9:Аня М', 'Р3: общее мероприятие для обоих детей, групповое только для своей группы');
select is((select free_places from parent_events() where event_id = u(51) limit 1), 2, 'Р9: видно число свободных мест');
select throws_ok($$select parent_event_join(u(52), u(32))$$, '55000', 'not in group', 'Р3: ребенок другой группы не записывается');
select as_user(u(26));
select is((select count(*)::int from parent_events()), 0, 'Р9: родитель другого клуба не видит');

-- Р4. Запись, повтор
select as_user(u(23));
select is((parent_event_join(u(51), u(31)) ->> 'applied')::boolean, true, 'Р4: ребенок записан');
select is((parent_event_join(u(51), u(31)) ->> 'applied')::boolean, false, 'Р4: повтор не создает вторую запись');
select is(st(u(51), u(31)), 'joined|false|true|-', 'Р4: состояние «записан», отмена доступна');
select throws_ok($$select parent_event_join(u(51), u(33))$$, '42501', 'forbidden', 'Р9: чужого ребенка записать нельзя');
select throws_ok($$select parent_event_leave(u(51), u(33))$$, '42501', 'forbidden', 'Р9: и отменить');
reset role;
select is((select count(*)::int from club_event_participants where event_id = u(51) and player_id = u(31)), 1, 'Р4: запись одна');
select is((select string_agg(coalesce(from_status, '-') || '>' || to_status || ':' || (actor_id = u(23)), ',') from club_event_participant_log where event_id = u(51)), '->active:true', 'Р8: в истории родитель');

-- Р10. Начисление у родителя
select as_user(u(23));
select ok(exists (select 1 from parent_dues() d where to_jsonb(d)::text like '%Пикник%'), 'Р10: начисление видно в долгах родителя');

-- Р5. Лимит
select as_user(u(24));
select parent_event_join(u(51), u(33));
select as_user(u(23));
select is(st(u(51), u(32)), 'none|false|false|event full', 'Р5: мест нет');
select throws_ok($$select parent_event_join(u(51), u(32))$$, '55000', 'event full', 'Р5: запись сверх лимита отклонена');

-- Р6, Р7. Отмена и возврат
reset role;
update club_event_participants set individual_price = 30 where event_id = u(51) and player_id = u(31);
select as_user(u(23));
select is((parent_event_leave(u(51), u(31)) ->> 'applied')::boolean, true, 'Р6: родитель отменил');
select is((parent_event_leave(u(51), u(31)) ->> 'applied')::boolean, false, 'Р6: повтор без изменений');
select is(st(u(51), u(31)), 'left|true|false|-', 'Р7: можно записать снова');
select is((select price from parent_events() where event_id = u(51) and player_id = u(31)), 30::numeric, 'Р7: индивидуальная цена сохранена');
select is((parent_event_join(u(51), u(31)) ->> 'applied')::boolean, true, 'Р7: записан снова');
reset role;
select is((select count(*)::int from club_event_participant_log where event_id = u(51) and participant_id = (select id from club_event_participants where event_id = u(51) and player_id = u(31))), 3, 'Р6: история: запись, отмена, запись');
select as_user(u(21));
select club_event_participant_cancel((select id from club_event_participants where event_id = u(51) and player_id = u(31)));
select as_user(u(23));
select is(st(u(51), u(31)), 'cancelled_by_club|false|false|cancelled by club', 'Р7: отменил администратор');
select throws_ok($$select parent_event_join(u(51), u(31))$$, '55000', 'cancelled by club', 'Р7: вернуть может только администратор');
select as_user(u(21));
select is((club_event_participant_restore((select id from club_event_participants where event_id = u(51) and player_id = u(31))) ->> 'applied')::boolean, true, 'Р8: администратор восстановил');

-- Р2. Сроки
reset role;
update club_events set signup_deadline = (now() at time zone 'Asia/Tbilisi') - interval '1 hour', capacity = null where id = u(51);
select as_user(u(23));
select throws_ok($$select parent_event_join(u(51), u(32))$$, '55000', 'deadline passed', 'Р2: срок записи прошел');
select throws_ok($$select parent_event_leave(u(51), u(31))$$, '55000', 'deadline passed', 'Р2: без отдельного срока отмена до срока записи');
select is((select count(*)::int from parent_events() where event_id = u(51) and player_id = u(31)), 1, 'Р3: после срока запись видна');
select as_user(u(21));
select club_event_signup_set(u(51), true, (now() at time zone 'Asia/Tbilisi') + interval '1 hour');
select as_user(u(23));
select is(st(u(51), u(31)), 'joined|false|true|-', 'Р2: отдельный срок отмены еще не прошел');
select is((parent_event_leave(u(51), u(31)) ->> 'applied')::boolean, true, 'Р2: отмена по своему сроку');
reset role;
update club_events set signup_deadline = null, cancel_deadline = null, starts_on = tbilisi_day(now()), starts_time = null where id = u(51);
select as_user(u(23));
select throws_ok($$select parent_event_join(u(51), u(31))$$, '55000', 'event started', 'Р2: в день мероприятия без времени запись закрыта');

-- Р3. Отмененное мероприятие
select parent_event_join(u(52), u(31));
reset role;
update club_events set status = 'cancelled' where id = u(52);
select as_user(u(23));
select is((select event_status || '|' || can_leave from parent_events() where event_id = u(52)), 'cancelled|false', 'Р3: отмененное видно записанным, действий нет');
select throws_ok($$select parent_event_leave(u(52), u(31))$$, '55000', 'event not active', 'Р3: отмена записи не нужна');

-- Р4. Отозванный доступ
reset role;
update club_events set status = 'active' where id = u(52);
update player_guardians set consent_revoked_at = now() where user_id = u(23) and player_id = u(31);
select as_user(u(23));
select throws_ok($$select parent_event_leave(u(52), u(31))$$, '42501', 'forbidden', 'Р4: без действующего доступа отказ');
select is((select count(*)::int from parent_events() where player_id = u(31)), 0, 'Р4: и ребенок не виден');
reset role;
update player_guardians set consent_revoked_at = null where user_id = u(23) and player_id = u(31);

-- Контракты БД (docs/DB_CONTRACTS.md)
select as_user(u(25));
select throws_ok($$select club_event_signup_set(u(53), true, null)$$, '42501', null, '[public.club_event_signup_set(uuid,boolean,timestamp without time zone)] direct');
select is((select count(*)::int from parent_events()), 0, '[public.parent_events()] direct');
select throws_ok($$select parent_event_join(u(52), u(31))$$, '42501', null, '[public.parent_event_join(uuid,uuid)] direct');
select throws_ok($$select parent_event_leave(u(52), u(31))$$, '42501', null, '[public.parent_event_leave(uuid,uuid)] direct');
select as_user(u(22));
select throws_ok($$select club_event_signup_set(u(53), true, null)$$, '42501', null, '[public.club_event_signup_set(uuid,boolean,timestamp without time zone)] cross-club');
select is((select count(*)::int from club_events where club_id = u(1)), 0, '[public.club_events] rls');
select as_user(u(26));
select is((select count(*)::int from parent_events()), 0, '[public.parent_events()] cross-club');
select throws_ok($$select parent_event_join(u(52), u(34))$$, 'P0002', 'event not found', '[public.parent_event_join(uuid,uuid)] cross-club');
select throws_ok($$select parent_event_leave(u(52), u(34))$$, 'P0002', 'event not found', '[public.parent_event_leave(uuid,uuid)] cross-club');
reset role;
select throws_ok($$insert into club_events (club_id, name, starts_on, base_price) values (u(999), 'x', '2099-01-01', 1)$$, '23503', null, '[public.club_events] constraint');
select ok(not has_function_privilege('anon', 'public.parent_event_join(uuid,uuid)', 'execute') and not has_function_privilege('anon', 'public.parent_events()', 'execute')
  and not has_function_privilege('authenticated', 'public.parent_event_block(public.club_events,text)', 'execute'), 'anon не вызывает, служебная закрыта');

-- Повтор и откат
select lives_ok(:'migration', 'повторное применение проходит');
select ok((select parent_signup from club_events where id = u(52)), 'повторное применение сохраняет настройку');
select lives_ok(:'rollback', 'откат проходит');
select is((select count(*)::int from club_event_participants where event_id = u(52)), 1, 'после отката записи на месте');
select * from finish();
rollback;
