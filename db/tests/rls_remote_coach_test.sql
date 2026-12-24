-- pgTAP: дистанционный тренер по подписке (0430). Условия: docs/REMOTE_COACH_ACCEPTANCE.md.
begin;
create extension if not exists pgtap;
select no_plan();

create function pg_temp.id(t text) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0430-' || lpad(t, 12, '0'))::uuid $$;
insert into clubs (id, name) values (pg_temp.id('c1'), 'Клуб'), (pg_temp.id('c2'), 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (pg_temp.id('a1'), 42301, 'Админ', true, pg_temp.id('c1'), true),
  (pg_temp.id('a2'), 42302, 'Админ другого клуба', true, pg_temp.id('c2'), true),
  (pg_temp.id('b1'), 42303, 'Тренер', false, pg_temp.id('c1'), true),
  (pg_temp.id('b2'), 42304, 'Другой тренер', false, pg_temp.id('c1'), true),
  (pg_temp.id('b3'), 42305, 'Тренер другого клуба', false, pg_temp.id('c2'), true),
  (pg_temp.id('d1'), 42306, 'Внешний родитель', false, pg_temp.id('c1'), true),
  (pg_temp.id('d2'), 42307, 'Другой родитель', false, pg_temp.id('c1'), true),
  (pg_temp.id('e1'), 42308, 'Ребёнок', false, pg_temp.id('c1'), true);
insert into groups (id, club_id, name) values (pg_temp.id('91'), pg_temp.id('c1'), 'U9'), (pg_temp.id('93'), pg_temp.id('c2'), 'U9');
insert into coach_groups (user_id, group_id) values (pg_temp.id('b1'), pg_temp.id('91')), (pg_temp.id('b2'), pg_temp.id('91')), (pg_temp.id('b3'), pg_temp.id('93'));
insert into players (id, club_id, group_id, full_name) values (pg_temp.id('f1'), pg_temp.id('c1'), pg_temp.id('91'), 'Клубный Игрок');
insert into child_links (user_id, player_id) values (pg_temp.id('e1'), pg_temp.id('f1'));
insert into consent_versions (version, coach_contacts, active) values ('rc', true, true), ('rc-old', true, false);
insert into points_rule_versions (club_id, effective_from, params) values (pg_temp.id('c1'), date '2020-01-01', '{}'::jsonb);
insert into homework_tasks (id, club_id, skill, level, title, description, points, status)
  select pg_temp.id('7' || g), pg_temp.id('c1'), 'passing', g, 'Пас ' || g, 'Секрет ' || g, 3, 'published' from generate_series(1, 3) g;
insert into homework_tasks (id, club_id, skill, level, title, points, status)
  select pg_temp.id('8' || g), pg_temp.id('c1'), 'shooting', 1, 'Удар ' || g, 3, 'published' from generate_series(1, 4) g;

create function pg_temp.act(t text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(t), 'role', 'authenticated')::text, true);
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;
create temp table t (k text primary key, v uuid);
grant all on t to authenticated, service_role;
create function pg_temp.v(x text) returns uuid language sql stable as $$ select v from t where k = x $$;
create function pg_temp.send(tk text, name text) returns void language plpgsql as $$
declare j jsonb;
begin
  perform pg_temp.act('d1');
  j := homework_submit_begin(pg_temp.v('p'), pg_temp.id(tk), 1000, 'video/mp4');
  perform set_config('role', 'service_role', true);
  perform homework_submit_finish((j ->> 'id')::uuid, true, 1000);
  insert into t values (name, (j ->> 'id')::uuid);
end $$;
-- карточка ученика глазами администратора и подтверждение оплаты по ней
create function pg_temp.card() returns jsonb language sql as $$ select x from jsonb_array_elements(remote_admin() -> 'members') x where x ->> 'player_id' = pg_temp.v('p')::text $$;
create function pg_temp.pay(req text, price numeric default 90) returns jsonb language sql as $$
  select remote_confirm_payment((pg_temp.card() ->> 'member_id')::uuid, price, (pg_temp.card() ->> 'renew_from')::timestamptz, 'Перевод', tbilisi_day(now()), pg_temp.id(req)) $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- П1: права
select is((select count(*)::int from unnest(array['remote_settings', 'remote_members', 'remote_periods']) x, unnest(array['anon', 'authenticated', 'service_role']) r,
  unnest(array['select', 'insert', 'update', 'delete']) p where has_table_privilege(r, 'public.' || x, p)), 0, 'П1: таблицы закрыты для ролей API');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname like 'remote\_%' and has_function_privilege('anon', oid, 'execute')), 0, 'П1: anon не вызывает ни одной функции');
select is((select string_agg(proname, ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'remote\_%' and has_function_privilege('authenticated', oid, 'execute')),
  'remote_admin,remote_apply,remote_confirm_payment,remote_leave,remote_set_coach,remote_settings_save,remote_state,remote_students,remote_void_payment', 'П1: приложению открыты только девять функций');
select is((select string_agg(proname, ',') from pg_proc where pronamespace = 'public'::regnamespace and proname like 'remote\_%' and has_function_privilege('service_role', oid, 'execute')), 'remote_remind_ending', 'П1: серверу только напоминание');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'remote\_%' or proname like 'homework\_%') and not (prosecdef and proconfig = array['search_path=""'])), 0,
  'П1: безопасный search_path, в том числе у исправленных функций');

-- О1: настройки
select pg_temp.act('d1');
select throws_ok($$select remote_admin()$$, '42501', 'forbidden', 'П4: родитель не видит управление');
select throws_ok($$select remote_settings_save(true, 1, 1, 1)$$, '42501', 'forbidden', 'П4: родитель не меняет настройки');
select is(remote_state() -> 'offer', 'null'::jsonb, 'до включения предложения нет');
select throws_ok($$select remote_apply(pg_temp.id('1'), 'Внешний Ученик', 2016, '', 'rc')$$, '22023', 'subscription is off', 'З1: до включения заявок нет');
select pg_temp.act('b1');
select throws_ok($$select remote_settings_save(true, 1, 1, 1)$$, '42501', 'forbidden', 'П4: тренер не меняет настройки');
select throws_ok($$select remote_admin()$$, '42501', 'forbidden', 'П4: тренер не видит управление');
select pg_temp.act('a1');
select is(remote_admin() -> 'settings', '{"enabled": false, "price": null, "video_limit": null, "reply_hours": null}'::jsonb, 'О1: значений по умолчанию нет, продажа выключена');
select throws_ok($$select remote_settings_save(true, 90, null, 48)$$, '22023', 'terms required', 'О1: без лимита не включить');
select throws_ok($$select remote_settings_save(true, null, 3, 48)$$, '22023', 'terms required', 'О1: без цены не включить');
select throws_ok($$select remote_settings_save(true, 90, 3, null)$$, '22023', 'terms required', 'О1: без срока ответа не включить');
select throws_ok($$select remote_settings_save(true, 0, 3, 48)$$, '22023', 'bad terms', 'О1: нулевая цена');
select throws_ok($$select remote_settings_save(true, 9.999, 3, 48)$$, '22023', 'bad terms', 'О1: доли тетри');
select lives_ok($$select remote_settings_save(true, 90, 3, 48)$$, 'О1: с условиями включается');

-- З1–З3: заявка
select pg_temp.act('e1');
select is(remote_state() -> 'offer', 'null'::jsonb, 'З1: аккаунту ребёнка предложения нет');
select throws_ok($$select remote_apply(pg_temp.id('1'), 'Внешний Ученик', 2016, '', 'rc')$$, '42501', 'forbidden', 'З1: ребёнок заявку не подаёт');
select pg_temp.act('d1');
select is(remote_state() -> 'offer', '{"price": 90.00, "video_limit": 3, "reply_hours": 48}'::jsonb, 'предложение показывает условия');
select throws_ok($$select remote_apply(pg_temp.id('1'), ' 12 ', 2016, '', 'rc')$$, '22023', 'bad name', 'З1: имя обязательно');
select throws_ok($$select remote_apply(pg_temp.id('1'), 'Внешний Ученик', 1980, '', 'rc')$$, '22023', 'bad year', 'З1: год рождения');
select throws_ok($$select remote_apply(pg_temp.id('1'), 'Внешний Ученик', extract(year from now())::int - 8, repeat('я', 501), 'rc')$$, '22023', 'about too long', 'З1: длинный текст');
select throws_ok($$select remote_apply(pg_temp.id('1'), 'Внешний Ученик', extract(year from now())::int - 8, '', 'rc-old')$$, '22023', 'consent required', 'З1: недействующая версия согласия');
select throws_ok($$select remote_apply(pg_temp.id('1'), 'Внешний Ученик', extract(year from now())::int - 8, '', null)$$, '22023', 'consent required', 'З1: без согласия');
insert into t select 'p', remote_apply(pg_temp.id('1'), '  Внешний   Ученик ', extract(year from now())::int - 8, 'Левша', 'rc');
select is(remote_apply(pg_temp.id('1'), 'Внешний Ученик', extract(year from now())::int - 8, 'Левша', 'rc'), pg_temp.v('p'), 'З1: повтор с тем же ключом не создаёт вторую заявку');
select is(jsonb_array_length(remote_state() -> 'members'), 1, 'заявка одна');
select is(remote_state() #>> '{members,0,state}', 'waiting', 'ждёт оплаты');
select is(remote_state() #>> '{members,0,name}', 'Внешний Ученик', 'лишние пробелы убраны');
select is(homework_player(pg_temp.v('p')) -> 'tasks', '[]'::jsonb, 'З3: до оплаты заданий не видно');
select throws_ok($$select homework_consent_set(pg_temp.v('p'), true, 'v1')$$, '22023', 'consent text changed', 'текст разрешения для группы внешнему родителю не подходит');
select lives_ok($$select homework_consent_set(pg_temp.v('p'), true, 'remote-v1')$$, 'внешний родитель разрешает видео');
reset role;
select is((select text_version from homework_video_consents where player_id = pg_temp.v('p')), 'remote-v1', 'сохранена версия показанного внешнему родителю текста');
select count(*) from homework_purge_list(100);
select is((select granted from homework_video_consents where player_id = pg_temp.v('p')), true, 'часовая уборка не снимает разрешение внешнего родителя');
select throws_ok($$select homework_submit_begin(pg_temp.v('p'), pg_temp.id('71'), 10, 'video/mp4')$$, '22023', 'subscription ended', 'З3: до оплаты видео не отправить');
insert into t select 'x' || g, remote_apply(pg_temp.id('2' || g), 'Лишний ' || g, extract(year from now())::int - 8, '', 'rc') from generate_series(1, 2) g;
select throws_ok($$select remote_apply(pg_temp.id('29'), 'Четвёртый', extract(year from now())::int - 8, '', 'rc')$$, '22023', 'too many requests', 'З1: не больше трёх неоплаченных');
select lives_ok($$select remote_leave((x ->> 'member_id')::uuid) from jsonb_array_elements(remote_state() -> 'members') x where x ->> 'name' like 'Лишний%'$$, 'З2: родитель удаляет неоплаченную');
reset role;
select is((select count(*)::int from players where id in (pg_temp.v('x1'), pg_temp.v('x2'))), 0, 'З2: данные ребёнка удалены');
select is((select count(*)::int from notifications where user_id = pg_temp.id('a1') and kind = 'remote_request'), 3, 'З2: администратор получил по сообщению на заявку');
select is((select count(*)::int from notifications where kind = 'remote_request' and user_id <> pg_temp.id('a1')), 0, 'З2: другим не отправлено');

-- П2: изоляция от приложения клуба
select is((select status from players where id = pg_temp.v('p')), 'remote', 'статус ученика');
select pg_temp.act('d1');
select is((select count(*)::int from players where id = pg_temp.v('p')), 0, 'П2: родитель прямым чтением не видит');
select ok(not is_guardian_of(pg_temp.v('p')), 'П2: не родитель клуба');
select is((select count(*)::int from my_children()), 0, 'П2: в «Моих детях» его нет');
select pg_temp.act('a1');
select is((select count(*)::int from players where id = pg_temp.v('p')), 0, 'П2: администратор прямым чтением не видит');
select is((select count(*)::int from cash_find_players('Внешний')), 0, 'П2: в кассовом поиске нет');
select is((select count(*)::int from cash_find_players('Клубный')), 1, 'П2: игрок клуба в поиске остался');
select throws_ok($$insert into players (club_id, full_name, status) values (pg_temp.id('c1'), 'Обход', 'remote')$$, '42501', null, 'П2: прямая вставка закрыта');

-- П3, П4: чужие
select pg_temp.act('d2');
select throws_ok($$select homework_player(pg_temp.v('p'))$$, '42501', 'forbidden', 'П3: другой родитель');
select is(jsonb_array_length(remote_state() -> 'members'), 0, 'П3: чужой ученик не в списке');
select throws_ok($$select homework_consent_set(pg_temp.v('p'), false, 'remote-v1')$$, '42501', 'forbidden', 'П3: чужое согласие не отозвать');
select pg_temp.act('b1');
select throws_ok($$select homework_player(pg_temp.v('p'))$$, '42501', 'forbidden', 'П3: не назначенный тренер');
select pg_temp.act('a1');
insert into t select 'm', (pg_temp.card() ->> 'member_id')::uuid;
select is(pg_temp.card() ->> 'about', 'Левша', 'администратор видит, что написал родитель');
select is(jsonb_array_length(remote_admin() -> 'coaches'), 2, 'в списке тренеры только своего клуба');
select pg_temp.act('d2');
select throws_ok($$select remote_leave(pg_temp.v('m'))$$, '42501', 'forbidden', 'П3: чужую заявку не удалить');
select throws_ok($$select remote_confirm_payment(pg_temp.v('m'), 90, null, 'Перевод', tbilisi_day(now()), pg_temp.id('3'))$$, '42501', 'forbidden', 'П4: родитель оплату не подтверждает');
select pg_temp.act('d1');
select throws_ok($$select remote_confirm_payment(pg_temp.v('m'), 90, null, 'Перевод', tbilisi_day(now()), pg_temp.id('3'))$$, '42501', 'forbidden', 'П4: и свою тоже');
select pg_temp.act('a2');
select is(jsonb_array_length(remote_admin() -> 'members'), 0, 'П4: администратор другого клуба ученика не видит');
select throws_ok($$select remote_confirm_payment(pg_temp.v('m'), 90, null, 'Перевод', tbilisi_day(now()), pg_temp.id('3'))$$, '42501', 'forbidden', 'П4: и оплату не подтверждает');
select throws_ok($$select remote_set_coach(pg_temp.v('m'), pg_temp.id('b3'))$$, '42501', 'forbidden', 'П4: и тренера не назначает');
select throws_ok($$select remote_leave(pg_temp.v('m'))$$, '42501', 'forbidden', 'П4: и не удаляет');
select throws_ok($$select homework_player(pg_temp.v('p'))$$, '42501', 'forbidden', 'П3: и заданий не видит');

-- О2: оплата
select pg_temp.act('a1');
select throws_ok($$select pg_temp.pay('31', 80)$$, '22023', 'price changed', 'О2: другая цена');
select throws_ok($$select remote_confirm_payment(pg_temp.v('m'), 90, now(), 'Перевод', tbilisi_day(now()), pg_temp.id('31'))$$, '22023', 'subscription changed', 'О2: устаревший экран');
select throws_ok($$select remote_confirm_payment(pg_temp.v('m'), 90, null, 'Биткойн', tbilisi_day(now()), pg_temp.id('31'))$$, '22023', 'bad method', 'О2: способ');
select throws_ok($$select remote_confirm_payment(pg_temp.v('m'), 90, null, 'Перевод', tbilisi_day(now()) + 1, pg_temp.id('31'))$$, '22023', 'bad date', 'О2: дата из будущего');
insert into t select 'r1', (pg_temp.pay('31') ->> 'id')::uuid;
select is(remote_confirm_payment(pg_temp.v('m'), 90, null, 'Перевод', tbilisi_day(now()), pg_temp.id('31')) ->> 'duplicate', 'true', 'О2: повтор с тем же ключом не создаёт второй платёж');
select throws_ok($$select remote_confirm_payment(pg_temp.v('m'), 90, null, 'Перевод', tbilisi_day(now()), pg_temp.id('32'))$$, '22023', 'subscription changed', 'О2: второй администратор с прежним экраном получает отказ');
reset role;
select is((select array[count(*), sum(amount)] from service_payments where kind = 'remote' and player_id = pg_temp.v('p')), array[1, 90.00], 'О2: платёж один');
select is((select (ends_at at time zone 'Asia/Tbilisi') - (starts_at at time zone 'Asia/Tbilisi') = ((starts_at at time zone 'Asia/Tbilisi') + interval '1 month') - (starts_at at time zone 'Asia/Tbilisi') from remote_periods where id = pg_temp.v('r1')), true, 'период ровно один месяц');
select is((select recorded_by from service_payments where kind = 'remote' and player_id = pg_temp.v('p')), pg_temp.id('a1'), 'автор платежа записан');
select is((select count(*)::int from notifications where user_id = pg_temp.id('d1') and kind = 'remote_paid'), 1, 'родитель получил сообщение об оплате');
select is((select player_ids from notifications where user_id = pg_temp.id('d1') and kind = 'remote_paid'), null, 'сообщение не отсеется проверкой связей клуба');
select pg_temp.act('a1');
select is((select x ->> 'kind' from jsonb_array_elements(cash_report(tbilisi_day(now()), tbilisi_day(now())) -> 'rows') x where x ->> 'player' = 'Внешний Ученик'), 'Дистанционный тренер', 'платёж в кассовом отчёте под своим названием');
select is((select x ->> 'what' from jsonb_array_elements(cash_day_service(tbilisi_day(now()))) x where x ->> 'full_name' = 'Внешний Ученик'), 'Дистанционный тренер', 'и в кассе за день');

-- О3: изменение условий не трогает оплаченное
select remote_settings_save(true, 120, 10, 24);
select pg_temp.act('d1');
select is(remote_state() #> '{members,0,video_limit}', '3'::jsonb, 'О3: лимит оплаченного периода прежний');
select is(remote_state() #>> '{members,0,state}', 'active', 'подписка действует');
select is(homework_state() ->> 'enabled', 'false', 'раздел клуба для семей выключен');
select is((homework_player(pg_temp.v('p')) ->> 'enabled')::boolean, true, 'а внешнему ученику задания доступны');
select is((select x ->> 'points' from jsonb_array_elements(homework_player(pg_temp.v('p')) -> 'tasks') x where x ->> 'title' = 'Пас 1'), '0', 'баллы клуба не обещаны');
select ok((select x ->> 'description' is null from jsonb_array_elements(homework_player(pg_temp.v('p')) -> 'tasks') x where x ->> 'title' = 'Пас 2'), 'второй уровень закрыт');
-- В1б: пробный запуск на одну группу клуба (0413) подписку не закрывает; дальше весь тест идёт при таком списке
reset role;
insert into club_settings (club_id, key, scope, value, updated_at) values (pg_temp.id('c1'), 'homework.groups', '', pg_temp.id('91')::text, current_date),
  (pg_temp.id('c1'), 'homework.enabled', '', 'on', current_date) on conflict (club_id, key, scope) do update set value = excluded.value;
select is(homework_on_for(pg_temp.v('p')), false, 'В1б: у внешнего ученика нет группы, в пробный список он не входит');
select is(homework_on_for(pg_temp.id('f1')), true, 'В1б: игрок выбранной группы раздел видит');
select pg_temp.act('d1');
select is((homework_player(pg_temp.v('p')) ->> 'enabled')::boolean, true, 'В1б: задания подписки доступны и при пробном списке');
select is(homework_state() -> 'players', '[]'::jsonb, 'В1б: на главной кнопки нет: вход только через «Тренер онлайн»');

-- тренер
select pg_temp.act('a1');
select throws_ok($$select remote_set_coach(pg_temp.v('m'), pg_temp.id('b3'))$$, '22023', 'bad coach', 'тренер другого клуба не назначается');
select throws_ok($$select remote_set_coach(pg_temp.v('m'), pg_temp.id('d2'))$$, '22023', 'bad coach', 'не тренер не назначается');
-- Права проверяются ещё раз при завершении загрузки; всё, что сделала проба, откатывается
create function pg_temp.finish_after(what text) returns text language plpgsql as $$
declare j jsonb; res text;
begin
  begin
    perform pg_temp.act('d1');
    j := homework_submit_begin(pg_temp.v('p'), pg_temp.id('71'), 1000, 'video/mp4');
    if what = 'consent' then perform homework_consent_set(pg_temp.v('p'), false, 'remote-v1'); end if;
    perform set_config('role', 'none', true);
    if what = 'closed' then update remote_members set closed_at = now() where player_id = pg_temp.v('p'); end if;
    if what = 'sender' then update homework_submissions set submitted_by = pg_temp.id('a1') where id = (j ->> 'id')::uuid; end if;
    perform set_config('role', 'service_role', true);
    begin
      res := homework_submit_finish((j ->> 'id')::uuid, true, case when what = 'size' then 999 else 1000 end);
    exception when sqlstate '22023' then res := sqlerrm;
    end;
    raise exception 'undo' using errcode = 'ZZ001';
  exception when sqlstate 'ZZ001' then return res;
  end;
end $$;
reset role;
select is(pg_temp.finish_after(w), r, 'завершение загрузки внешнего ученика: ' || n) from (values
  ('nothing', 'pending', 'раздел для семей клуба выключен, подписка действует'), ('consent', 'not uploading', 'разрешение отозвано во время загрузки'),
  ('closed', 'withdrawn', 'ученик закрыт во время загрузки'), ('sender', 'withdrawn', 'отправитель не родитель ученика'), ('size', 'failed', 'размер не совпал с заявленным')) x(w, r, n);
select pg_temp.send('71', 's1');
reset role;
select is((select count(*)::int from notifications where user_id = pg_temp.id('a1') and kind = 'homework_submitted'), 1, 'В4: без тренера видео приходит администратору');
select pg_temp.act('a1');
select remote_set_coach(pg_temp.v('m'), pg_temp.id('b1'));
select pg_temp.send('81', 's2');
reset role;
select is((select count(*)::int from notifications where user_id = pg_temp.id('b1') and kind = 'homework_submitted'), 1, 'В4: назначенному тренеру');
select is((select count(*)::int from notifications where user_id = pg_temp.id('b2') and kind = 'homework_submitted'), 0, 'В4: другому тренеру нет');
select pg_temp.act('b2');
select is(homework_queue() -> 'total', '0'::jsonb, 'П3: у другого тренера очередь пуста');
select throws_ok($$select homework_video_path(pg_temp.v('s1'))$$, '42501', 'forbidden', 'П3: видео другому тренеру не отдаётся');
select throws_ok($$select homework_review(pg_temp.v('s1'), true, 3, null)$$, '42501', 'forbidden', 'П3: и решение не принимается');
select is(remote_students(), '[]'::jsonb, 'П3: и в списке учеников нет');
select pg_temp.act('b1');
select is(homework_queue() -> 'total', '2'::jsonb, 'у назначенного тренера два видео');
select is((homework_queue() #>> '{items,0,due_at}')::timestamptz, (homework_queue() #>> '{items,0,submitted_at}')::timestamptz + interval '48 hours', 'В3: срок по условиям оплаченного периода');
select is(homework_queue() #>> '{items,0,remote}', 'true', 'в очереди отмечен дистанционный');
select is(homework_state() ->> 'pending', '2', 'счётчик на главной тренера');
select ok(homework_video_path(pg_temp.v('s1')) is not null, 'назначенный тренер открывает видео');
select is(homework_review(pg_temp.v('s1'), true, 3, null) ->> 'points', '0', 'баллы не начислены');
reset role;
select is((select count(*)::int from points_ledger where player_id = pg_temp.v('p')), 0, 'журнал баллов пуст');
select is((select count(*)::int from notifications where user_id = pg_temp.id('d1') and kind = 'homework_reviewed'), 1, 'В4: родитель получил решение');
select pg_temp.act('d1');
select ok((select x ->> 'description' is not null from jsonb_array_elements(homework_player(pg_temp.v('p')) -> 'tasks') x where x ->> 'title' = 'Пас 2'), 'следующий уровень открылся');

-- В5: личное назначение
select pg_temp.act('b1');
select is(remote_students() #>> '{0,name}', 'Внешний Ученик', 'В5: ученик в списке тренера');
select is(homework_assign(pg_temp.id('73'), null, pg_temp.v('p'), null), 1, 'В5: задание назначено лично');
select is((select jsonb_array_length(x -> 'assignments') from jsonb_array_elements(homework_library()) x where x ->> 'title' = 'Пас 3'), 1, 'В5: тренер видит назначение');
reset role;
select is((select count(*)::int from notifications where user_id = pg_temp.id('d1') and kind = 'homework_assigned'), 1, 'В5: родитель получил сообщение');
select pg_temp.act('b1');
select lives_ok($$select homework_unassign((x #>> '{assignments,0,id}')::uuid) from jsonb_array_elements(homework_library()) x where x ->> 'title' = 'Пас 3'$$, 'В5: и может снять');

-- В1: лимит
select pg_temp.send('82', 's3');
select pg_temp.act('d1');
select is(remote_state() #>> '{members,0,videos_used}', '3', 'использовано три');
select throws_ok($$select homework_submit_begin(pg_temp.v('p'), pg_temp.id('83'), 10, 'video/mp4')$$, '22023', 'video limit reached', 'В1: четвёртое не принимается');
select homework_withdraw(pg_temp.v('s3'));
select is(remote_state() #>> '{members,0,videos_used}', '2', 'В1: отозванное до проверки не считается');
select pg_temp.act('b1');
select homework_review(pg_temp.v('s2'), false, null, 'Выше колено');
select pg_temp.act('d1');
select is(remote_state() #>> '{members,0,videos_used}', '2', 'В1: возвращённое на повтор считается');
select lives_ok($$select homework_submit_begin(pg_temp.v('p'), pg_temp.id('83'), 10, 'video/mp4')$$, 'место есть, загрузка началась');
select throws_ok($$select homework_submit_begin(pg_temp.v('p'), pg_temp.id('84'), 10, 'video/mp4')$$, '22023', 'video limit reached', 'В1: идущая загрузка другого задания занимает место');
reset role;
-- просроченную загрузку 0398 уже не примет, поэтому и оплаченное видео она не тратит; в конце проверки срок возвращается
create temp table hw_up as select id, purge_after from homework_submissions where player_id = pg_temp.v('p') and status = 'uploading';
update homework_submissions set purge_after = now() - interval '1 minute' where id in (select id from hw_up);
select is(remote_videos_used(pg_temp.v('p'), remote_period_at(pg_temp.v('p'), now()), pg_temp.id('84')), 2, 'В1: просроченная загрузка лимит не занимает');
create temp table hw_free as select pg_get_functiondef('homework_storage_free()'::regprocedure) as def;
create or replace function homework_storage_free() returns bigint language sql stable security definer set search_path = '' as 'select 9::bigint';
select pg_temp.act('d1');
select throws_ok($$select homework_submit_begin(pg_temp.v('p'), pg_temp.id('84'), 10, 'video/mp4')$$, '22023', 'storage full', 'В1а: предел хранилища действует и для внешнего ученика');
select is(remote_state() #>> '{members,0,videos_used}', '2', 'В1а: такой отказ оплаченное видео не тратит');
reset role;
do $$ begin execute (select def from hw_free); end $$;
update homework_submissions s set purge_after = u.purge_after from hw_up u where u.id = s.id;
select pg_temp.act('d1');
select lives_ok($$select homework_submit_begin(pg_temp.v('p'), pg_temp.id('83'), 10, 'video/mp4')$$, 'В1: оборванная загрузка того же задания начинается заново');

-- О4, О5: продление и отмена
select pg_temp.act('a1');
select throws_ok($$select remote_leave(pg_temp.v('m'))$$, '22023', 'subscription active', 'действующую подписку не закрыть');
insert into t select 'r2', (pg_temp.pay('41', 120) ->> 'id')::uuid;
select throws_ok($$select pg_temp.pay('42', 120)$$, '22023', 'already paid ahead', 'О4: дальше одного периода вперёд нельзя');
select throws_ok($$select remote_void_payment(pg_temp.v('r1'), 'ошибка')$$, '22023', 'void later period first', 'О5: сначала последний');
select throws_ok($$select remote_void_payment(pg_temp.v('r2'), ' ')$$, '22023', 'reason required', 'О5: причина обязательна');
select pg_temp.act('b1');
select throws_ok($$select remote_void_payment(pg_temp.v('r2'), 'ошибка')$$, '42501', 'forbidden', 'П4: тренер не отменяет');
select pg_temp.act('a2');
select throws_ok($$select remote_void_payment(pg_temp.v('r2'), 'ошибка')$$, '42501', 'forbidden', 'П4: администратор другого клуба не отменяет');
reset role;
select is((select a.ends_at = b.starts_at from remote_periods a, remote_periods b where a.id = pg_temp.v('r1') and b.id = pg_temp.v('r2')), true, 'продление с конца текущего');
select is((select array[video_limit, reply_hours] from remote_periods where id = pg_temp.v('r2')), array[10, 24], 'О3: продление по новым условиям');
select pg_temp.act('a1');
select lives_ok($$select remote_void_payment(pg_temp.v('r2'), 'ошибочный перевод')$$, 'О5: отмена');
select lives_ok($$select remote_void_payment(pg_temp.v('r2'), 'ошибочный перевод')$$, 'О5: повтор ничего не делает');
reset role;
select is((select array[count(*), sum(amount)] from service_payments where ref_id = pg_temp.v('r2')), array[2, 0.00], 'О5: платёж и одно сторно');

-- О1: выключение продажи не трогает оплаченное
select pg_temp.act('a1');
select remote_settings_save(false, 120, 10, 24);
select throws_ok($$select pg_temp.pay('43', 120)$$, '22023', 'subscription is off', 'О1: новые оплаты закрыты');
select pg_temp.act('d1');
select is(remote_state() -> 'offer', 'null'::jsonb, 'О1: предложения нет');
select is(remote_state() #>> '{members,0,state}', 'active', 'О1: оплаченный период идёт');

-- В6: напоминание
reset role;
select is(remote_remind_ending(), 0, 'В6: рано');
update remote_periods set starts_at = now() - interval '29 days', ends_at = now() + interval '2 days' where id = pg_temp.v('r1');
select is(remote_remind_ending(), 1, 'В6: за три дня');
select is(remote_remind_ending(), 0, 'В6: один раз');

-- В3, В2: просрочка и окончание
update homework_submissions set created_at = now() - interval '3 days', submitted_at = now() - interval '3 days', status = 'pending', purge_after = now() + interval '50 days', stars = null
 where id = (select id from homework_submissions where player_id = pg_temp.v('p') and task_id = pg_temp.id('83') and status = 'uploading');
select pg_temp.act('a1');
select is(pg_temp.card() ->> 'overdue', '1', 'В3: просроченный ответ виден администратору');
reset role;
update remote_periods set ends_at = now() - interval '1 minute' where id = pg_temp.v('r1');
select pg_temp.act('d1');
select is(remote_state() #>> '{members,0,state}', 'ended', 'период закончился');
select throws_ok($$select homework_submit_begin(pg_temp.v('p'), pg_temp.id('84'), 10, 'video/mp4')$$, '22023', 'subscription ended', 'В2: отправка закрыта');
select is(jsonb_array_length(homework_player(pg_temp.v('p')) -> 'history'), 3, 'В2: история видна');
select ok((select x ->> 'description' is null from jsonb_array_elements(homework_player(pg_temp.v('p')) -> 'tasks') x where x ->> 'title' = 'Пас 2'), 'В2: новый урок закрыт');
select ok((select x ->> 'description' is not null from jsonb_array_elements(homework_player(pg_temp.v('p')) -> 'tasks') x where x ->> 'title' = 'Пас 1'), 'В2: сданный урок виден');
select pg_temp.act('b1');
select is(homework_queue() -> 'total', '1'::jsonb, 'В2: отправленное тренер допроверяет');
select is(remote_students(), '[]'::jsonb, 'лично назначить после окончания нельзя');

-- закрытие и удаление данных
select pg_temp.act('d1');
select lives_ok($$select remote_leave(pg_temp.v('m'))$$, 'после окончания родитель закрывает подписку');
select is(jsonb_array_length(remote_state() -> 'members'), 0, 'ученика в списке нет');
select throws_ok($$select homework_player(pg_temp.v('p'))$$, '42501', 'forbidden', 'доступ закрыт');
reset role;
select is((select count(*)::int from homework_submissions where player_id = pg_temp.v('p') and file_deleted_at is null and purge_after > now() and status <> 'failed'), 0, 'видео поставлены на удаление');
select is((select count(*)::int from service_payments where player_id = pg_temp.v('p')), 3, 'платежи остались');
insert into data_requests (id, user_id, kind, status) values (pg_temp.id('d9'), pg_temp.id('d1'), 'delete', 'open');
select pg_temp.act('a1');
select lives_ok($$select erase_parent(pg_temp.id('d9'))$$, 'В7: удаление данных родителя');
reset role;
select is((select full_name from players where id = pg_temp.v('p')), 'Удаленный ученик', 'В7: имя стёрто');
select is((select about || coalesce(birth_year::text, '') from remote_members where id = pg_temp.v('m')), '', 'В7: сведения стёрты');

-- О6, О7: второй клуб в Нью-Йорке. Месяц кончается завтра в 23:30 по часам клуба: в Тбилиси это уже послезавтра
insert into club_profile (club_id, title, bot_username, currency, time_zone) values (pg_temp.id('c2'), 'Клуб Б', 'bot_b_430', 'KZT', 'America/New_York')
  on conflict (club_id) do update set currency = 'KZT', time_zone = 'America/New_York';
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values (pg_temp.id('d3'), 42309, 'Родитель клуба Б', false, pg_temp.id('c2'), true);
insert into players (id, club_id, full_name, status) values (pg_temp.id('f3'), pg_temp.id('c2'), 'Ученик клуба Б', 'remote');
insert into remote_members (id, club_id, player_id, parent_id, consent_version, request_id) values (pg_temp.id('a30'), pg_temp.id('c2'), pg_temp.id('f3'), pg_temp.id('d3'), 'rc', pg_temp.id('a31'));
create function pg_temp.ny_end() returns timestamptz language sql stable as $$ select ((now() at time zone 'America/New_York')::date + 1 + time '23:30') at time zone 'America/New_York' $$;
grant execute on function pg_temp.ny_end() to authenticated;
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op, request_id) values (pg_temp.id('a32'), 'remote', pg_temp.id('a33'), pg_temp.id('f3'), 1, current_date - 28, 'Перевод', 'payment', pg_temp.id('a32'));
insert into remote_periods (id, member_id, starts_at, ends_at, price, video_limit, reply_hours, payment_id, request_id)
  values (pg_temp.id('a33'), pg_temp.id('a30'), now() - interval '28 days', pg_temp.ny_end(), 1, 3, 48, pg_temp.id('a32'), pg_temp.id('a32'));
select is(remote_remind_ending(), 1, 'О7: напоминание клубу в другом поясе');
select ok((select text like '%заканчивается ' || to_char(pg_temp.ny_end() at time zone 'America/New_York', 'DD.MM') || E'\n%' from notifications where user_id = pg_temp.id('d3') and kind = 'remote_ending'),
  'О7: в напоминании день по часам клуба, а не Тбилиси');
select pg_temp.act('a2');
select throws_ok($$select remote_settings_save(true, 10000001, 3, 48)$$, '22023', 'bad terms', 'О6: граница цены');
select lives_ok($$select remote_settings_save(true, 45000, 3, 48)$$, 'О6: цена в тенге больше 10 000');
select is((remote_confirm_payment(pg_temp.id('a30'), 45000, pg_temp.ny_end(), 'Перевод', tbilisi_day(now()), pg_temp.id('a34')) ->> 'ends_at')::timestamptz,
  ((pg_temp.ny_end() at time zone 'America/New_York') + interval '1 month') at time zone 'America/New_York', 'О7: месяц прибавляется по часам клуба');
reset role;
select ok((select text like '%действует до ' || to_char((pg_temp.ny_end() at time zone 'America/New_York') + interval '1 month', 'DD.MM.YYYY') || E'\n%' from notifications where user_id = pg_temp.id('d3') and kind = 'remote_paid'),
  'О7: в сообщении об оплате день по часам клуба');

select * from finish();
rollback;
