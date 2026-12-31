-- pgTAP: создание второго клуба и сквозная работа его администратора (#1236 этап 4, миграция 0387,
-- docs/SECOND_CLUB_LAUNCH_ACCEPTANCE.md). Права на базе с привилегиями по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13850000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;

-- Клуб 1 = Kickstart; у прочих клубов базы (проверочная база) паспорт с посторонним ботом.
insert into clubs(id,name) values (pg_temp.uid(1),'Kickstart 0387');
update club_profile set bot_username = 'other_bot_385', invite_code = 'old-'||md5(club_id::text);
insert into club_profile(club_id,title,bot_username,invite_code)
  select id, name, 'other_bot_385', 'old-'||md5(id::text) from clubs c
   where id <> pg_temp.uid(1) and not exists (select 1 from club_profile p where p.club_id = c.id);
update users set club_id = pg_temp.uid(1) where club_id is null;
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),138511,pg_temp.uid(1),true,'Админ К'),
  (pg_temp.uid(12),138512,pg_temp.uid(1),false,'Родитель К');
insert into groups(id,club_id,name,location) values (pg_temp.uid(21),pg_temp.uid(1),'U7','Red Garden');
insert into players(id,club_id,group_id,full_name) values (pg_temp.uid(31),pg_temp.uid(1),pg_temp.uid(21),'Игрок К');
insert into rules(club_id,code,version,points,explanation,active_from,active_to) values
  (pg_temp.uid(1),'attendance_present',1,9,'старое',date '2026-01-01',date '2026-02-01'),
  (pg_temp.uid(1),'attendance_present',2,1,'Тренировка',date '2026-02-02',null);
insert into points_rule_versions(club_id,effective_from,params) select pg_temp.uid(1), date '2026-12-01', '{"training":{"group":1}}'::jsonb;

-- К1: права
select is(has_function_privilege(r, f, 'execute'), r = 'service_role', 'К1: '||r||' '||f)
  from unnest(array['anon','authenticated','service_role']) r,
       unnest(array['public.club_create(text,text,text,text)','public.club_admin_grant(text,bigint)','public.club_group_add(text,text,text)',
         'public.auth_shared_login_club(text,text,uuid)','public.shared_bot_club_profile(text,bigint,text)']) f;

-- К2: отказы
create temp table before_clubs as select count(*) n from clubs;
select throws_ok($$select * from club_create('Клуб Б','Б','shared_385','club-b-385')$$, '55000', 'existing club has no profile or bot_username', 'К2: у существующего клуба нет паспорта');
insert into club_profile(club_id,title,bot_username) values (pg_temp.uid(1),'FC KICKSTART','kicksapp');
select throws_ok($$select * from club_create('  ','Б','shared_385','club-b-385')$$, '22023', 'bad title', 'К2: пустое название');
select throws_ok($$select * from club_create('Клуб Б','Б','бот','club-b-385')$$, '22023', 'bad bot_username', 'К2: неверный бот');
select throws_ok($$select * from club_create('Клуб Б','Б','shared_385','Клуб Б')$$, '22023', 'bad invite_code', 'К2: неверный код');
select throws_ok($$select * from club_create('Клуб Б','Б','@KicksApp','club-b-385')$$, '22023', 'bot belongs to Kickstart', 'К2: бот Kickstart не выдаётся');
-- триггер 0362 ставит клуб только когда он один, здесь клубов несколько
insert into clubs(id,name) values (pg_temp.uid(9),'Лишний'); insert into club_profile(club_id,title,bot_username,invite_code) values (pg_temp.uid(9),'Лишний','solo_385',null);
insert into users(id,telegram_id,display_name) values (pg_temp.uid(19),138519,'Без клуба');
select throws_ok($$select * from club_create('Клуб Б','Б','shared_385','club-b-385')$$, '55000', 'users without club: fill users.club_id first', 'К2: есть люди без клуба');
update users set club_id = pg_temp.uid(9) where id = pg_temp.uid(19);
select throws_ok($$select * from club_create('Клуб Б','Б','solo_385','club-b-385')$$, '22023', 'bot is used by a club without invite_code', 'К2: бот клуба без кода приглашения');
select is((select count(*) from clubs), (select n + 1 from before_clubs), 'К2: отказы ничего не создали');

-- К1: создание
select is((select invite_link from club_create(' Клуб Б ','Б','@shared_385',' Club-B-385 ')), 'https://t.me/shared_385?startapp=club_club-b-385', 'К1: ссылка-приглашение');
insert into ids select 'b', club_id from club_profile where invite_code = 'club-b-385';
select is((select name from clubs where id = (select v from ids where k='b')), 'Клуб Б', 'К1: клуб создан');
select throws_ok($$select * from club_create('Клуб В','В','shared_385','club-b-385')$$, '23505', 'invite_code taken', 'К2: занятый код');

select results_eq($$select code, version, points from rules where club_id = (select v from ids where k='b')$$, $$values ('attendance_present'::text, 1, 1)$$, 'К7: действующее правило скопировано');
select is((select count(*) from points_rule_versions where club_id = (select v from ids where k='b')), 1::bigint, 'К7: версия правил баллов скопирована');

-- Б1, Б2: в общем боте пока один клуб
select is(auth_shared_login_club('shared_385', null, null) ->> 'error', 'no_club_invite', 'Б1: без кода отказ, хотя клуб один');
select is(auth_shared_login_club('shared_385', 'club_nope', null) ->> 'error', 'no_club_invite', 'Б1: неверный код');
select is(auth_shared_login_club('shared_385', 'club_club-b-385', null) ->> 'club', (select v::text from ids where k='b'), 'Б1: по коду клуб Б');
select is(auth_shared_login_club('shared_385', null, (select v from ids where k='b')) ->> 'club', (select v::text from ids where k='b'), 'Б1: свой человек входит без кода');
select is(auth_shared_login_club('shared_385', 'club_club-b-385', pg_temp.uid(1)) ->> 'error', 'other_club', 'Б1/Р1: человек Kickstart');
select is(auth_login_club('kicksapp', null, null) ->> 'club', pg_temp.uid(1)::text, 'Б1: бот Kickstart как раньше');
select is((select count(*) from shared_bot_club_profile('shared_385', 999385, null)), 0::bigint, 'Б2: без кода паспорт не показан');
select is((select title from shared_bot_club_profile('shared_385', 999385, 'club_club-b-385')), 'Клуб Б', 'Б2: по коду паспорт показан');

-- К4: администратор
select throws_ok($$select * from club_admin_grant('club-b-385', 138541)$$, 'P0002', 'user not found in this club: open the invite link first', 'К4: сначала вход');
select throws_ok($$select * from club_admin_grant('club-b-385', 138512)$$, 'P0002', 'user not found in this club: open the invite link first', 'К4: человек другого клуба');
select throws_ok($$select * from club_admin_grant('nope-385', 138512)$$, 'P0002', 'club not found', 'К4: неизвестный код');
insert into users(id,telegram_id,club_id,display_name) values (pg_temp.uid(41),138541,(select v from ids where k='b'),'Админ Б');
select is((select club_title from club_admin_grant('Club-B-385', 138541)), 'Клуб Б', 'К4: права выданы');
select ok((select is_admin from users where id = pg_temp.uid(41)), 'К4: is_admin');
select lives_ok($$select * from club_admin_grant('club-b-385', 138541)$$, 'К4: повтор');
select is((select count(*) from audit_log where entity='users' and entity_id = pg_temp.uid(41) and after ->> 'is_admin' = 'true'), 1::bigint, 'К4: одна запись в журнале');

-- К6: группы
insert into ids values ('gb', club_group_add('club-b-385', 'U7', 'Стадион Б'));
select is(club_group_add('club-b-385', ' u7 ', 'Стадион Б2'), (select v from ids where k='gb'), 'К6: без дубля');
select is((select location from groups where id = (select v from ids where k='gb')), 'Стадион Б2', 'К6: площадка обновлена');
select is((select location from groups where id = pg_temp.uid(21)), 'Red Garden', 'К6: группа Kickstart не тронута');
select throws_ok($$select club_group_add('nope-385','U7',null)$$, 'P0002', 'club not found', 'К6: неизвестный клуб');

-- Б3: бот из приложения
select pg_temp.login(41);
select throws_ok($$select club_profile_save((select v from ids where k='b'), '{"title":"Клуб Б","bot_username":"kicksapp"}')$$, '42501', 'bot_username locked', 'Б3: чужой бот');
select lives_ok($$select club_profile_save((select v from ids where k='b'), '{"title":"Клуб Б плюс","bot_username":"shared_385","invite_code":"club-b-385"}')$$, 'Б3: прочие поля сохраняются');

-- Т4: публичная карточка называет только другой клуб
reset role;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(31),pg_temp.uid(12),'lawyer-2026-11-v2',now());
insert into player_profiles(player_id,first_name) values (pg_temp.uid(31),'К') on conflict (player_id) do nothing;
insert into player_card_links(player_id,token_hash,show_first_name) values (pg_temp.uid(31), sha256(convert_to(repeat('k',40),'UTF8')), true);
select is(public_player_card(repeat('k',40)) ? 'club', false, 'Т4: у Kickstart ответ прежний, без club');
select is(public_player_card(repeat('k',40)) ->> 'theme', 'classic', 'Т4: карточка Kickstart отдается');
update club_profile set bot_username = 'other_385' where club_id = pg_temp.uid(1);
select is(public_player_card(repeat('k',40)) ->> 'club', 'FC KICKSTART', 'Т4: клуб другого бота назван');
update club_profile set bot_username = 'kicksapp' where club_id = pg_temp.uid(1);
select pg_temp.login(41);

-- Т5
select is(equipment_requirement(), null, 'Т5: у клуба Б текста Kickstart нет');
select pg_temp.login(11);
select matches(equipment_requirement(), 'FC Kickstart', 'Т5: у Kickstart прежний текст');
reset role;
insert into club_settings(club_id,key,scope,value) values ((select v from ids where k='b'),'equipment.required_text','','Форма Б');
select pg_temp.login(41);
select is(equipment_requirement(), 'Форма Б', 'Т5: свой текст клуба');
reset role;
-- Т2
select is((select count(*) from consent_versions where version in ('club-2026-12-v1','club-2026-12-v1-en') and active), 2::bigint, 'Т2: версии согласия');

-- С2: функции экранов без обязательных параметров на пустом клубе
create function pg_temp.zero_arg() returns text language plpgsql as $$
declare f text; bad text := '';
begin
  foreach f in array array['attention_debt_summary','booking_board','booking_info_pending','cash_handover_my_balance','cash_handover_role','cash_refund_registry','cash_settlement_overview',
    'club_dues','club_event_current_club','club_event_list','club_profile','coach_today_club_match','eq_kit_sizes','eq_sewing_summary','event_list','export_my_data','first_wave_list',
    'ind_autocreate_now','match_duration_minutes','match_rsvp_my_matches','my_children','my_link_requests','my_locations','my_pending_consents','my_tournaments','my_trials',
    'notifications_failed_recent','notify_prefs_get','owner_me','parent_debts','parent_dues_with_payment_status','parent_match_totals','points_start','waitlist_board'] loop
    begin
      execute format('select * from public.%I()', f);
    exception when others then bad := bad || f || ': ' || sqlerrm || '; ';
    end;
  end loop;
  return bad;
end $$;
select pg_temp.login(41);
create temp table zb on commit drop as select pg_temp.zero_arg() v;
select pg_temp.login(11);
-- С 0421 первый администратор клуба ещё и получатель наличных: сводка расчётов ему открыта (Д9), у администратора Kickstart отказ
select is(replace((select v from zb), 'cash_settlement_overview: forbidden; ', ''), replace(pg_temp.zero_arg(), 'cash_settlement_overview: forbidden; ', ''), 'С2: экраны на пустом клубе ведут себя как у администратора Kickstart');
select is(regexp_replace((select v from zb), '[a-z_]+: forbidden; ', '', 'g'), '', 'С2: ошибок, кроме отказа по роли, нет');
select pg_temp.login(41);

-- С1: администратор клуба Б работает в приложении
insert into ids select 'pb', player_save(null, (select v from ids where k='b'), jsonb_build_object('full_name','Игрок Б','group_id',(select v from ids where k='gb'),'status','active'), '{}'::jsonb);
select lives_ok($$insert into prices(club_id,group_id,kind,amount,valid_from) values ((select v from ids where k='b'),(select v from ids where k='gb'),'subscription',150,date '2026-10-01')$$, 'С1: цена');
select is(create_subscription_month(tbilisi_day(now())), 1, 'С1: абонементы месяца только своему игроку');
select is((select amount_due from subscriptions where player_id = (select v from ids where k='pb')), 150::numeric, 'С1: цена клуба Б в абонементе');
select lives_ok($$insert into weekly_schedule(group_id,weekday,starts_at,ends_at,location) values ((select v from ids where k='gb'),extract(isodow from tbilisi_day(now()))::int,'00:01','01:00','Стадион Б2')$$, 'С1: расписание');
insert into ids select 's', open_session((select v from ids where k='gb'), tbilisi_day(now()));
select isnt((select v from ids where k='s'), null, 'С1: тренировка');
select lives_ok($$select mark_attendance((select v from ids where k='s'), jsonb_build_array(jsonb_build_object('player_id',(select v from ids where k='pb'),'status','present')))$$, 'С1: отметки');
select lives_ok($$select payment_add(gen_random_uuid(),(select v from ids where k='pb'),50,tbilisi_day(now()),'Наличные',date_trunc('month',tbilisi_day(now()))::date)$$, 'С1: оплата');
insert into ids select 'm', match_rsvp_create_draft((select v from ids where k='b'),'friendly','U7','Соперник',now()+interval '3 days','Стадион Б',null,null,null,null);
select is((select count(*) from debtors(date_trunc('month',tbilisi_day(now()))::date)), 1::bigint, 'С1: в должниках только свой');
select is((select string_agg(full_name,',') from players), 'Игрок Б', 'С1: игроки только свои');
select is((select count(*) from groups), 1::bigint, 'С1: группы только свои');
select is((select count(*) from clubs), 1::bigint, 'С1: клуб только свой');
select throws_ok($$select open_session(pg_temp.uid(21), tbilisi_day(now()))$$, '42501', null, 'С1: чужая группа');
select throws_ok($$select payment_add(gen_random_uuid(),pg_temp.uid(31),50,tbilisi_day(now()),'Наличные',null)$$, null, null, 'С1: чужой игрок');

select pg_temp.login(11);
select is((select count(*) from players where full_name = 'Игрок Б'), 0::bigint, 'С1: Kickstart не видит игрока Б');
select is((select count(*) from payments where player_id = (select v from ids where k='pb')), 0::bigint, 'С1: Kickstart не видит оплату Б');
select is((select count(*) from matches where id = (select v from ids where k='m')), 0::bigint, 'С1: Kickstart не видит матч Б');
select is((select count(*) from sessions where id = (select v from ids where k='s')), 0::bigint, 'С1: Kickstart не видит тренировку Б');
select is((select count(*) from users where id = pg_temp.uid(41)), 0::bigint, 'С1: Kickstart не видит людей Б');
reset role;
select * from finish();
rollback;
