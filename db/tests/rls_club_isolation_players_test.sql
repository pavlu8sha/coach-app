-- pgTAP: игроки, группы, отметки, баллы, журнал тренировок и приглашения на матч сверяют клуб
-- (#1236 этап 3з, docs/CLUB_ISOLATION_PLAYERS_ACCEPTANCE.md, И1–И10).
-- Администратор и тренер клуба Б получают 42501 на данных клуба А, списки Б без данных А; свой клуб работает. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13730000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role','postgres',true);
  perform set_config('request.jwt.claims','',true);
end $$;

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); тренеры 13 (А), 14 (Б); родитель А (15).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1373011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1373012,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(13),1373013,pg_temp.uid(1),false,'Тренер А'), (pg_temp.uid(14),1373014,pg_temp.uid(2),false,'Тренер Б'),
  (pg_temp.uid(15),1373015,pg_temp.uid(1),false,'Родитель А');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10'), (pg_temp.uid(22),pg_temp.uid(2),'U10');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21)), (pg_temp.uid(14),pg_temp.uid(22));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21),'active'), (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б',pg_temp.uid(22),'active');
-- Тренировка А (51), журнал А (52), заявка на привязку (53), запрос на удаление (54), начисление баллов (55),
-- первая волна (игрок А), статья А (56), индивидуальное занятие А (57) с листом ожидания, матч А (58).
insert into sessions(id,group_id,starts_at,source_key) values (pg_temp.uid(51),pg_temp.uid(21),date_trunc('day', now()) + interval '9 hours','ISO373|A');
insert into training_log(id,club_id,external_id,held_on,coach,group_label,kind,held) values
  (pg_temp.uid(52),pg_temp.uid(1),'iso380-a',current_date,'Тренер А','U10','Групповая',false);
insert into link_requests(id,user_id,player_id,status) values (pg_temp.uid(53),pg_temp.uid(15),pg_temp.uid(31),'pending');
insert into data_requests(id,user_id,kind,status) values (pg_temp.uid(54),pg_temp.uid(15),'delete','open');
insert into points_ledger(id,club_id,player_id,event_date,source_type,source_id,reason_code,points,status) values
  (pg_temp.uid(55),pg_temp.uid(1),pg_temp.uid(31),current_date,'manual',gen_random_uuid(),'manual',2,'active');
insert into first_wave_children(player_id,direction) values (pg_temp.uid(31),'ind_sat');
insert into individual_sessions(id,club_id,external_id,starts_at,topic) values (pg_temp.uid(57),pg_temp.uid(1),'iso380-ind','2099-03-02 18:00','Удар');
insert into booking_waitlist(club_id,kind,session_id,player_id,user_id) values (pg_temp.uid(1),'individual',pg_temp.uid(57),pg_temp.uid(31),pg_temp.uid(15));
insert into matches(id,club_id,played_on,team,lifecycle_status,starts_at) values (pg_temp.uid(58),pg_temp.uid(1),current_date + 7,'U10','draft',now() + interval '7 days');

select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(11),'role','authenticated')::text,true) is not null as author_set;  -- статье нужен автор
insert into club_articles(id,club_id,title,body,audience,status,author_name,section) values
  (pg_temp.uid(56),pg_temp.uid(1),'Статья А','Текст','both','draft','Админ А','article');
select set_config('request.jwt.claims','',true) is not null as author_reset;
create temp table foreign_calls(label text, q text, coach boolean) on commit drop;
grant all on foreign_calls to authenticated;
insert into foreign_calls values
  ('игрок: фото',               format('select public.player_photo_get(%L)', pg_temp.uid(31)), true),
  ('игрок: история тренировок', format('select * from public.player_training_history(%L, current_date - 30, current_date)', pg_temp.uid(31)), true),
  ('игрок: пересечения записи', format('select * from public.booking_conflicts(%L, %L, %L)', 'individual', pg_temp.uid(57), pg_temp.uid(31)), false),
  ('баллы: лимиты',             format('select public.points_manual_status(%L)', pg_temp.uid(31)), true),
  ('баллы: начислить',          format('select public.points_manual_award(%L, 1, %L, gen_random_uuid())', pg_temp.uid(31), 'тест'), true),
  ('баллы: серия',              format('select public.points_series_info(%L)', pg_temp.uid(31)), true),
  ('баллы: сравнение с группой', format('select public.points_group_benchmark(%L, current_date)', pg_temp.uid(31)), true),
  ('баллы: отменить',           format('select public.points_manual_cancel(%L, %L)', pg_temp.uid(55), 'тест'), true),
  ('группа: родители',          format('select * from public.group_parents(%L)', pg_temp.uid(21)), true),
  ('группа: состав на дату',    format('select * from public.group_roster_on_date(%L, current_date)', pg_temp.uid(21)), true),
  ('отметки',                   format('select public.mark_attendance(%L, %L::jsonb)', pg_temp.uid(51), format('{"%s": true}', pg_temp.uid(31))), true),
  ('лист ожидания',             format('select * from public.waitlist_session(%L)', pg_temp.uid(57)), true),
  ('журнал: проведена',         format('select public.tl_set_held(%L, true)', pg_temp.uid(52)), false),
  ('журнал: замена тренера',    format('select public.tl_replace_coach(%L, %L)', pg_temp.uid(52), 'Тренер Б'), false),
  ('привязка: решение',         format('select public.decide_link(%L, true)', pg_temp.uid(53)), false),
  ('удаление: отклонить',       format('select public.reject_data_request(%L, %L)', pg_temp.uid(54), 'тест'), false),
  ('удаление: выполнить',       format('select public.erase_parent(%L)', pg_temp.uid(54)), false),
  ('первая волна: добавить',    format('select public.first_wave_add(array[%L], array[%L]::uuid[])', 'ind_sun', pg_temp.uid(31)), false),
  ('первая волна: убрать',      format('select public.first_wave_remove(%L, %L)', 'ind_sat', pg_temp.uid(31)), false),
  ('статья: правка',            format('select public.club_article_save(%L, %L, %L, %L, %L)', pg_temp.uid(56), 'Чужая', 'Текст', 'both', 'draft'), false),
  ('матч: состав приглашений',  format('select * from public.match_rsvp_roster(%L)', pg_temp.uid(58)), true),
  ('матч: сводка ответов',      format('select * from public.match_rsvp_summary(%L)', pg_temp.uid(58)), true),
  ('матч: правка',              format('select public.match_rsvp_update(%L, %L::jsonb)', pg_temp.uid(58), '{"opponent":"Чужой"}'), true);

-- Администратор клуба Б.
select pg_temp.login(12);
select throws_ok(q, '42501', null, 'админ Б: '||label||' — клуб А закрыт') from foreign_calls order by label;
select ok(not public.is_match_staff(pg_temp.uid(1)), 'И9: админ Б не персонал матчей клуба А');
select ok(public.is_match_staff(pg_temp.uid(2)), 'И9: админ Б — персонал матчей своего клуба');
select is((select count(*)::int from public.first_wave_list() x where x.player_id = pg_temp.uid(31)), 0, 'И6: первая волна Б без игроков А');
select is((select count(*)::int from public.trainer_attendance(current_date - 1, current_date + 1)), 0, 'И3: журнал Б без строк А');
select is((select count(*)::int from public.trainer_stats(current_date - 1, current_date + 1)), 0, 'И3: статистика тренеров Б без А');
select is((select count(*)::int from public.booking_board() x where x.session_id = pg_temp.uid(57)), 0, 'И8: доска записи Б без занятий А');
select lives_ok($$select public.club_article_save(null, 'Статья Б', 'Текст', 'both', 'draft')$$, 'И7: админ Б создаёт статью');
select pg_temp.logout();
select is((select club_id from club_articles where title = 'Статья Б'), pg_temp.uid(2), 'И7: статья Б в клубе Б');

-- Тренер клуба Б (функции, открытые тренерам).
select pg_temp.login(14);
select throws_ok(q, '42501', null, 'тренер Б: '||label||' — клуб А закрыт') from foreign_calls where coach order by label;
select pg_temp.logout();

-- Данные клуба А не изменились.
select ok((select not held and coach = 'Тренер А' from training_log where id = pg_temp.uid(52)), 'журнал А не менялся');
select is((select status from link_requests where id = pg_temp.uid(53)), 'pending', 'заявка А не решена');
select is((select status from data_requests where id = pg_temp.uid(54)), 'open', 'запрос А не обработан');
select is((select status from points_ledger where id = pg_temp.uid(55)), 'active', 'начисление А не отменено');
select is((select count(*)::int from points_ledger where player_id = pg_temp.uid(31)), 1, 'новых начислений игроку А нет');
select is((select string_agg(direction, ',' order by direction) from first_wave_children where player_id = pg_temp.uid(31)), 'ind_sat', 'первая волна А прежняя');
select is((select title from club_articles where id = pg_temp.uid(56)), 'Статья А', 'статья А не правилась');
select is((select count(*)::int from attendance where session_id = pg_temp.uid(51)), 0, 'отметок на тренировке А нет');
select ok((select opponent is null from matches where id = pg_temp.uid(58)), 'матч А не правился');

-- И10: свой клуб работает.
select pg_temp.login(11);
select ok(public.is_match_staff(pg_temp.uid(1)), 'админ А — персонал своих матчей');
select is((select count(*)::int from public.first_wave_list() x where x.player_id = pg_temp.uid(31)), 1, 'админ А: своя первая волна');
select is((select count(*)::int from public.trainer_attendance(current_date - 1, current_date + 1)), 1, 'админ А: свой журнал');
select lives_ok(format('select public.tl_set_held(%L, true)', pg_temp.uid(52)), 'админ А: отмечает свой журнал');
select lives_ok(format('select * from public.match_rsvp_roster(%L)', pg_temp.uid(58)), 'админ А: приглашения своего матча');
select lives_ok(format('select public.reject_data_request(%L, %L)', pg_temp.uid(54), 'тест'), 'админ А: решает свой запрос');
select pg_temp.logout();
select pg_temp.login(13);
select lives_ok(format('select * from public.group_roster_on_date(%L, current_date)', pg_temp.uid(21)), 'тренер А: состав своей группы');
select lives_ok(format('select public.points_manual_status(%L)', pg_temp.uid(31)), 'тренер А: баллы своего игрока');
select lives_ok(format('select * from public.player_training_history(%L, current_date - 30, current_date)', pg_temp.uid(31)), 'тренер А: история своего игрока');
select lives_ok(format('select * from public.match_rsvp_roster(%L)', pg_temp.uid(58)), 'тренер А: приглашения матча своего клуба');
select pg_temp.logout();

select * from finish();
rollback;
