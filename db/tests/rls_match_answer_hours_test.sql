-- pgTAP: срок ответа на матч и время напоминаний у клуба (0487, #1108, docs/acceptance/match-answer-hours-0487.md).
begin;
create extension if not exists pgtap;
select no_plan();
set constraints all immediate; -- без отложенных событий можно выключать триггер внутри теста
create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04870000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'),(pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name,notifications_enabled) values (pg_temp.uid(11),487011,pg_temp.uid(1),true,'Админ А',true),
  (pg_temp.uid(14),487014,pg_temp.uid(1),false,'Родитель А',true),(pg_temp.uid(21),487021,pg_temp.uid(2),true,'Админ Б',true);
insert into groups(id,club_id,name) values (pg_temp.uid(41),pg_temp.uid(1),'U9');
insert into players(id,club_id,group_id,full_name,status) values (pg_temp.uid(51),pg_temp.uid(1),pg_temp.uid(41),'Игрок Первый','active'),(pg_temp.uid(52),pg_temp.uid(1),pg_temp.uid(41),'Игрок Второй','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(51),pg_temp.uid(14),'t',now()),(pg_temp.uid(52),pg_temp.uid(14),'t',now());
create temp table ids(k text primary key, v uuid); grant all on ids to authenticated;
-- Черновик через n часов от сейчас, приглашен первый игрок
create function pg_temp.draft(k text, n numeric) returns void language plpgsql as $$
declare m uuid;
begin
  m := match_rsvp_create_draft(pg_temp.uid(1), 'friendly', 'U9', 'Соперник '||k, now() + n * interval '1 hour', 'Стадион', null, null);
  insert into ids values (k, m);
  perform match_rsvp_invite(m, array[pg_temp.uid(51)]);
end $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select v from ids where ids.k = id.k $$;
-- За сколько часов до начала закрываются ответы
create function pg_temp.hours(k text) returns numeric language sql security definer as $$
  select round(extract(epoch from mt.starts_at - i.answer_until) / 3600) from matches mt join match_invitations i on i.match_id = mt.id where mt.id = (select v from ids where ids.k = hours.k) order by i.player_id desc limit 1 $$;

select ok(not has_function_privilege(r, f, 'execute'), r||' закрыта '||f) from unnest(array['anon','authenticated']) r,
  unnest(array['public.match_hours_setting(uuid,text)','public.match_rsvp_answer_until(timestamptz,int)']) f;

-- С1: без настройки прежние 24 часа
select pg_temp.login(11);
select pg_temp.draft('old', 120); select match_rsvp_publish(pg_temp.id('old'));
select is(pg_temp.hours('old'), 24::numeric, '[public.match_rsvp_publish(uuid)] legacy');

-- С2: настройку меняет администратор своего клуба, значения проверяет сервер
select lives_ok($$select club_setting_write(pg_temp.uid(1),'matches.rsvpHours','','12')$$, 'С2: администратор меняет срок');
select throws_ok(format('select club_setting_write(pg_temp.uid(1),%L,%L,%L)', k, '', v), '23514', null, 'С2: '||k||' = '||v) from (values
  ('matches.rsvpHours','169'),('matches.rsvpHours','-1'),('matches.rsvpHours','1.5'),('matches.rsvpHours','день'),('matches.remindFirstHours','0'),('matches.remindLastHours','169'),('matches.remindPauseHours','49')) x(k,v);
reset role; select pg_temp.login(21);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'matches.rsvpHours','','6')$$, '42501', 'forbidden', 'С2: чужой клуб');
reset role; select pg_temp.login(14);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'matches.rsvpHours','','6')$$, '42501', 'forbidden', 'С2: родитель');
reset role; select pg_temp.login(11);

-- С3: новый срок только у матчей, опубликованных после смены
select pg_temp.draft('new', 120); select match_rsvp_publish(pg_temp.id('new'));
select is(pg_temp.hours('new'), 12::numeric, '[public.match_rsvp_publish(uuid)] direct');
select is(pg_temp.hours('old'), 24::numeric, 'С3: у опубликованного раньше срок прежний');
select lives_ok($$select match_rsvp_invite(pg_temp.id('old'), array[pg_temp.uid(52)])$$, '[public.match_rsvp_invite(uuid,uuid[])] direct');
select is((select count(distinct answer_until)::int from match_invitations where match_id = pg_temp.id('old')), 1, '[public.match_rsvp_invite(uuid,uuid[])] legacy');
select lives_ok($$select match_rsvp_reschedule(pg_temp.id('old'), now() + interval '150 hours')$$, '[public.match_rsvp_reschedule(uuid,timestamp with time zone,text,text)] direct');
select is(pg_temp.hours('old'), 24::numeric, '[public.match_rsvp_reschedule(uuid,timestamp with time zone,text,text)] legacy');
select lives_ok($$select match_rsvp_reschedule(pg_temp.id('new'), now() + interval '150 hours')$$, 'С3: перенос нового матча');
select is(pg_temp.hours('new'), 12::numeric, 'С3: после переноса у нового матча его срок');

select lives_ok($$select match_rsvp_update(pg_temp.id('new'), jsonb_build_object('notes', 'Форма белая'))$$, '[public.match_rsvp_update(uuid,jsonb)] direct');
select is(pg_temp.hours('new'), 12::numeric, '[public.match_rsvp_update(uuid,jsonb)] legacy');
reset role; select pg_temp.login(21);
select throws_ok($$select match_rsvp_publish(pg_temp.id('new'))$$, '42501', null, '[public.match_rsvp_publish(uuid)] cross-club');
select throws_ok($$select match_rsvp_invite(pg_temp.id('new'), array[pg_temp.uid(52)])$$, '42501', null, '[public.match_rsvp_invite(uuid,uuid[])] cross-club');
select throws_ok($$select match_rsvp_update(pg_temp.id('new'), '{"notes":"x"}'::jsonb)$$, '42501', null, '[public.match_rsvp_update(uuid,jsonb)] cross-club');
select throws_ok($$select match_rsvp_reschedule(pg_temp.id('new'), now() + interval '99 hours')$$, '42501', null, '[public.match_rsvp_reschedule(uuid,timestamp with time zone,text,text)] cross-club');
update matches set rsvp_hours = 1 where id = pg_temp.id('new');
reset role;
select is((select rsvp_hours from matches where id = pg_temp.id('new'))::int, 12, '[public.matches] rls');
alter table matches disable trigger match_rsvp_hours_snap;
select throws_ok($$update matches set rsvp_hours = 169 where id = pg_temp.id('new')$$, '23514', null, '[public.matches] constraint');
alter table matches enable trigger match_rsvp_hours_snap;
-- С9: срок опубликованного матча не меняет даже администратор своего клуба прямой записью; в черновик его тоже не подставить
select pg_temp.login(11);
update matches set rsvp_hours = 1 where id in (pg_temp.id('new'), pg_temp.id('old'));
select is((select array_agg(rsvp_hours::int order by rsvp_hours) from matches where id in (pg_temp.id('new'), pg_temp.id('old'))), array[12,24], 'С9: срок опубликованных матчей неизменяем');
select pg_temp.draft('hand', 130); update matches set rsvp_hours = 1 where id = pg_temp.id('hand');
select is((select rsvp_hours from matches where id = pg_temp.id('hand')), null, 'С9: у черновика срока нет');
select match_rsvp_publish(pg_temp.id('hand'));
select is(pg_temp.hours('hand'), 12::numeric, 'С9: при публикации срок из настройки клуба');
select is((select rsvp_hours::int from matches where id = pg_temp.id('hand')), 12, 'С9: и он же записан в матч');
reset role;
select throws_ok($$insert into club_settings(club_id,key,value) values (pg_temp.uid(2),'matches.remindPauseHours','49')$$, '23514', null, '[public.club_settings] constraint');
select pg_temp.login(14);
select is((select count(*)::int from club_settings where key = 'matches.rsvpHours'), 0, '[public.club_settings] rls');
reset role; select pg_temp.login(11);

-- С4: срок уже наступил к публикации: ответ принимается до начала. Ноль часов: тоже до начала
select pg_temp.draft('soon', 6); select match_rsvp_publish(pg_temp.id('soon'));
select is(pg_temp.hours('soon'), 0::numeric, 'С4: до матча меньше срока, ответ принимается до начала');
select club_setting_write(pg_temp.uid(1),'matches.rsvpHours','','0');
select pg_temp.draft('zero', 120); select match_rsvp_publish(pg_temp.id('zero'));
select is(pg_temp.hours('zero'), 0::numeric, 'С4: ноль часов');

-- С5: матч, опубликованный до 0487 (срок в нем не записан), считает 24 часа
reset role; alter table matches disable trigger match_rsvp_hours_snap; update matches set rsvp_hours = null where id = pg_temp.id('zero'); alter table matches enable trigger match_rsvp_hours_snap;
select pg_temp.login(11); select match_rsvp_reschedule(pg_temp.id('zero'), now() + interval '130 hours');
select is(pg_temp.hours('zero'), 24::numeric, 'С5: прежний матч без записанного срока');

-- С6: напоминания. Один матч, время сдвигаем: за 50 часов рано, за 40 первое, за 24,5 последнее
reset role;
create function pg_temp.remind(h numeric, pub interval) returns text language plpgsql as $$
declare s text;
begin
  delete from match_reminder_log;
  update matches set starts_at = now() + h * interval '1 hour', published_at = now() - pub, rescheduled_at = null where id = (select v from ids where k = 'zero');
  update match_invitations set answer_until = null where match_id = (select v from ids where k = 'zero');
  perform rsvp_auto_reminders();
  select string_agg(kind, ',') into s from match_reminder_log where match_id = (select v from ids where k = 'zero');
  return coalesce(s, 'нет');
end $$;
delete from match_invitations where match_id <> pg_temp.id('zero');
select is(pg_temp.remind(50, '1 day'), 'нет', '[public.rsvp_auto_reminders()] legacy');
select is(pg_temp.remind(40, '1 day'), 'auto_48h', 'С6: за 40 часов первое');
select is(pg_temp.remind(24.5, '1 day'), 'auto_24h', 'С6: за 24,5 часа последнее');
select is(pg_temp.remind(40, '2 hours'), 'нет', 'С6: сразу после публикации пауза');
insert into club_settings(club_id,key,value) values (pg_temp.uid(2),'matches.remindFirstHours','72');
select is(pg_temp.remind(70, '1 day'), 'нет', '[public.rsvp_auto_reminders()] cross-club');
insert into club_settings(club_id,key,value) values (pg_temp.uid(1),'matches.remindFirstHours','72'),(pg_temp.uid(1),'matches.remindLastHours','36'),(pg_temp.uid(1),'matches.remindPauseHours','1');
select is(pg_temp.remind(70, '1 day'), 'auto_48h', '[public.rsvp_auto_reminders()] direct');
select is(pg_temp.remind(36.5, '1 day'), 'auto_24h', 'С6: последнее за 36 часов');
select is(pg_temp.remind(40, '2 hours'), 'auto_48h', 'С6: пауза один час');
-- Ответы закрываются раньше обоих напоминаний: семья все равно получает одно, за час до конца ответов
update club_settings set value = '10' where club_id = pg_temp.uid(1) and key in ('matches.remindFirstHours','matches.remindLastHours');
alter table matches disable trigger match_rsvp_hours_snap; update matches set rsvp_hours = 60 where id = pg_temp.id('zero'); alter table matches enable trigger match_rsvp_hours_snap;
select is(pg_temp.remind(60.5, '1 day'), 'auto_24h', 'С7: напоминание успевает до конца ответов');
select is(pg_temp.remind(62, '1 day'), 'нет', 'С7: но не раньше');
-- Повторный запуск не дублирует
select is((select rsvp_auto_reminders()), 0, 'С8: повторный запуск ничего не отправляет') from (select pg_temp.remind(60.5, '1 day')) x;
select * from finish();
rollback;
