-- pgTAP: гостевая веб-заявка на сбор (0480, #1223). Условия: docs/acceptance/camp-guest-web-0480.md (Г1–Г12).
begin;
create extension if not exists pgtap;
select plan(159);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты создаются заново и получают их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
\i db/ops/rollback-0480-camp-guest-web.sql
create temp table old_fn as select p.oid::regprocedure::text sig, md5(pg_get_functiondef(p.oid)) body, p.proacl::text acl
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname like 'camp\_%';
\i db/migrations/0480_camp_guest_web.sql
select is((select count(*)::int from old_fn o left join pg_proc p on p.oid = to_regprocedure(o.sig)
  where p.oid is null or md5(pg_get_functiondef(p.oid)) <> o.body or p.proacl::text is distinct from o.acl), 0, 'Г12: прежние функции сборов и их права не изменились');
select ok((select count(*) from old_fn) > 30, 'Г12: сравнение не пустое');

create function pg_temp.k(n int) returns uuid language sql immutable as $$ select ('04800000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.code(n int) returns uuid language sql immutable as $$ select ('0480c0de-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.as_role(r text) returns void language plpgsql as $$
begin perform set_config('role', r, true); perform set_config('request.jwt.claims', json_build_object('role', r)::text, true); end $$;
create function pg_temp.as_pg() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '{}', true); end $$;

insert into clubs (id, name) values (pg_temp.k(1), 'Клуб 0480'), (pg_temp.k(2), 'Чужой клуб 0480');
insert into club_profile (club_id, title, bot_username, invite_code, time_zone) values
  (pg_temp.k(1), 'Клуб 0480', 'club480bot', 'club-480', 'Asia/Tbilisi'), (pg_temp.k(2), 'Чужой 0480', 'other480bot', 'other-480', 'Asia/Kamchatka');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.k(11), 9480011, 'Владелец', true, pg_temp.k(1)),
  (pg_temp.k(12), 9480012, 'Админ', true, pg_temp.k(1)),
  (pg_temp.k(13), 9480013, 'Семья', false, pg_temp.k(1)),
  (pg_temp.k(14), 9480014, 'Другая семья', false, pg_temp.k(1)),
  (pg_temp.k(15), 9480015, 'Владелец чужого клуба', true, pg_temp.k(2)),
  (pg_temp.k(16), 9480016, 'Семья чужого клуба', false, pg_temp.k(2)),
  (pg_temp.k(17), 9480017, 'Бывший владелец', true, pg_temp.k(1)),
  (pg_temp.k(18), 9480018, 'Тренер', false, pg_temp.k(1)),
  (pg_temp.k(19), 9480019, 'Без клуба', false, pg_temp.k(1));
update users set club_id = null where id = pg_temp.k(19);
insert into owner_private.grants (user_id, role, club_id) values (pg_temp.k(11), 'owner', pg_temp.k(1)), (pg_temp.k(15), 'owner', pg_temp.k(2)), (pg_temp.k(17), 'owner', pg_temp.k(1));
update owner_private.grants set revoked_at = now(), revoked_by = pg_temp.k(11) where user_id = pg_temp.k(17);
insert into camps (id, club_id, name, location, starts_on, ends_on, active, slug, capacity) values
  (pg_temp.k(31), pg_temp.k(1), 'Летний сбор', 'Surami', '2099-01-03', '2099-01-10', true, 'summer-480', 2),
  (pg_temp.k(32), pg_temp.k(2), 'Чужой сбор', 'Far', '2099-02-01', '2099-02-05', true, 'other-480', null),
  (pg_temp.k(33), pg_temp.k(1), 'Пустой сбор', null, '2099-01-03', '2099-01-10', false, null, null);
insert into camp_tariffs (id, camp_id, name, price, active) values
  (pg_temp.k(41), pg_temp.k(31), 'Футболист', 1000, true), (pg_temp.k(42), pg_temp.k(31), 'Старый', 900, false), (pg_temp.k(43), pg_temp.k(32), 'Чужой', 50, true);

create function pg_temp.submit(n int, child text default 'Тест Ребенок', slug text default 'summer-480', consent text default 'camp-guest-1', tid uuid default pg_temp.k(41),
  birth date default '2014-02-01', parent text default 'Тест Мама', phone text default '+995 555 00-00-01') returns jsonb language sql as $$
  select camp_guest_submit(slug, pg_temp.code(n), child, birth, parent, phone, tid, consent) $$;
create function pg_temp.opened(n int, tg bigint, bot text default 'club480bot') returns jsonb language sql as $$ select camp_guest_open_by_telegram(bot, tg, pg_temp.code(n)) $$;
create function pg_temp.confirm(n int, tg bigint, bot text default 'club480bot', auth uuid default null, nm text default null) returns jsonb language sql as $$
  select camp_guest_confirm_by_telegram(bot, tg, pg_temp.code(n), auth, nm) $$;

-- Права
select is((select string_agg(r || ':' || t || ':' || p, ', ') from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['camp_guest_intake', 'camp_guest_requests']) t,
  unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p where has_table_privilege(r, 'public.' || t, p)), null, 'Г5: таблицы закрыты для всех ролей');
select is((select count(*)::int from pg_class where oid in ('camp_guest_intake'::regclass, 'camp_guest_requests'::regclass) and relrowsecurity), 2, 'Г5: RLS включен');
select is((select string_agg(p.proname || '=' || (select coalesce(string_agg(r, '+' order by r), '-') from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute')), ' ' order by p.proname)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'camp\_guest\_%' or p.proname = 'camp_my_applications')),
  'camp_guest_accepting=- camp_guest_blockers=- camp_guest_confirm_by_telegram=service_role camp_guest_consent_version=- camp_guest_decision_guard=- camp_guest_discard_by_telegram=service_role '
  'camp_guest_form=anon+authenticated camp_guest_intake_get=authenticated camp_guest_intake_set=authenticated camp_guest_intake_state=- camp_guest_name_ok=- camp_guest_open_by_telegram=service_role '
  'camp_guest_purge=- camp_guest_state=- camp_guest_submit=anon+authenticated camp_my_applications=authenticated', 'права на функции');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'camp\_guest\_%' or p.proname = 'camp_my_applications') and p.proconfig is distinct from array['search_path=""']), 0, 'search_path пустой у всех');

-- Г1
select pg_temp.as_role('anon');
select is(camp_guest_form('summer-480'), null, 'Г1: форма закрыта по умолчанию');
select throws_ok('select pg_temp.submit(1)', '22023', 'camp closed', 'Г1: отправка закрыта по умолчанию');
select throws_ok($$select camp_guest_submit('нет-такого', pg_temp.code(1), 'Тест Ребенок', '2014-02-01', 'Тест Мама', '5555555', pg_temp.k(41), 'camp-guest-1')$$, '22023', 'camp closed', 'Г1: неизвестный сбор не отличим от закрытого');

-- Г2
select pg_temp.as_user(pg_temp.k(12));
select is(camp_guest_intake_get(pg_temp.k(31)), '{"open": false, "waiting": 0, "blockers": [], "accepting": false, "can_change": false}'::jsonb, 'Г2: администратор видит состояние');
select throws_ok('select camp_guest_intake_set(pg_temp.k(31), true)', '42501', 'forbidden', 'Г2: администратор без права владельца не включает');
select pg_temp.as_user(pg_temp.k(17));
select throws_ok('select camp_guest_intake_set(pg_temp.k(31), true)', '42501', 'forbidden', 'Г2: отозванный владелец не включает');
select pg_temp.as_user(pg_temp.k(15));
select throws_ok('select camp_guest_intake_set(pg_temp.k(31), true)', '42501', 'forbidden', '[public.camp_guest_intake_set(uuid,boolean)] cross-club');
select throws_ok('select camp_guest_intake_get(pg_temp.k(31))', '42501', 'forbidden', '[public.camp_guest_intake_get(uuid)] cross-club');
select pg_temp.as_user(pg_temp.k(13));
select throws_ok('select camp_guest_intake_get(pg_temp.k(31))', '42501', 'forbidden', 'Г2: родитель не видит');
select throws_ok('select camp_guest_intake_set(pg_temp.k(31), true)', '42501', 'forbidden', 'Г2: родитель не включает');
select pg_temp.as_user(pg_temp.k(18));
select throws_ok('select camp_guest_intake_get(pg_temp.k(31))', '42501', 'forbidden', 'Г2: тренер не видит');
select pg_temp.as_role('authenticated');
select throws_ok('select camp_guest_intake_get(pg_temp.k(31))', '42501', null, 'Г2: без пользователя отказ');
select pg_temp.as_user(pg_temp.k(11));
select throws_ok('select camp_guest_intake_set(pg_temp.k(999), true)', 'P0002', 'camp not found', 'Г2: нет сбора');
select throws_ok('select camp_guest_intake_set(pg_temp.k(31), null)', '22023', 'bad value', 'Г2: пустое значение');
select is(camp_guest_intake_get(pg_temp.k(33))->'blockers', '["not_active", "no_link", "no_tariff"]'::jsonb, 'Г3: причины перечислены');
select throws_ok('select camp_guest_intake_set(pg_temp.k(33), true)', '22023', 'intake blocked', 'Г3: включить нельзя');
select is(camp_guest_intake_set(pg_temp.k(31), true), '{"open": true, "waiting": 0, "blockers": [], "accepting": true, "can_change": true}'::jsonb, '[public.camp_guest_intake_set(uuid,boolean)] direct');
select is(camp_guest_intake_set(pg_temp.k(31), true)->'open', 'true'::jsonb, 'Г2: повтор безопасен');
select is(camp_guest_intake_get(pg_temp.k(31))->'can_change', 'true'::jsonb, '[public.camp_guest_intake_get(uuid)] direct');
select pg_temp.as_pg();
select is((select count(*)::int from audit_log where entity = 'camp_guest_intake' and entity_id = pg_temp.k(31) and actor_id = pg_temp.k(11)), 1, 'Г2: в журнале одно изменение, повтор не пишется');

-- Г3: даты по поясу клуба сбора
select pg_temp.as_role('anon');
select is(camp_guest_form(' Summer-480 '), jsonb_build_object('bot', 'club480bot', 'consent_version', 'camp-guest-1', 'tariffs', jsonb_build_array(jsonb_build_object('id', pg_temp.k(41), 'name', 'Футболист', 'price', 1000))), '[public.camp_guest_form(text)] direct');
select is(camp_guest_form('other-480'), null, '[public.camp_guest_form(text)] cross-club');
select pg_temp.as_pg();
update camps set booking_deadline = (now() at time zone 'Asia/Tbilisi')::date where id = pg_temp.k(31);
select isnt(camp_guest_form('summer-480'), null, 'Г3: в день срока брони прием открыт');
update camps set booking_deadline = (now() at time zone 'Asia/Tbilisi')::date - 1 where id = pg_temp.k(31);
select is(camp_guest_form('summer-480'), null, 'Г3: после срока брони закрыт');
select is(camp_guest_blockers(pg_temp.k(31)), array['deadline_passed'], 'Г3: причина срока');
update camps set booking_deadline = null, starts_on = (now() at time zone 'Asia/Tbilisi')::date where id = pg_temp.k(31);
select is(camp_guest_blockers(pg_temp.k(31)), array['started'], 'Г3: в день начала закрыт');
update camps set starts_on = '2099-01-03' where id = pg_temp.k(31);
-- Пояс: у двух поясов с разницей 26 часов сегодняшнее число всегда разное.
update camps set booking_deadline = (now() at time zone 'Asia/Kamchatka')::date where id = pg_temp.k(32);
update camps set booking_deadline = (now() at time zone 'America/Los_Angeles')::date where id = pg_temp.k(31);
update club_profile set time_zone = 'America/Los_Angeles' where club_id = pg_temp.k(1);
select is(camp_guest_blockers(pg_temp.k(31)) || camp_guest_blockers(pg_temp.k(32)), '{}'::text[], 'Г3: у каждого сбора день своего клуба');
update camps set booking_deadline = (now() at time zone 'America/Los_Angeles')::date - 1 where id = pg_temp.k(31);
update camps set booking_deadline = (now() at time zone 'Asia/Kamchatka')::date - 1 where id = pg_temp.k(32);
select is(camp_guest_blockers(pg_temp.k(31)) || camp_guest_blockers(pg_temp.k(32)), array['deadline_passed', 'deadline_passed'], 'Г3: вчера по поясу клуба это уже закрыто');
update club_profile set time_zone = 'Asia/Tbilisi' where club_id = pg_temp.k(1);
update camps set booking_deadline = null where id in (pg_temp.k(31), pg_temp.k(32));
update club_profile set bot_username = null where club_id = pg_temp.k(1);
select is(camp_guest_blockers(pg_temp.k(31)), array['no_bot'], 'Г3: без бота закрыт');
update club_profile set bot_username = 'club480bot' where club_id = pg_temp.k(1);

-- Г4
select pg_temp.as_role('anon');
select throws_ok('select pg_temp.submit(1, consent => null)', '22023', 'consent required', 'Г4: без согласия');
select throws_ok($$select pg_temp.submit(1, consent => 'camp-guest-0')$$, '22023', 'consent required', 'Г4: другая версия согласия');
select throws_ok($$select pg_temp.submit(1, child => ' ')$$, '22023', 'bad application', 'Г4: пустое имя');
select throws_ok($$select pg_temp.submit(1, child => null)$$, '22023', 'bad application', 'Г4: имя null');
select throws_ok($$select pg_temp.submit(1, child => 'http://evil.example')$$, '22023', 'bad application', 'Г4: ссылка вместо имени');
select throws_ok($$select pg_temp.submit(1, parent => '@spam')$$, '22023', 'bad application', 'Г4: упоминание вместо имени');
select throws_ok($$select pg_temp.submit(1, child => repeat('а', 81))$$, '22023', 'bad application', 'Г4: длинное имя');
select throws_ok($$select pg_temp.submit(1, birth => '1999-12-31')$$, '22023', 'bad application', 'Г4: дата раньше 2000 года');
select throws_ok($$select pg_temp.submit(1, birth => current_date + 3)$$, '22023', 'bad application', 'Г4: дата в будущем');
select throws_ok($$select pg_temp.submit(1, birth => null)$$, '22023', 'bad application', 'Г4: даты нет');
select throws_ok($$select pg_temp.submit(1, phone => 'звоните')$$, '22023', 'bad application', 'Г4: телефон');
select throws_ok($$select pg_temp.submit(1, phone => null)$$, '22023', 'bad application', 'Г4: телефона нет');
select throws_ok($$select camp_guest_submit('summer-480', null, 'Тест Ребенок', '2014-02-01', 'Тест Мама', '5555555', pg_temp.k(41), 'camp-guest-1')$$, '22023', 'bad application', 'Г4: кода нет');
select throws_ok('select pg_temp.submit(1, tid => pg_temp.k(42))', '22023', 'tariff not found', 'Г4: выключенный тариф');
select throws_ok('select pg_temp.submit(1, tid => pg_temp.k(43))', '22023', 'tariff not found', '[public.camp_guest_submit(text,uuid,text,date,text,text,uuid,text)] cross-club');

-- Г5
create temp table r1 as select pg_temp.submit(1) j;
select is((select j->>'link' from r1), 'https://t.me/club480bot?start=cg_' || pg_temp.code(1), '[public.camp_guest_submit(text,uuid,text,date,text,text,uuid,text)] direct');
select is((select (j->>'expires_at')::timestamptz from r1), now() + interval '30 minutes', 'Г6: срок 30 минут');
select is(pg_temp.submit(1), (select j from r1), 'Г5: повтор с теми же данными дает тот же ответ');
select throws_ok($$select pg_temp.submit(1, child => 'Другой Ребенок')$$, '22023', 'code used', 'Г5: тот же код с другими данными');
select lives_ok('select pg_temp.submit(2, child => ''Второй Ребенок'')', 'Г5: вторая форма');
select lives_ok('select pg_temp.submit(3, child => ''Третий Ребенок'')', 'Г5: третья форма');
select throws_ok('select * from camp_guest_requests', '42501', null, '[public.camp_guest_requests] rls');
select throws_ok('select * from camp_guest_intake', '42501', null, '[public.camp_guest_intake] rls');
select pg_temp.as_role('service_role');
select throws_ok('select * from camp_guest_requests', '42501', null, 'Г5: служебный ключ черновик не читает');
select pg_temp.as_pg();
select is((select count(*)::int from camp_guest_requests where camp_id = pg_temp.k(31)), 3, 'Г5: повтор не создал черновик');
select is((select count(*)::int from camp_guest_requests q where to_jsonb(q)::text like '%0480c0de%'), 0, 'Г5: код в базе не хранится');
select is((select count(*)::int from camp_applications where camp_id = pg_temp.k(31)) + (select count(*)::int from camp_participants where camp_id = pg_temp.k(31))
  + (select count(*)::int from notifications where user_id in (pg_temp.k(11), pg_temp.k(12))), 0, 'Г5: заявки, места и уведомлений нет');
select throws_ok($$insert into camp_guest_requests (code_hash, camp_id, consent_version) values ('\x01', pg_temp.k(31), 'camp-guest-1')$$, '23514', null, '[public.camp_guest_requests] constraint');
select throws_ok($$insert into camp_guest_intake (camp_id, opened_by) values (pg_temp.k(999), pg_temp.k(11))$$, '23503', null, '[public.camp_guest_intake] constraint');
select pg_temp.as_user(pg_temp.k(12));
select is((select count(*)::int from camp_applications where camp_id = pg_temp.k(31)), 0, 'Г5: в очереди администратора черновика нет');
select is(camp_guest_intake_get(pg_temp.k(31))->'waiting', '3'::jsonb, 'Г5: администратор видит только число');

-- Г7
select pg_temp.as_role('service_role');
select is(pg_temp.opened(1, 9480013, 'other480bot'), '{"ok": false, "code": "expired"}'::jsonb, '[public.camp_guest_open_by_telegram(text,bigint,uuid)] cross-club');
select is(pg_temp.confirm(1, 9480013, 'other480bot'), '{"ok": false, "code": "expired"}'::jsonb, '[public.camp_guest_confirm_by_telegram(text,bigint,uuid,uuid,text)] cross-club');
select is(camp_guest_discard_by_telegram('other480bot', pg_temp.code(1)), false, '[public.camp_guest_discard_by_telegram(text,uuid)] cross-club');
select is(pg_temp.opened(99, 9480013), '{"ok": false, "code": "expired"}'::jsonb, 'Г7: неизвестный код');
select is(pg_temp.opened(1, 9480013) - 'expires_at', '{"ok": true, "state": "draft", "camp": "Летний сбор", "child": "Тест Ребенок", "tariff": "Футболист", "starts_on": "2099-01-03", "ends_on": "2099-01-10"}'::jsonb, '[public.camp_guest_open_by_telegram(text,bigint,uuid)] direct');
select is(pg_temp.confirm(1, 9480013, '@Club480Bot'), '{"ok": true, "state": "new", "camp": "Летний сбор", "child": "Тест Ребенок"}'::jsonb, '[public.camp_guest_confirm_by_telegram(text,bigint,uuid,uuid,text)] direct');
select is(coalesce(current_setting('request.jwt.claim.sub', true), ''), '', 'Г7: пользователь после вызова не остается в сеансе');
select is(pg_temp.confirm(1, 9480013)->>'state', 'new', 'Г7: повторное нажатие отвечает статусом');
select is(pg_temp.confirm(1, 9480014), '{"ok": false, "code": "taken"}'::jsonb, 'Г7: чужой аккаунт заявку не получает');
select is(pg_temp.opened(1, 9480014), '{"ok": false, "code": "taken"}'::jsonb, 'Г10: чужой аккаунт статус не видит');
select is(camp_guest_discard_by_telegram('club480bot', pg_temp.code(1)), false, 'Г7: отправленную заявку «Не отправлять» не удаляет');
select pg_temp.as_pg();
select is((select count(*)::int from camp_applications where camp_id = pg_temp.k(31)), 1, 'Г7: заявка одна');
select is((select jsonb_build_array(owner_user_id, child_name, child_birth, parent_name, parent_phone, tariff_id, status, comment) from camp_applications where camp_id = pg_temp.k(31)),
  jsonb_build_array(pg_temp.k(13), 'Тест Ребенок', '2014-02-01', 'Тест Мама', '+995 555 00-00-01', pg_temp.k(41), 'new', null), 'Г7: данные заявки');
select is((select jsonb_build_array(child_name, child_birth, parent_name, parent_phone, tariff_id, consent_version, consent_at is not null, confirmed_at is not null) from camp_guest_requests where application_id is not null),
  '[null, null, null, null, null, "camp-guest-1", true, true]'::jsonb, 'Г7: личные данные из черновика стерты, согласие осталось');
select pg_temp.as_role('anon');
select throws_ok('select pg_temp.submit(1)', '22023', 'code used', 'Г7: код второй раз не используется');
select lives_ok('select pg_temp.submit(4)', 'Г7: тот же ребенок еще раз (форма не раскрывает, что заявка есть)');
select pg_temp.as_role('service_role');
select is(pg_temp.confirm(4, 9480014), '{"ok": false, "code": "already"}'::jsonb, 'Г7: дубль ребенка отклонен');
select is(camp_guest_discard_by_telegram('club480bot', pg_temp.code(4)), true, '[public.camp_guest_discard_by_telegram(text,uuid)] direct');
select is(pg_temp.confirm(4, 9480014)->>'code', 'expired', 'Г7: удаленный черновик не подтверждается');

-- Г8
select is(pg_temp.confirm(2, 9480016), '{"ok": false, "code": "other_club"}'::jsonb, 'Г8: человек другого клуба');
select is(pg_temp.confirm(2, 9480777), '{"ok": false, "code": "need_user"}'::jsonb, 'Г8: новому человеку нужен аккаунт');
select is(pg_temp.confirm(2, 9480777, 'club480bot', pg_temp.k(13), 'Самозванец'), '{"ok": false, "code": "error"}'::jsonb, 'Г8: чужой ID аккаунта не принимается');
select is(pg_temp.confirm(2, 9480777, 'club480bot', pg_temp.k(77), 'Новая Семья')->>'state', 'new', 'Г8: новый человек');
select is(pg_temp.confirm(3, 9480019)->>'state', 'new', 'Г8: человек без клуба');
select pg_temp.as_pg();
select is((select jsonb_build_array(id, club_id, display_name, is_admin) from users where telegram_id = 9480777), jsonb_build_array(pg_temp.k(77), pg_temp.k(1), 'Новая Семья', false), 'Г8: аккаунт с ID входа и клубом сбора');
select is((select club_id from users where id = pg_temp.k(19)), pg_temp.k(1), 'Г8: клуб записан');
select is((select club_id from users where id = pg_temp.k(16)), pg_temp.k(2), 'Г8: чужой клуб не меняется');
select is((select count(*)::int from players where club_id = pg_temp.k(1)), 0, 'Г9: профиль игрока не создан');

-- Г6
select pg_temp.as_role('anon');
select lives_ok('select pg_temp.submit(5, child => ''Поздний Ребенок'')', 'Г6: черновик');
select pg_temp.as_pg();
update camp_guest_requests set consent_at = now() - interval '30 minutes' where child_name = 'Поздний Ребенок';
select pg_temp.as_role('service_role');
select is(pg_temp.opened(5, 9480014)->>'code', 'expired', 'Г6: через 30 минут не открывается');
select is(pg_temp.confirm(5, 9480014)->>'code', 'expired', 'Г6: через 30 минут не подтверждается');
select pg_temp.as_pg();
select is(camp_guest_purge(), 1, 'Г6: очистка удаляет просроченный черновик');
select is(camp_guest_purge(), 0, 'Г6: подтвержденные записи очистка не трогает');

-- Г9, Г10
create function pg_temp.app(c text) returns uuid language sql security definer as $$ select id from public.camp_applications where child_name = c $$;
select pg_temp.as_user(pg_temp.k(13));
select is((select jsonb_agg(to_jsonb(m) - 'id' - 'created_at') from camp_my_applications() m),
  jsonb_build_array(jsonb_build_object('camp_id', pg_temp.k(31), 'camp_name', 'Летний сбор', 'starts_on', '2099-01-03', 'ends_on', '2099-01-10', 'child_name', 'Тест Ребенок', 'tariff_name', 'Футболист', 'state', 'new', 'decision_note', null)), '[public.camp_my_applications()] direct');
select throws_ok('select * from camp_documents_list(pg_temp.k(31))', '42501', null, 'Г9: до одобрения документов нет');
select is((select count(*)::int from camps where id = pg_temp.k(31)) + (select count(*)::int from camp_participants where camp_id = pg_temp.k(31)), 0, 'Г9: до одобрения сбор и участники не видны');
select throws_ok($$select camp_application_decide(pg_temp.app('Тест Ребенок'), true, null)$$, '42501', null, 'Г9: семья сама не одобряет');
select pg_temp.as_user(pg_temp.k(16));
select is((select count(*)::int from camp_my_applications()), 0, '[public.camp_my_applications()] cross-club');
select is((select count(*)::int from camp_applications where camp_id = pg_temp.k(31)), 0, '[public.camp_applications] rls');
select pg_temp.as_user(pg_temp.k(15));
select throws_ok($$select camp_application_decide(pg_temp.app('Тест Ребенок'), true, null)$$, '42501', 'forbidden', 'Г9: администратор другого клуба');
select pg_temp.as_pg();
update camps set booking_deadline = (now() at time zone 'Asia/Tbilisi')::date - 1 where id = pg_temp.k(31);
select pg_temp.as_user(pg_temp.k(12));
select throws_ok($$select camp_application_decide(pg_temp.app('Тест Ребенок'), true, null)$$, '22023', 'booking closed', 'Г9: срок брони прошел');
select pg_temp.as_pg();
select is((select count(*)::int from camp_participants where camp_id = pg_temp.k(31)), 0, 'Г9: при отказе участник не создан');
update camps set booking_deadline = null, starts_on = (now() at time zone 'Asia/Tbilisi')::date where id = pg_temp.k(31);
select pg_temp.as_user(pg_temp.k(12));
select throws_ok($$select camp_application_decide(pg_temp.app('Тест Ребенок'), true, null)$$, '22023', 'booking closed', 'Г9: сбор начался');
select pg_temp.as_pg();
update camps set starts_on = '2099-01-03' where id = pg_temp.k(31);
select throws_ok($$update camp_applications set status = 'approve' where child_name = 'Тест Ребенок'$$, '23514', null, '[public.camp_applications] constraint');
-- владелец закрыл прием: черновики удалены, очередь работает
select pg_temp.as_role('anon');
select lives_ok('select pg_temp.submit(6, child => ''Шестой Ребенок'')', 'Г2: черновик перед закрытием');
select pg_temp.as_user(pg_temp.k(11));
select is(camp_guest_intake_set(pg_temp.k(31), false), '{"open": false, "waiting": 0, "blockers": [], "accepting": false, "can_change": true}'::jsonb, 'Г2: владелец закрыл прием');
select pg_temp.as_role('service_role');
select is(pg_temp.confirm(6, 9480014)->>'code', 'expired', 'Г2: черновик после закрытия не подтверждается');
select is(pg_temp.opened(1, 9480013)->>'state', 'new', 'Г10: статус отправленной заявки виден и после закрытия');
select pg_temp.as_user(pg_temp.k(12));
select lives_ok($$select camp_application_decide(pg_temp.app('Тест Ребенок'), true, 'Ждем')$$, 'Г9: одобрение после закрытия приема');
select throws_ok($$select camp_application_decide(pg_temp.app('Тест Ребенок'), true, null)$$, '22023', 'already decided', 'Г9: повторное решение');
select lives_ok($$select camp_application_decide(pg_temp.app('Второй Ребенок'), false, 'Нет мест')$$, 'Г9: отказ');
select pg_temp.as_role('service_role');
select is(pg_temp.opened(1, 9480013), '{"ok": true, "state": "approved", "camp": "Летний сбор", "child": "Тест Ребенок", "note": "Ждем"}'::jsonb, 'Г10: бот показывает одобрение');
select is(pg_temp.opened(2, 9480777)->>'state', 'rejected', 'Г10: бот показывает отказ');
select pg_temp.as_user(pg_temp.k(13));
select lives_ok('select * from camp_documents_list(pg_temp.k(31))', 'Г9: после одобрения документы доступны');
select is((select state from camp_my_applications()), 'approved', 'Г10: одобрение в приложении');
select pg_temp.as_pg();
select is((select jsonb_agg(jsonb_build_array(player_id, guest_name, status, amount, owner_user_id)) from camp_participants where camp_id = pg_temp.k(31)), jsonb_build_array(jsonb_build_array(null, 'Тест Ребенок', 'registered', 1000, pg_temp.k(13))), 'Г9: один гость, без игрока');
select is((select count(*)::int from camp_payments p join camp_participants x on x.id = p.participant_id where x.camp_id = pg_temp.k(31)), 0, 'Г9: платежей нет');
-- места
update camps set capacity = 1 where id = pg_temp.k(31);
select pg_temp.as_user(pg_temp.k(12));
select throws_ok($$select camp_application_decide(pg_temp.app('Третий Ребенок'), true, null)$$, '22023', 'camp full', 'Г9: мест нет');
select pg_temp.as_user(pg_temp.k(11));
select is(camp_guest_intake_set(pg_temp.k(31), true) - 'waiting', '{"open": true, "blockers": [], "accepting": false, "can_change": true}'::jsonb, 'Г3: заполненный сбор включается, но форма закрыта');
select pg_temp.as_role('anon');
select is(camp_guest_form('summer-480'), null, 'Г3: мест нет, формы нет');
select throws_ok('select pg_temp.submit(7)', '22023', 'camp full', 'Г4: мест нет');
select pg_temp.as_pg();
update camp_participants set status = 'cancelled' where camp_id = pg_temp.k(31);
select pg_temp.as_user(pg_temp.k(13));
select is((select state from camp_my_applications()), 'cancelled', 'Г10: отмененная запись');
-- мест не стало между формой и подтверждением
select pg_temp.as_role('anon');
select lives_ok('select pg_temp.submit(7, child => ''Седьмой Ребенок'')', 'Г7: место освободилось');
select pg_temp.as_pg();
insert into camp_participants (camp_id, guest_name, tariff_id, amount, status, registered_on) values (pg_temp.k(31), 'Занял место', pg_temp.k(41), 1000, 'registered', current_date);
select pg_temp.as_role('service_role');
select is(pg_temp.opened(7, 9480014), '{"ok": false, "code": "full"}'::jsonb, 'Г7: бот сообщает, что мест нет');
select is(pg_temp.confirm(7, 9480014), '{"ok": false, "code": "full"}'::jsonb, 'Г7: без места не подтверждается');
select pg_temp.as_pg();
update camps set capacity = null, booking_deadline = (now() at time zone 'Asia/Tbilisi')::date - 1 where id = pg_temp.k(31);
select pg_temp.as_role('service_role');
select is(pg_temp.confirm(7, 9480014), '{"ok": false, "code": "closed"}'::jsonb, 'Г7: срок прошел между формой и подтверждением');
select pg_temp.as_pg();
update camps set booking_deadline = null where id = pg_temp.k(31);

-- заявка из приложения живет по прежним правилам
select pg_temp.as_user(pg_temp.k(14));
select lives_ok($$select camp_apply(pg_temp.k(31), 'Обычный Ребенок', '2013-03-03', 'Папа', '5555555', pg_temp.k(41), null)$$, 'Г12: camp_apply работает');
select pg_temp.as_pg();
update camps set booking_deadline = (now() at time zone 'Asia/Tbilisi')::date - 1 where id = pg_temp.k(31);
select pg_temp.as_user(pg_temp.k(12));
select lives_ok($$select camp_application_decide(pg_temp.app('Обычный Ребенок'), true, null)$$, 'Г12: заявка из приложения одобряется и после срока брони');
select pg_temp.as_pg();
update camps set booking_deadline = null where id = pg_temp.k(31);

-- Г11
select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.7"}', true);
select pg_temp.as_role('anon');
select lives_ok(format('select pg_temp.submit(%s)', 100 + g), 'Г11: отправка ' || g) from generate_series(1, 20) g;
select throws_ok('select pg_temp.submit(121)', '54000', 'too many requests', 'Г11: 21-я отправка за час с одного адреса');
select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.8"}', true);
select lives_ok('select pg_temp.submit(121)', 'Г11: другой адрес');
select pg_temp.as_pg();
select set_config('request.headers', '', true);
select is((select count(*)::int from rate_limits where key like '%203.0.113%'), 0, 'Г11: адрес в открытом виде не хранится');
insert into camp_guest_requests (code_hash, camp_id, child_name, child_birth, parent_name, parent_phone, tariff_id, consent_version)
  select sha256(g::text::bytea), pg_temp.k(31), 'Поток', '2014-01-01', 'Поток', '5555555', pg_temp.k(41), 'camp-guest-1' from generate_series(1, 250 - (select count(*)::int from camp_guest_requests where application_id is null and camp_id = pg_temp.k(31))) g;
select pg_temp.as_role('anon');
select throws_ok('select pg_temp.submit(200)', '54000', 'too many requests', 'Г11: 250 черновиков на сбор');
select pg_temp.as_pg();
update camp_guest_requests set consent_at = now() - interval '1 hour' where child_name = 'Поток';
select pg_temp.as_role('anon');
select lives_ok('select pg_temp.submit(200)', 'Г6: отправка сама убирает просроченные черновики');
select * from finish();
rollback;
