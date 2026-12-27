-- pgTAP 0461 (#712): журнал уведомлений и счетчик «Уведомления не дошли». Условия Ж1–Ж10: docs/acceptance/notification-journal-0461.md.
-- Два вымышленных клуба, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.k(i int) returns uuid language sql immutable as $$ select ('04610000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
create function pg_temp.login(i int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(i), 'role', 'authenticated')::text, true); end $$;
insert into clubs (id, name) values (pg_temp.k(1), 'А'), (pg_temp.k(2), 'Б');
insert into club_profile (club_id, title, bot_username, invite_code, time_zone) values
  (pg_temp.k(1), 'А', 'bot0461a', 'inv-0461-a', 'Asia/Tbilisi'), (pg_temp.k(2), 'Б', 'bot0461b', 'inv-0461-b', 'America/Los_Angeles');
insert into users (id, telegram_id, club_id, is_admin, display_name) values
  (pg_temp.k(10), 461010, pg_temp.k(1), true, 'Админ А'), (pg_temp.k(11), 461011, pg_temp.k(1), false, 'Админ площадки'),
  (pg_temp.k(12), 461012, pg_temp.k(1), false, 'Владелец А'), (pg_temp.k(13), 461013, pg_temp.k(1), false, 'Мама Example'),
  (pg_temp.k(14), 461014, pg_temp.k(1), false, 'Папа Example'), (pg_temp.k(15), 461015, null, true, 'Админ без клуба'),
  (pg_temp.k(16), 461016, pg_temp.k(1), false, 'Два клуба'), (pg_temp.k(17), 461017, null, false, 'Никто'),
  (pg_temp.k(18), 461018, pg_temp.k(1), false, 'Уехал'), (pg_temp.k(20), 461020, pg_temp.k(2), true, 'Админ Б');
insert into location_admins (user_id, location) values (pg_temp.k(11), 'Исани');
insert into owner_private.grants (user_id, role, club_id) values (pg_temp.k(12), 'owner', pg_temp.k(1));
insert into groups (id, club_id, name) values (pg_temp.k(3), pg_temp.k(1), 'U9'), (pg_temp.k(4), pg_temp.k(2), 'U9');
insert into players (id, club_id, group_id, full_name, status) values
  (pg_temp.k(31), pg_temp.k(1), pg_temp.k(3), 'Ребенок А', 'active'), (pg_temp.k(32), pg_temp.k(2), pg_temp.k(4), 'Ребенок Б', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (pg_temp.k(31), pg_temp.k(16), 'v', now()), (pg_temp.k(32), pg_temp.k(16), 'v', now());

-- Ж5: клуб при постановке в очередь
select is(notification_club_of(pg_temp.k(13), null), pg_temp.k(1), 'Ж5: получатель одного клуба');
select is(notification_club_of(pg_temp.k(16), null), null::uuid, 'Ж5: получатель двух клубов, клуб не подтвержден');
select is(notification_club_of(pg_temp.k(16), array[pg_temp.k(32)]), pg_temp.k(2), 'Ж5: клуб известен по ребенку');
select is(notification_club_of(pg_temp.k(16), array[pg_temp.k(31), pg_temp.k(32)]), null::uuid, 'Ж5: дети из двух клубов');
select is(notification_club_of(pg_temp.k(13), array[pg_temp.k(999)]), null::uuid, 'Ж5: ребенка уже нет, клуб не угадываем');
select is(notification_club_of(pg_temp.k(17), null), null::uuid, 'Ж5: человек без клуба при нескольких клубах');

-- Ж2, Ж6: строки последних 7 суток
insert into notifications (id, user_id, kind, text, state, created_at, last_error, player_ids) values
  (pg_temp.k(201), pg_temp.k(13), 'rsvp_invite', 'Текст маме', 'failed', now() - interval '6 days 23 hours', 'Forbidden: bot was blocked by the user', null),
  (pg_temp.k(202), pg_temp.k(13), 'rsvp_invite', 'Старое', 'failed', now() - interval '7 days 1 minute', 'x', null),
  (pg_temp.k(203), pg_temp.k(16), 'payment', 'Чужой секретный текст', 'failed', now() - interval '1 hour', 'boom internal 10.0.0.1', null),
  (pg_temp.k(204), pg_temp.k(16), 'payment', 'Про ребенка Б', 'failed', now() - interval '1 hour', null, array[pg_temp.k(32)]),
  (pg_temp.k(205), pg_temp.k(16), 'payment', 'Про ребенка А', 'failed', now() - interval '2 hours', null, array[pg_temp.k(31)]),
  (pg_temp.k(206), pg_temp.k(17), 'lead', 'Ничей', 'failed', now() - interval '1 hour', null, null),
  (pg_temp.k(207), pg_temp.k(18), 'booking', 'До перехода', 'failed', now() - interval '1 hour', null, null),
  (pg_temp.k(208), pg_temp.k(14), 'bonus', 'Дошло', 'sent', now() - interval '1 hour', null, null);
select is((select jsonb_agg(jsonb_build_array(n.club_id, n.player_ids, n.text) order by n.id) from notifications n where n.id in (pg_temp.k(204), pg_temp.k(208))),
  jsonb_build_array(jsonb_build_array(pg_temp.k(2), array[pg_temp.k(32)], 'Про ребенка Б'), jsonb_build_array(pg_temp.k(1), null, 'Дошло')), 'Ж5: триггер ставит клуб и не меняет player_ids и текст');
-- человек перешел в клуб Б уже после отправки
update users set club_id = pg_temp.k(2) where id = pg_temp.k(18);

set local role authenticated;
select pg_temp.login(10);
select is(notifications_failed_recent(), 4, 'Ж1: счетчик клуба А: мама, неподтвержденная, про ребенка А, ушедший');
select is((notification_journal_page(null, null, 'failed') #>> '{summary,failed}')::int, notifications_failed_recent(), 'Ж2: журнал без дат дает то же число, что счетчик');
select is(jsonb_array_length(notification_journal_page(null, null, 'failed') -> 'rows'), notifications_failed_recent(), 'Ж2: и столько же строк');
select is((select array_agg(r ->> 'id' order by r ->> 'id') from jsonb_array_elements(notification_journal_page(null, null, 'failed') -> 'rows') r),
  array[pg_temp.k(201), pg_temp.k(203), pg_temp.k(205), pg_temp.k(207)]::text[], '[public.notification_journal_page(date,date,text,text,uuid,boolean,text,jsonb,integer)] direct');
select is((select jsonb_build_array(r -> 'hidden', r -> 'preview') from jsonb_array_elements(notification_journal_page(null, null) -> 'rows') r where r ->> 'id' = pg_temp.k(203)::text),
  '[true, ""]'::jsonb, 'Ж6: клуб не подтвержден, строка есть, текста нет');
select is(notification_journal_detail(pg_temp.k(203)) - array['created', 'claimed', 'sent'],
  jsonb_build_object('id', pg_temp.k(203), 'recipient', pg_temp.k(16), 'name', 'Два клуба', 'kind', 'payment', 'state', 'failed', 'attempts', 0, 'checks', 0,
    'reason', 'unknown', 'hidden', true, 'body', ''), '[public.notification_journal_detail(uuid)] direct');
select is(notification_journal_detail(pg_temp.k(205)) ->> 'body', 'Про ребенка А', 'Ж6: клуб подтвержден по ребенку, текст виден');
select is(notification_journal_detail(pg_temp.k(204)), null::jsonb, 'Ж8: подтвержденное за клубом Б не открыть');
select is(notification_journal_detail(pg_temp.k(999)), null::jsonb, 'Ж8: несуществующая строка выглядит так же');
select is(notification_journal_detail(pg_temp.k(201)) ->> 'reason', 'blocked', 'Ж7: причина кодом');
select ok((notification_journal_page(null, null) || notification_journal_detail(pg_temp.k(203)))::text !~ 'boom|10\.0\.0\.1|секретный|diagnostic|last_error', 'Ж7: исходной ошибки и чужого текста нет');
select throws_ok($$select notification_journal_page(null, current_date)$$, '22023', 'invalid filters', 'Ж2: одна дата из двух');
select throws_ok($$select notification_journal_page(current_date, null)$$, '22023', 'invalid filters', 'Ж2: одна дата из двух');
select throws_ok($$select notification_journal_page('2026-05-01', '2026-06-01')$$, '22023', 'invalid filters', 'Ж3: больше 31 дня');
select throws_ok($$select notification_journal_page(null, null, p_cursor => '{}')$$, '22023', 'invalid cursor', 'Ж9: пустой курсор');
select throws_ok('select * from notifications', '42501', null, 'Ж10: прямого чтения очереди нет');

select pg_temp.login(20);
select is(notifications_failed_recent(), 2, 'Ж6: клуб Б видит неподтвержденную и свою');
select is((select array_agg(r ->> 'id' order by r ->> 'id') from jsonb_array_elements(notification_journal_page(null, null, 'failed') -> 'rows') r),
  array[pg_temp.k(203), pg_temp.k(204)]::text[], '[public.notification_journal_page(date,date,text,text,uuid,boolean,text,jsonb,integer)] cross-club');
select is(notification_journal_detail(pg_temp.k(207)), null::jsonb, '[public.notification_journal_detail(uuid)] cross-club');
select is(notifications_failed_recent(), (notification_journal_page(null, null, 'failed') #>> '{summary,total}')::int, '[public.notifications_failed_recent()] cross-club');

-- Ж4: доступ
select pg_temp.login(11);
select throws_ok('select notification_journal_page(null, null)', '42501', 'forbidden', 'Ж4: администратор площадки');
select throws_ok('select notification_journal_detail(pg_temp.k(201))', '42501', 'forbidden', 'Ж4: администратор площадки, карточка');
select pg_temp.login(12);
select throws_ok('select notification_journal_page(null, null)', '42501', 'forbidden', 'Ж4: владелец без признака администратора');
select pg_temp.login(13);
select throws_ok('select notification_journal_detail(pg_temp.k(201))', '42501', 'forbidden', 'Ж4: сам получатель');
select pg_temp.login(15);
select throws_ok('select notification_journal_page(null, null)', '42501', 'forbidden', 'Ж4: администратор без клуба');
select throws_ok('select notification_journal_detail(pg_temp.k(201))', '42501', 'forbidden', 'Ж4: администратор без клуба, карточка');
select set_config('request.jwt.claims', '{}', true);
select throws_ok('select notification_journal_page(null, null)', '42501', 'forbidden', 'Ж4: без пользователя');
reset role;

-- Ж3, Ж9: дни по поясу клуба и страницы
insert into notifications (id, user_id, kind, text, created_at, state, last_error, attempts)
select pg_temp.k(i), pg_temp.k(case when i = 300 then 13 else 14 end), 'rsvp_invite',
  E'Код: 1234\nhttps://example.invalid/?sig=hidden\n' || repeat('a ', 60), '2026-05-01 00:00+04',
  case when i = 300 then 'failed' when i = 301 then 'skipped' else 'pending' end,
  case when i = 300 then 'unknown private error' when i = 301 then 'consent' end, case when i = 302 then 3 else 0 end
from generate_series(300, 350) i;
insert into notifications (id, user_id, kind, text, created_at) values
  (pg_temp.k(351), pg_temp.k(14), 'future_kind', 'Следующий день', '2026-05-02 00:00+04'), (pg_temp.k(352), pg_temp.k(14), 'future_kind', 'Конец дня', '2026-05-01 23:59:59.999999+04'),
  (pg_temp.k(353), pg_temp.k(20), 'b', 'Начало дня в клубе Б', '2026-05-01 00:00-07'), (pg_temp.k(354), pg_temp.k(20), 'b', 'Накануне', '2026-04-30 23:59-07');
create temp table untouched as select * from notifications;
grant select on untouched to authenticated;
create function pg_temp.page(c jsonb default null) returns jsonb language sql as $$ select notification_journal_page('2026-05-01', '2026-05-01', p_cursor => c) $$;
set local role authenticated;
select pg_temp.login(10);
select is(pg_temp.page() #>> '{summary,total}', '52', 'Ж3: сутки клуба А целиком');
select is(pg_temp.page() #>> '{summary,stalled}', '1', 'зависшие отдельно');
select is(pg_temp.page() #>> '{summary,old}', '50', 'дольше 15 минут');
select is(jsonb_array_length(pg_temp.page() -> 'rows'), 25, 'Ж9: первая страница');
select is((with recursive p(n, j) as (select 1, pg_temp.page() union all select n + 1, pg_temp.page(j -> 'next_cursor') from p where j -> 'next_cursor' <> 'null'::jsonb and n < 9)
  select array[max(n), count(*), count(distinct r ->> 'id')]::int[] from p, jsonb_array_elements(j -> 'rows') r), array[3, 52, 52], 'Ж9: три страницы без повторов и пропусков');
select is((with recursive p(n, j) as (select 1, notification_journal_page(null, null, 'failed', page_size => 1)
    union all select n + 1, notification_journal_page(null, null, 'failed', p_cursor => j -> 'next_cursor', page_size => 1) from p where j -> 'next_cursor' <> 'null'::jsonb and n < 9)
  select count(distinct r ->> 'id')::int from p, jsonb_array_elements(j -> 'rows') r), notifications_failed_recent(), 'Ж9: и для периода счетчика');
select is(length(pg_temp.page() #>> '{rows,1,preview}'), 80, 'длина начала текста');
select ok(notification_journal_detail(pg_temp.k(300))::text !~ '1234|hidden=|sig|private error', 'Ж7: код, ссылка и ошибка убраны');
select is(notification_journal_detail(pg_temp.k(301)) ->> 'reason', 'consent', 'причина пропуска');
select is(jsonb_array_length(notification_journal_page('2026-05-01', '2026-05-01', name_query => 'ex') -> 'people'), 2, 'поиск получателя в периоде');
select is(notification_journal_page('2026-05-01', '2026-05-01', recipient_id => pg_temp.k(13)) #>> '{summary,total}', '1', 'фильтр получателя');
select pg_temp.login(20);
select is(pg_temp.page() #>> '{summary,total}', '1', 'Ж3: сутки клуба Б по его поясу');
reset role;
select ok(not exists ((table notifications except table untouched) union all (table untouched except table notifications)), 'Ж10: просмотр ничего не меняет');

-- Ж7: очистка и причины
select is(notification_journal_clean(E'Код:\nABCD'), '•••', 'код на следующей строке');
select ok(notification_journal_clean('https://example.invalid/test?sig=private') not like '%private%', 'подписанная ссылка');
select ok(notification_journal_clean('Example test@example.invalid +000 000 000') !~ '@|000', 'контакты');
select is(notification_journal_reason('403'), 'unknown', '403 сам по себе ничего не доказывает');
select is(notification_journal_reason('stalled: timeout'), 'stalled', 'обработка не завершилась');

-- [public.notifications]: клиенту закрыта, клуб только существующий
set local role authenticated;
select pg_temp.login(10);
select throws_ok($$update notifications set club_id = null$$, '42501', null, '[public.notifications] rls');
reset role;
select throws_ok($$insert into notifications (user_id, kind, text, club_id) values (pg_temp.k(13), 't', 't', pg_temp.k(77))$$, '23503', null, '[public.notifications] constraint');
select ok(not exists (select 1 from unnest(array['anon', 'service_role']) r, unnest(array['notification_journal_page(date,date,text,text,uuid,boolean,text,jsonb,integer)',
  'notification_journal_detail(uuid)', 'notification_club_rows(uuid,timestamptz,timestamptz)', 'notification_club_of(uuid,uuid[])']) f where has_function_privilege(r, 'public.' || f, 'execute')),
  'О1: anon и service_role функции журнала закрыты');
select ok(not has_function_privilege('authenticated', 'public.notification_club_rows(uuid,timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.notification_club_of(uuid,uuid[])', 'execute'), 'О1: внутренние функции клиенту закрыты');
-- прежний клиент: счетчик одним числом, постановка в очередь без club_id
set local role authenticated;
select pg_temp.login(10);
select is(notifications_failed_recent(), 4, '[public.notifications_failed_recent()] legacy');
select is(notifications_failed_recent(), 4, '[public.notifications_failed_recent()] direct');
create temp table notifications (id uuid, user_id uuid, state text, created_at timestamptz, club_id uuid);
select is(notifications_failed_recent(), 4, 'временная таблица счетчик не подменяет');
select is(notification_journal_page(null, null, 'failed') #>> '{summary,failed}', '4', 'и журнал тоже');
reset role;
select * from finish();
rollback;
