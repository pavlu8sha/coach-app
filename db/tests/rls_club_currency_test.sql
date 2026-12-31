-- pgTAP: валюта клуба (0423, docs/CLUB_CURRENCY_ACCEPTANCE.md). Права на базе с привилегиями по умолчанию Supabase.
begin;
alter table club_settings drop constraint if exists club_settings_booking_values; -- 0445: здесь проверяется защита самой функции цены от неверного значения
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04230000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'),(pg_temp.uid(2),'Клуб Б'),(pg_temp.uid(3),'Без паспорта');
insert into club_profile(club_id,title,bot_username,invite_code) values (pg_temp.uid(1),'Клуб А','bot_a_423','a-423'),(pg_temp.uid(2),'Клуб Б','bot_b_423','b-423');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),423011,pg_temp.uid(1),true,'Админ А'),(pg_temp.uid(14),423014,pg_temp.uid(1),false,'Родитель А'),
  (pg_temp.uid(21),423021,pg_temp.uid(2),true,'Админ Б'),(pg_temp.uid(31),423031,pg_temp.uid(3),true,'Админ без паспорта');

-- Права
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', r||' '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.club_currency()','public.club_currency_set(uuid,text)']) f;
select ok(not has_function_privilege(r, f, 'execute'), r||' закрыта '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.club_currency_sign(uuid)','public.club_money_started(uuid)']) f;

-- В1, В2
select is((select count(*)::int from club_profile where club_id in (pg_temp.uid(1),pg_temp.uid(2)) and currency = 'GEL'), 2, 'В1: по умолчанию GEL');
select throws_ok($$update club_profile set currency = 'XXX' where club_id = pg_temp.uid(1)$$, '23514', null, '[public.club_profile] constraint');
select pg_temp.login(14);
select is(club_currency() - array['time_zone','can_change_zone'], '{"currency":"GEL"}'::jsonb, '[public.club_currency()] direct');
select throws_ok($$select club_currency_set(pg_temp.uid(1),'AMD')$$, '42501', 'forbidden', '[public.club_currency_set(uuid,text)] direct');
reset role; select pg_temp.login(31);
select is(club_currency() - array['time_zone','can_change_zone'], '{"currency":"GEL","can_change":false}'::jsonb, 'клуб без паспорта: GEL, менять нечего');
reset role; select pg_temp.login(11);
select is(club_currency() - array['time_zone','can_change_zone'], '{"currency":"GEL","can_change":true}'::jsonb, 'В2: администратору видно, что менять можно');

-- В3
select throws_ok($$select club_currency_set(pg_temp.uid(2),'AMD')$$, '42501', 'forbidden', '[public.club_currency_set(uuid,text)] cross-club');
select throws_ok($$select club_currency_set(null,'AMD')$$, '42501', 'forbidden', 'клуб не указан');
select throws_ok($$select club_currency_set(pg_temp.uid(1),'XXX')$$, '22023', 'bad currency', 'неизвестная валюта');
select throws_ok($$select club_currency_set(pg_temp.uid(1),null)$$, '22023', 'bad currency', 'пустая валюта');
select lives_ok($$select club_currency_set(pg_temp.uid(1),'GEL')$$, 'та же валюта разрешена');
reset role;
select is((select count(*)::int from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1)), 0, 'повтор ничего не пишет');
select pg_temp.login(11);
select lives_ok($$select club_currency_set(pg_temp.uid(1),'AMD')$$, '[public.club_currency_set(uuid,text)] direct');
select is(club_currency()->>'currency', 'AMD', 'новая валюта видна');
reset role; select pg_temp.login(21);
select throws_ok($$update club_profile set currency = 'USD' where club_id = pg_temp.uid(1)$$, '42501', null, '[public.club_profile] rls');
select is(club_currency()->>'currency', 'GEL', '[public.club_currency()] cross-club');
reset role;
select is((select before||after from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1) and actor_id=pg_temp.uid(11)), '{"currency":"AMD"}'::jsonb, 'В5: запись в журнале');
select is(club_currency_sign(pg_temp.uid(1))||club_currency_sign(pg_temp.uid(2))||club_currency_sign(null), '֏₾₾', 'знак по клубу');

-- В6: публичная страница и сообщение о долге за сбор
insert into groups(id,club_id,name) values (pg_temp.uid(41),pg_temp.uid(1),'U10');
insert into players(id,club_id,group_id,full_name,status) values (pg_temp.uid(51),pg_temp.uid(1),pg_temp.uid(41),'Игрок А','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(51),pg_temp.uid(14),'t',now());
insert into camps(id,club_id,name,slug,starts_on,ends_on,active) values
  (pg_temp.uid(61),pg_temp.uid(1),'Сбор А','camp-a-423',current_date+10,current_date+12,true),(pg_temp.uid(62),pg_temp.uid(2),'Сбор Б','camp-b-423',current_date+10,current_date+12,true);
select is(camp_public('camp-a-423')#>>'{camp,currency}', '֏', '[public.camp_public(text)] direct: знак клуба сбора');
select is(camp_public('camp-b-423')#>>'{camp,currency}', '₾', '[public.camp_public(text)] cross-club: у другого клуба свой знак');
insert into camp_participants(camp_id,guest_name,amount,status,owner_user_id) values (pg_temp.uid(61),'Гость',50000,'registered',pg_temp.uid(14));
select ok(msg like '%50000.00 ֏%' and msg not like '%₾%', '[public.camp_broadcast_audience(uuid,text,text)] direct: валюта клуба') from camp_broadcast_audience(pg_temp.uid(61),'debt',null);
select is((select count(*)::int from camp_broadcast_audience(pg_temp.uid(61),'debt',null)), 1, 'получатель есть');
select is(booking_options_by_telegram(423014)->>'currency', '֏', '[public.booking_options_by_telegram(bigint)] direct: бот получает знак клуба');
-- 0395: отложенный триггер передачи наличных
insert into owner_private.cash_receivers(club_id,user_id) values (pg_temp.uid(1),pg_temp.uid(11)) on conflict do nothing;
insert into club_settings(club_id,key,scope,value) values (pg_temp.uid(1),'cash.notify','','on');
insert into owner_private.cash_handovers(id,club_id,sender_id,request_id) values (pg_temp.uid(71),pg_temp.uid(1),pg_temp.uid(14),pg_temp.uid(72));
insert into owner_private.cash_handover_items(handover_id,source_type,source_id,declared) values (pg_temp.uid(71),'payments',pg_temp.uid(73),50000);
set constraints all immediate;
select ok(exists(select 1 from notifications where kind='cash_handover_new' and text like '%50000 ֏ (платежей: 1)%'), 'В3: сообщение о передаче наличных в валюте клуба');
select is((select count(*)::int from pg_proc p where p.oid in ('public.camp_broadcast_audience(uuid,text,text)'::regprocedure,'public.camp_notify_event()'::regprocedure,'owner_private.cash_notify_event()'::regprocedure,
    'public.owner_pay_rate_event_set(text,text,numeric,text)'::regprocedure,'public.owner_salary_calc_apply(date)'::regprocedure,'public.camp_public(text)'::regprocedure,
    'public.booking_options_by_telegram(bigint)'::regprocedure) and p.prosrc like '%club_currency_sign%'), 7, 'страж: семь функций берут знак клуба');
select is((select string_agg(proname, ',' order by proname) from pg_proc where prosrc like '%₾%' and pronamespace in ('public'::regnamespace,'owner_private'::regnamespace)),
  'club_currency_sign,owner_salary_calc_apply,salary_calc_basis', 'страж: других функций со знаком ₾ нет');

-- В4 (функция бота выше оставляет своего пользователя в настройке сессии)
select set_config('request.jwt.claim.sub','',true);
select pg_temp.login(11);
select is(club_currency()->'can_change', 'false'::jsonb, 'В4: запись на сбор закрывает смену');
select throws_ok($$select club_currency_set(pg_temp.uid(1),'USD')$$, '55000', 'currency locked', 'В4: смена отклонена');
select lives_ok($$select club_currency_set(pg_temp.uid(1),'AMD')$$, 'та же валюта разрешена и после начислений');
reset role;
select is(club_money_started(pg_temp.uid(2)), false, 'В4: начисления другого клуба не мешают');
insert into players(id,club_id,full_name) values (pg_temp.uid(52),pg_temp.uid(2),'Игрок Б');
insert into payments(player_id,amount,paid_on,method) values (pg_temp.uid(52),100,current_date,'cash');
select is(club_money_started(pg_temp.uid(2)), true, 'В4: оплата закрывает смену');

-- В7, В8
insert into club_settings(club_id,key,scope,value) values (pg_temp.uid(1),'visit.fee','','150000'),(pg_temp.uid(1),'own_visit.fee','','200000'),(pg_temp.uid(1),'matches.guestFee','','250000');
select is(guest_visit_fee(pg_temp.uid(1)), 150000::numeric, '[public.guest_visit_fee(uuid)] direct: большая сумма');
select is(own_visit_fee(pg_temp.uid(1)), 200000::numeric, '[public.own_visit_fee(uuid)] direct: большая сумма');
select is(guest_match_fee(pg_temp.uid(1)), 250000::numeric, '[public.guest_match_fee(uuid)] direct: большая сумма');
select is(guest_visit_fee(pg_temp.uid(2))||'/'||own_visit_fee(pg_temp.uid(2))||'/'||guest_match_fee(pg_temp.uid(2)), '15/20/25', 'значения по умолчанию прежние');
update club_settings set value='10000001' where club_id=pg_temp.uid(1) and key='visit.fee';
select throws_ok($$select guest_visit_fee(pg_temp.uid(1))$$, '22023', null, 'верхняя граница осталась');
select ok(club_setting_history_key('visit.fee') and club_setting_history_key('own_visit.fee') and club_setting_history_key('brand.color'), 'В8: история настроек');
select * from finish();
rollback;
