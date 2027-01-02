-- pgTAP: сообщения о приглашениях на соревнования (0490, #987). Условия: docs/acceptance/competition-notices-0490.md (У1-У13).
begin;
create extension if not exists pgtap;
select no_plan();

create function pg_temp.k(n int) returns uuid language sql immutable as $$ select ('04900000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.as_user(n int) returns void language plpgsql as $$
begin perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(n), 'role', 'authenticated')::text, true); end $$;
create function pg_temp.d(n int) returns date language sql stable as $$ select (now() at time zone 'America/New_York')::date + n $$;
create function pg_temp.det(over jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('tournament_id', null, 'kind', 'cup', 'name', 'Кубок', 'starts_on', pg_temp.d(20), 'ends_on', pg_temp.d(21), 'starts_time', '10:00', 'place', 'Парк', 'terms', 'Форма синяя', 'fee', 50, 'answer_until', null) || over $$;
create temp table got (n int generated always as identity, u int, kind text, body text, kids int);
-- Конец операции: срабатывают отложенные триггеры, сообщения уходят в got. Время приглашений сдвигается: внутри теста now() общее, в жизни у каждой операции свое.
create function pg_temp.flush() returns void language plpgsql as $$
begin
  execute 'reset role'; set constraints all immediate; set constraints all deferred;
  truncate got restart identity;
  insert into got (u, kind, body, kids) select right(x.user_id::text, 12)::int, x.kind, x.text, cardinality(x.player_ids) from public.notifications x where x.kind like 'competition%' order by x.user_id, x.kind;
  delete from public.notifications where kind like 'competition%';
  update public.competition_invites set invited_at = invited_at - interval '1 hour', revoked_at = revoked_at - interval '1 hour' where club_id = pg_temp.k(1);
end $$;
create function pg_temp.seen() returns text language sql as $$ select coalesce(string_agg(u || ':' || kind || ':' || kids, ' ' order by n), '') from got $$;
create function pg_temp.rv(n int) returns int language sql as $$ select (public.competition_get(pg_temp.k(n)) ->> 'revision')::int $$;
create function pg_temp.tk(n int) returns text language sql as $$ select public.competition_get(pg_temp.k(n)) ->> 'terms_token' $$;

insert into clubs (id, name) values (pg_temp.k(1), 'Клуб 0490');
insert into club_profile (club_id, time_zone, title) values (pg_temp.k(1), 'America/New_York', 'Клуб 0490') on conflict (club_id) do update set time_zone = excluded.time_zone;
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (pg_temp.k(11), 9490011, 'Админ', true, pg_temp.k(1), true), (pg_temp.k(13), 9490013, 'Мама Ани и Бори', false, pg_temp.k(1), true), (pg_temp.k(14), 9490014, 'Папа Ани', false, pg_temp.k(1), true),
  (pg_temp.k(15), 9490015, 'Выключил сообщения', false, pg_temp.k(1), false), (pg_temp.k(16), 9490016, 'Отозвал согласие', false, pg_temp.k(1), true), (pg_temp.k(17), 9490017, 'Мама Гоши', false, pg_temp.k(1), true);
insert into players (id, club_id, full_name, status) values (pg_temp.k(31), pg_temp.k(1), 'Аня', 'active'), (pg_temp.k(32), pg_temp.k(1), 'Боря', 'active'), (pg_temp.k(33), pg_temp.k(1), 'Вова', 'active'), (pg_temp.k(34), pg_temp.k(1), 'Гоша', 'active');
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (pg_temp.k(31), pg_temp.k(13), 'parent', 'v1', now(), null), (pg_temp.k(32), pg_temp.k(13), 'parent', 'v1', now(), null), (pg_temp.k(31), pg_temp.k(14), 'parent', 'v1', now(), null),
  (pg_temp.k(33), pg_temp.k(15), 'parent', 'v1', now(), null), (pg_temp.k(31), pg_temp.k(16), 'parent', 'v1', now(), now()), (pg_temp.k(34), pg_temp.k(17), 'parent', 'v1', now(), null);
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values (pg_temp.k(41), pg_temp.k(1), 'U9', 'festival', 'Фестиваль', 70, pg_temp.d(30)), (pg_temp.k(42), pg_temp.k(1), 'U9', 'cup', 'Прошедший', 0, pg_temp.d(5));

-- ===== У1: права =====
select is((select count(*)::int from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) ro where p.pronamespace = 'public'::regnamespace and p.proname ~ '^competition_not' and has_function_privilege(ro, p.oid, 'execute')), 0, 'У1: функции закрыты');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^competition_not' and p.prosecdef and p.proconfig = array['search_path=""']), 10, 'У1: search_path пустой');

-- ===== У2: выключено по умолчанию =====
select pg_temp.as_user(11);
select competition_save(pg_temp.k(50), null, pg_temp.det());
select competition_invites_set(pg_temp.k(50), 1, array[pg_temp.k(31)]);
select competition_publish(pg_temp.k(50), 2, pg_temp.tk(50));
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У2: без переключателя ничего не отправляется');
select pg_temp.as_user(11);
select lives_ok($$ select public.club_setting_write(pg_temp.k(1), 'competitions.notify', '', 'on') $$, 'У2: администратор включает в приложении');
select pg_temp.as_user(13);
select throws_ok($$ select public.club_setting_write(pg_temp.k(1), 'competitions.notify', '', 'off') $$, '42501', null, 'У2: родитель не переключает');
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У2: включение не рассылает прежние приглашения');

-- Таблицы, к которым добавлены триггеры: доступ и ограничения прежние
select pg_temp.as_user(11);
select throws_ok('select count(*) from public.competition_log', '42501', null, '[public.competition_log] rls');
select pg_temp.as_user(13);
update public.tournaments set status = 'cancelled' where id = pg_temp.k(41);
select pg_temp.flush();
select is((select status from tournaments where id = pg_temp.k(41)), 'active', '[public.tournaments] rls');
select throws_ok($$ insert into public.competition_log (competition_id, action) values (pg_temp.k(50), 'other') $$, '23514', null, '[public.competition_log] constraint');
select throws_ok($$ update public.tournaments set status = 'other' where id = pg_temp.k(41) $$, '23514', null, '[public.tournaments] constraint');

-- ===== У3: приглашение =====
select pg_temp.as_user(11);
select competition_save(pg_temp.k(51), null, pg_temp.det());
select competition_invites_set(pg_temp.k(51), 1, array[pg_temp.k(31), pg_temp.k(32), pg_temp.k(33)]);
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У3: черновик не рассылается');
select pg_temp.as_user(11);
select competition_publish(pg_temp.k(51), pg_temp.rv(51), pg_temp.tk(51));
select pg_temp.flush();
select is(pg_temp.seen(), '13:competition_invite:2 14:competition_invite:1', 'У3: одна семья одно сообщение обо всех детях; без отозвавших согласие и выключивших сообщения');
select is((select body from got where u = 13), 'Приглашение на соревнование: Кубок' || E'\nКого приглашают: Аня, Боря\nКогда: ' || to_char(pg_temp.d(20), 'DD.MM.YYYY') || ' - ' || to_char(pg_temp.d(21), 'DD.MM.YYYY') || ', начало в 10:00'
  || E'\nГде: Парк\nСтоимость: 50 ₾\nУсловия: Форма синяя\n\nОтветьте до ' || to_char(pg_temp.d(20), 'DD.MM.YYYY') || ' 10:00 в приложении: «Матчи», затем «Приглашения на соревнования».', 'У3: текст по часам клуба');
select ok((select body not like '%Боря%' and body not like '%Вова%' from got where u = 14), 'У3: чужих детей в сообщении нет');
select pg_temp.as_user(11);
select is(competition_publish(pg_temp.k(51), pg_temp.rv(51), pg_temp.tk(51)) ->> 'changed', 'false', 'повтор публикации');
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У3: повтор публикации не рассылает второй раз');

-- ===== У4: добавили и отозвали ребенка =====
select pg_temp.as_user(11);
select competition_invites_set(pg_temp.k(51), pg_temp.rv(51), array[pg_temp.k(31), pg_temp.k(33), pg_temp.k(34)]);
select pg_temp.flush();
select is(pg_temp.seen(), '13:competition_removed:1 17:competition_invite:1', 'У4: новая семья получает приглашение, семья убранного ребенка отзыв, остальные ничего');
select ok((select body like 'Приглашение на соревнование отозвано: Кубок%Боря%' and body not like '%Аня%' from got where u = 13), 'У4: в отзыве только убранный ребенок');

-- ===== У5: изменение условий =====
select pg_temp.as_user(11);
select competition_save(pg_temp.k(51), pg_temp.rv(51), pg_temp.det('{"name":"Кубок города"}'));
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У5: смена названия не рассылается');
select pg_temp.as_user(11);
select competition_save(pg_temp.k(51), pg_temp.rv(51), pg_temp.det('{"name":"Кубок города","place":"Стадион","fee":0,"starts_time":null,"terms":null}'));
select pg_temp.flush();
select is(pg_temp.seen(), '13:competition_update:1 14:competition_update:1 17:competition_update:1', 'У5: существенное изменение получают все приглашенные');
select ok((select body like 'Изменились условия соревнования: Кубок города%Изменилось: время, место, стоимость, условия участия%Где: Стадион%Стоимость: бесплатно%Ответьте до%' and body not like '%Прежний ответ%' from got where u = 17), 'У5: что изменилось и что нужен ответ; прежнего ответа не было, о нем не пишем');

-- ===== У6: отмена =====
select pg_temp.as_user(11);
select competition_cancel(pg_temp.k(51), pg_temp.rv(51), 'Дождь');
select pg_temp.flush();
select is(pg_temp.seen(), '13:competition_cancel:1 14:competition_cancel:1 17:competition_cancel:1', 'У6: отмена всем приглашенным');
select ok((select body like 'Соревнование отменено: Кубок города%Причина: Дождь' from got where u = 14), 'У6: причина');

-- ===== У7: связанный турнир =====
select pg_temp.as_user(11);
select competition_save(pg_temp.k(52), null, pg_temp.det(jsonb_build_object('tournament_id', pg_temp.k(41), 'kind', null, 'name', null, 'starts_on', null, 'ends_on', null, 'fee', null)));
select competition_invites_set(pg_temp.k(52), 1, array[pg_temp.k(31)]);
select pg_temp.flush();
update tournaments set fee = 75 where id = pg_temp.k(41);
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У7: черновик при смене турнира не рассылается');
select pg_temp.as_user(11);
select competition_publish(pg_temp.k(52), pg_temp.rv(52), pg_temp.tk(52));
select pg_temp.flush();
select is(pg_temp.seen(), '13:competition_invite:1 14:competition_invite:1', 'У7: приглашение на турнир');
update tournaments set fee = 80, starts_on = pg_temp.d(31) where id = pg_temp.k(41);
select pg_temp.flush();
select ok(pg_temp.seen() = '13:competition_update:1 14:competition_update:1' and (select body like '%Изменилось: дата, стоимость%80 ₾%' from got where u = 13), 'У7: дату и взнос сменили в турнире');
select pg_temp.as_user(11);
select event_cancel(pg_temp.k(41), 'Нет поля');
select pg_temp.flush();
select ok(pg_temp.seen() = '13:competition_cancel:1 14:competition_cancel:1' and (select body like '%Причина: Нет поля' from got where u = 13), 'У7: отмена турнира');
select pg_temp.as_user(11);
select event_restore(pg_temp.k(41));
select pg_temp.flush();
select ok(pg_temp.seen() = '13:competition_update:1 14:competition_update:1' and (select body like 'Соревнование снова состоится: Фестиваль%' from got where u = 13), 'У7: турнир вернули');
update tournaments set name = 'Фестиваль весны' where id = pg_temp.k(41);
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У7: прочие правки турнира молчат');

-- ===== У10-У13: сообщение проверяется до самой отправки =====
-- Конец операции без очистки очереди
create function pg_temp.end_op() returns void language plpgsql as $$ begin execute 'reset role'; set constraints all immediate; set constraints all deferred; update public.competition_invites set invited_at = invited_at - interval '1 hour', revoked_at = revoked_at - interval '1 hour'; end $$;
-- Кому, что и о ком: неотправленное; снятое с причиной
create function pg_temp.kids(p uuid[]) returns text language sql as $$ select string_agg(p2.full_name, '+' order by p2.full_name) from public.players p2 where p2.id = any (p) $$;
create function pg_temp.queue() returns text language sql as $$ select coalesce(string_agg(right(x.user_id::text, 2) || ':' || (x.competition_notice ->> 'what') || ':' || pg_temp.kids(x.player_ids), ' ' order by x.user_id, x.competition_notice ->> 'what', pg_temp.kids(x.player_ids)), '')
  from public.notifications x where x.competition_id is not null and x.state = 'pending' $$;
-- Выдача отправителю (claim_notifications) и то, что он реально отправил бы: продление, как в tg-notify. Время выдачи сдвигаем: в жизни это разные операции.
create temp table taken (id uuid, telegram_id bigint, body text, buttons jsonb, token uuid);
create function pg_temp.claim() returns void language plpgsql as $$ begin truncate taken; insert into taken select * from public.claim_notifications(50); update public.notifications n set claimed_at = claimed_at - interval '10 seconds' from taken t where n.id = t.id and n.state = 'pending'; end $$;
create function pg_temp.sent() returns text language plpgsql as $$
declare t record; r text := '';
begin
  for t in select x.*, n.user_id, n.competition_notice ->> 'what' as what, n.player_ids from taken x join public.notifications n on n.id = x.id where n.competition_id is not null order by n.user_id, what, pg_temp.kids(n.player_ids) loop
    if public.renew_notifications_v2(t.id, t.token, t.telegram_id) then
      r := r || ' ' || right(t.user_id::text, 2) || ':' || t.what || ':' || pg_temp.kids(t.player_ids); perform public.finish_notification(t.id, true, null, false, t.token);
    end if;
  end loop;
  return btrim(r);
end $$;
-- Новое опубликованное соревнование, приглашены дети из списка
create function pg_temp.start(n int, kids int[]) returns void language plpgsql as $$
begin
  execute 'reset role'; delete from public.notifications where competition_id is not null;
  perform pg_temp.as_user(11);
  perform public.competition_save(pg_temp.k(n), null, pg_temp.det());
  perform public.competition_invites_set(pg_temp.k(n), 1, array(select pg_temp.k(x) from unnest(kids) x));
  perform public.competition_publish(pg_temp.k(n), 2, pg_temp.tk(n));
  perform pg_temp.end_op();
end $$;
create function pg_temp.invite(n int, kids int[]) returns void language plpgsql as $$ begin perform pg_temp.as_user(11); perform public.competition_invites_set(pg_temp.k(n), pg_temp.rv(n), array(select pg_temp.k(x) from unnest(kids) x)); perform pg_temp.end_op(); end $$;
create function pg_temp.change(n int, over jsonb) returns void language plpgsql as $$ begin perform pg_temp.as_user(11); perform public.competition_save(pg_temp.k(n), pg_temp.rv(n), pg_temp.det(over), true); perform pg_temp.end_op(); end $$;
create function pg_temp.cancel(n int) returns void language plpgsql as $$ begin perform pg_temp.as_user(11); perform public.competition_cancel(pg_temp.k(n), pg_temp.rv(n), 'Дождь'); perform pg_temp.end_op(); end $$;

-- У10: отзыв до отправки
select pg_temp.start(54, array[31, 32, 34]);
select is(pg_temp.queue(), '13:invite:Аня+Боря 14:invite:Аня 17:invite:Гоша', 'У10: исходная очередь');
select pg_temp.invite(54, array[31, 34]);
select is(pg_temp.queue(), '13:invite:Аня 13:removed:Боря 14:invite:Аня 17:invite:Гоша', 'У10: отозвали одного из детей, приглашение семьи собрано заново без него');
select ok((select text not like '%Боря%' from notifications where user_id = pg_temp.k(13) and state = 'pending' and kind = 'competition_invite'), 'У10: отозванного в тексте нет');
select pg_temp.invite(54, array[34]);
select is(pg_temp.queue(), '13:removed:Аня 13:removed:Боря 14:removed:Аня 17:invite:Гоша', 'У10: отозвали по очереди всех, приглашения не осталось');
select pg_temp.invite(54, array[32, 34]);
select is(pg_temp.queue(), '13:invite:Боря 13:removed:Аня 14:removed:Аня 17:invite:Гоша', 'У10: пригласили снова, прежний отзыв снят');
select pg_temp.cancel(54);
select is(pg_temp.queue(), '13:cancel:Боря 13:removed:Аня 14:removed:Аня 17:cancel:Гоша', 'У10: отмена снимает приглашения');
select pg_temp.claim();
select is(pg_temp.sent(), '13:cancel:Боря 13:removed:Аня 14:removed:Аня 17:cancel:Гоша', 'У10: верное уходит');

-- У11: условия изменились до отправки
select pg_temp.start(55, array[31, 34]);
select pg_temp.change(55, '{"place":"Стадион"}');
select is(pg_temp.queue(), '13:invite:Аня 14:invite:Аня 17:invite:Гоша', 'У11: приглашение еще не ушло, второго сообщения нет');
select is((select count(*)::int from notifications where state = 'pending' and competition_id = pg_temp.k(55) and text like '%Где: Стадион%'), 3, 'У11: в приглашении новые условия');
select pg_temp.claim();
select is(pg_temp.sent(), '13:invite:Аня 14:invite:Аня 17:invite:Гоша', 'У11: ушло приглашение с новыми условиями');
select pg_temp.invite(55, array[31, 32, 34]);
select pg_temp.change(55, '{"place":"Парк"}');
select is(pg_temp.queue(), '13:invite:Боря 13:update:Аня 14:update:Аня 17:update:Гоша', 'У11: о ребенке с неотправленным приглашением второе сообщение не ставится');
select pg_temp.change(55, '{"fee":60}');
select is(pg_temp.queue(), '13:invite:Боря 13:update:Аня 14:update:Аня 17:update:Гоша', 'У11: два изменения подряд, одно сообщение');
select ok((select text like '%Изменилось: место, стоимость%Где: Парк%60 ₾%' from notifications where user_id = pg_temp.k(17) and state = 'pending'), 'У11: в нем все изменения и действующие условия');
select pg_temp.change(55, '{"fee":60,"name":"Кубок весны"}');
select pg_temp.claim();
select is(pg_temp.sent(), '', 'У11: название сменилось, старый текст не уходит');
select is((select count(*)::int from notifications where state = 'pending' and competition_id = pg_temp.k(55) and text like '%Кубок весны%'), 4, 'У11: вместо него собран верный');
select pg_temp.claim();
select is(pg_temp.sent(), '13:invite:Боря 13:update:Аня 14:update:Аня 17:update:Гоша', 'У11: он и уходит');

-- У12: сообщение уже выдано отправителю, но еще не ушло
select pg_temp.start(56, array[31, 32, 34]);
select pg_temp.claim();
select is((select count(*)::int from taken), 3, 'У12: выдано');
select pg_temp.invite(56, array[32, 34]);
select is(pg_temp.sent(), '17:invite:Гоша', 'У12: выданное с отозванным ребенком не уходит, остальные уходят');
select pg_temp.claim();
select is(pg_temp.sent(), '13:invite:Боря 13:removed:Аня 14:removed:Аня', 'У12: следующей выдачей уходит верное');
select pg_temp.start(57, array[34]);
select pg_temp.claim();
select pg_temp.cancel(57);
select is(pg_temp.sent(), '', 'У12: отмена после выдачи, приглашение не уходит');
select pg_temp.start(58, array[34]);
select pg_temp.claim();
select pg_temp.as_user(11);
select club_setting_write(pg_temp.k(1), 'competitions.notify', '', 'off');
select pg_temp.end_op();
select is(pg_temp.sent() || pg_temp.queue(), '', 'У12: выключили после выдачи, ничего не уходит и не остается');
select pg_temp.as_user(11);
select club_setting_write(pg_temp.k(1), 'competitions.notify', '', 'on');
select pg_temp.end_op();
select is(pg_temp.queue(), '', 'У12: включение не возвращает снятое');

-- У13: получатель проверяется перед отправкой
insert into clubs (id, name) values (pg_temp.k(2), 'Другой клуб 0490');
select pg_temp.start(59, array[31, 32, 34]);
select pg_temp.claim();
update users set notifications_enabled = false where id = pg_temp.k(17);
update users set club_id = pg_temp.k(2) where id = pg_temp.k(14);
update player_guardians set consent_revoked_at = now() where player_id = pg_temp.k(32) and user_id = pg_temp.k(13);
select is(pg_temp.sent(), '', 'У13: отписка, другой клуб и отзыв согласия после выдачи: не уходит никому');
update notifications set claimed_at = null, claim_token = null where competition_id = pg_temp.k(59) and state = 'pending';
select pg_temp.claim();
select is(pg_temp.sent(), '', 'У13: и повторной выдачей тоже');
select is(pg_temp.queue(), '13:invite:Аня', 'У13: о ребенке, к которому доступ остался, собрано новое приглашение');
select pg_temp.claim();
select is(pg_temp.sent(), '13:invite:Аня', 'У13: оно уходит');
select pg_temp.start(60, array[31, 34]);
select is(pg_temp.queue(), '13:invite:Аня', 'У13: отписавшимся и выбравшим другой клуб сообщение не ставится');
update users set notifications_enabled = true where id = pg_temp.k(17);
update users set club_id = pg_temp.k(1) where id = pg_temp.k(14);
update player_guardians set consent_revoked_at = null where player_id = pg_temp.k(32) and user_id = pg_temp.k(13);
-- Прочие виды сообщений проверка не трогает, ее сбой очередь не останавливает
select pg_temp.start(61, array[34]);
insert into notifications (user_id, kind, text) values (pg_temp.k(17), 'other', 'Другое');
update notifications set competition_notice = '{"what":"update","changed":5}' where competition_id = pg_temp.k(61);
select pg_temp.claim();
select is((select string_agg(x.body, ',') from taken x join notifications n on n.id = x.id where n.state = 'pending'), 'Другое', 'У13: другое сообщение выдано');
select is((select state || ':' || last_error from notifications where competition_id = pg_temp.k(61)), 'skipped:competition_check_error', 'У13: непроверенное не уходит');
select is(public.renew_notifications_v2(x.id, x.token, x.telegram_id), true, 'У13: другое сообщение продлевается как раньше') from taken x join notifications n on n.id = x.id where n.kind = 'other';
delete from notifications where kind = 'other';
select throws_ok($$ insert into public.club_settings (club_id, key, value) values (pg_temp.k(1), 'matches.rsvpHours', '999') $$, '23514', null, '[public.club_settings] constraint');
select throws_ok($$ insert into public.users (telegram_id, display_name) values (9490013, 'Двойник') $$, '23505', null, '[public.users] constraint');
select throws_ok($$ insert into public.notifications (user_id, kind, text, state) values (pg_temp.k(13), 'x', 'x', 'other') $$, '23514', null, '[public.notifications] constraint');
insert into notifications (user_id, kind, text) values (pg_temp.k(13), 'x', 'x');
select pg_temp.as_user(13);
select is((select count(*)::int from club_settings), 0, '[public.club_settings] rls');
select throws_ok('select count(*) from public.notifications', '42501', null, '[public.notifications] rls');
select is((select count(*)::int from public.users where id <> pg_temp.k(13)), 0, '[public.users] rls');
select pg_temp.flush();

-- У14: tg-notify узнает бота получателя после выдачи и до продления. Семья переключала клуб (Kickstart -> другой -> обратно): к моменту отправки клуб снова верный, а бот выбран чужой
update club_profile set bot_username = 'bot_one' where club_id = pg_temp.k(1);
insert into club_profile (club_id, title, bot_username) values (pg_temp.k(2), 'Другой клуб 0490', 'bot_two') on conflict (club_id) do update set bot_username = excluded.bot_username;
create function pg_temp.bot() returns text language sql as $$ select b.bot_username from public.notify_bots(array(select u.telegram_id from public.users u where u.id = pg_temp.k(14))) b $$;
select pg_temp.start(62, array[31]);
select pg_temp.claim();
update users set club_id = pg_temp.k(2) where id = pg_temp.k(14);
select is(pg_temp.bot(), 'bot_two', 'У14: отправитель запомнил бота другого клуба');
update users set club_id = pg_temp.k(1) where id = pg_temp.k(14);
select is(pg_temp.sent(), '13:invite:Аня', 'У14: через чужого бота сообщение не уходит, второму родителю уходит');
update notifications set claimed_at = null where competition_id = pg_temp.k(62) and state = 'pending';
select pg_temp.claim();
select is(pg_temp.bot() || ' ' || pg_temp.sent(), 'bot_one 14:invite:Аня', 'У14: следующей выдачей уходит через бота клуба соревнования');
-- Переключение после продления: сообщение уже уходит через верного бота, итог отправки записывается, второй раз его не выдают
select pg_temp.start(63, array[31]);
select pg_temp.claim();
select is(renew_notifications_v2(x.id, x.token, x.telegram_id), true, 'У14: продлено') from taken x join notifications n on n.id = x.id where n.user_id = pg_temp.k(14);
update users set club_id = pg_temp.k(2) where id = pg_temp.k(14);
update users set club_id = pg_temp.k(1) where id = pg_temp.k(14);
select is(finish_notification(x.id, true, null, false, x.token), true, 'У14: итог отправки записан') from taken x join notifications n on n.id = x.id where n.user_id = pg_temp.k(14);
update notifications set claimed_at = null where competition_id = pg_temp.k(63) and state = 'pending';
select pg_temp.claim();
select is((select count(*)::int from taken x join notifications n on n.id = x.id where n.user_id = pg_temp.k(14)), 0, 'У14: повтора нет');

-- Пометку нельзя потерять: не записалась она, не меняется и клуб
select pg_temp.start(66, array[31]);
select pg_temp.claim();
create function pg_temp.no_mark() returns trigger language plpgsql as $$ begin raise exception 'no mark'; end $$;
create trigger no_mark before update on notifications for each row when (new.competition_notice ? 'moved') execute function pg_temp.no_mark();
select throws_ok(format('update public.users set club_id = %L where id = %L', pg_temp.k(2), pg_temp.k(14)), 'P0001', 'no mark', 'У14: пометка не записалась, клуб не сменился');
select is((select club_id from users where id = pg_temp.k(14)), pg_temp.k(1), 'У14: клуб прежний, сообщение уйдет через его бота');
drop trigger no_mark on notifications;

-- У16: об ответе пишем то, что верно сейчас
create function pg_temp.answer(n int, u int, kid int) returns void language plpgsql as $$
declare i record;
begin
  perform pg_temp.as_user(u);
  select * into i from public.my_competition_invitations() x where x.competition_id = pg_temp.k(n) and x.player_id = pg_temp.k(kid);
  perform public.competition_answer(pg_temp.k(n), pg_temp.k(kid), 'yes', i.terms_token, i.rev);
  perform pg_temp.end_op();
end $$;
create function pg_temp.tail(u int) returns text language sql as $$ select string_agg(split_part(x.text, E'\n\n', 2), ' | ') from public.notifications x where x.user_id = pg_temp.k(u) and x.competition_id is not null and x.state = 'pending' $$;
select pg_temp.start(67, array[31, 32]);
select pg_temp.claim();
select pg_temp.answer(67, 14, 31);
select is(pg_temp.sent(), '', 'У16: ответ дали после выдачи, прежний призыв ответить не уходит никому из семьи');
update notifications set claimed_at = null where competition_id = pg_temp.k(67) and state = 'pending';
select pg_temp.claim();
select is(pg_temp.queue(), '13:invite:Аня+Боря 14:invite:Аня', 'У16: вместо него собрано верное');
select matches(pg_temp.tail(14), '^Ответ уже получен\. Изменить его можно до ', 'У16: ответ есть, второй раз не просим');
select matches(pg_temp.tail(13), '^Нужен ответ: Боря\. Ответьте до ', 'У16: из двух детей просим ответить о том, о ком ответа нет');
delete from notifications where competition_id = pg_temp.k(67);
select pg_temp.change(67, '{"place":"Стадион"}');
select matches(pg_temp.tail(14), '^Прежний ответ больше не действует\. Ответьте до ', 'У16: условия изменились, прежний ответ не действует');
select pg_temp.answer(67, 14, 31);
select pg_temp.answer(67, 13, 32);
select pg_temp.claim();
select matches(pg_temp.tail(13) || pg_temp.tail(14), '^Ответ уже получен.*Ответ уже получен', 'У16: успели ответить на новые условия до отправки, ответ не просим');
select ok(pg_temp.tail(13) || pg_temp.tail(14) !~ 'не действует|Ответьте', 'У16: и не пишем, что он не действует');

-- У15: право дает связь с ребенком и согласие, как в самом приложении. Выбранный вид приложения (chosen_role) права не дает и не отнимает
select pg_temp.start(64, array[31]);
update users set chosen_role = 'guest' where id = pg_temp.k(14);
select pg_temp.as_user(14);
select is((select count(*)::int from my_competition_invitations() where competition_id = pg_temp.k(64)), 1, 'У15: сменил вид приложения, приглашение своего ребенка видит');
select pg_temp.end_op();
select pg_temp.claim();
select is(pg_temp.sent(), '13:invite:Аня 14:invite:Аня', 'У15: и сообщение получает');
select pg_temp.start(65, array[31]);
select pg_temp.claim();
delete from player_guardians where user_id = pg_temp.k(14);
select pg_temp.as_user(14);
select is((select count(*)::int from my_competition_invitations() where competition_id = pg_temp.k(65)), 0, 'У15: связи с ребенком нет, приглашение не видно');
select pg_temp.end_op();
select is(pg_temp.sent(), '13:invite:Аня', 'У15: и сообщение не уходит, какой бы вид приложения ни был выбран');
update users set chosen_role = 'parent' where id = pg_temp.k(14);
update notifications set claimed_at = null where competition_id = pg_temp.k(65) and state = 'pending';
select pg_temp.claim();
select is(pg_temp.sent(), '', 'У15: выбор «Родитель» без связи сообщение не возвращает');
select pg_temp.flush();

-- ===== У8: прошедшее соревнование =====
insert into competitions (id, club_id, tournament_id, status, kind, name, place, published_at) values (pg_temp.k(53), pg_temp.k(1), pg_temp.k(42), 'published', 'cup', 'Прошедший', 'Парк', now());
insert into competition_invites (competition_id, club_id, player_id, invited_at) values (pg_temp.k(53), pg_temp.k(1), pg_temp.k(31), now());
alter table tournaments disable trigger competition_tournament_changed;
update tournaments set starts_on = pg_temp.d(-3) where id = pg_temp.k(42);
alter table tournaments enable trigger competition_tournament_changed;
select pg_temp.as_user(11);
select event_cancel(pg_temp.k(42), 'Поздно');
select pg_temp.flush();
select is(pg_temp.seen(), '', 'У8: отмена прошедшего не рассылается');

-- ===== У9: ошибка сообщения не мешает действию =====
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
create trigger boom before insert on notifications for each row execute function pg_temp.boom();
select pg_temp.as_user(11);
select competition_cancel(pg_temp.k(52), pg_temp.rv(52), 'Сбой');
select lives_ok('select pg_temp.flush()', 'У9: операция завершается');
select is((select status from competitions where id = pg_temp.k(52)), 'cancelled', 'У9: отмена сохранена');

select * from finish();
rollback;
