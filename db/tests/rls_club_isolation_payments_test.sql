-- pgTAP: оплаты, абонементы, касса и гостевые посещения сверяют клуб (#1236 этап 3ж, docs/CLUB_ISOLATION_PAYMENTS_ACCEPTANCE.md, О1–О8).
-- Администратор и тренер клуба Б получают 42501 на данных клуба А, списки Б без данных А; свой клуб работает. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13720000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); тренеры 13 (А), 14 (Б).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1372011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1372012,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(13),1372013,pg_temp.uid(1),false,'Тренер А'), (pg_temp.uid(14),1372014,pg_temp.uid(2),false,'Тренер Б');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10'), (pg_temp.uid(22),pg_temp.uid(2),'U10');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21)), (pg_temp.uid(14),pg_temp.uid(22));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21),'active'), (pg_temp.uid(33),pg_temp.uid(1),'Игрок А2',pg_temp.uid(21),'active'),
  (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б',pg_temp.uid(22),'active');
-- Тренировка А (51) сегодня: гость А2 (не оплачен), визит за плату игрока А.
insert into sessions(id,group_id,starts_at,source_key) values (pg_temp.uid(51),pg_temp.uid(21),date_trunc('day', now()) + interval '9 hours','ISO372|A');
insert into session_guests(session_id,player_id,amount) values (pg_temp.uid(51),pg_temp.uid(33),20);
insert into own_visits(session_id,player_id,amount) values (pg_temp.uid(51),pg_temp.uid(31),15);
-- Отмена записи клуба А (61).
insert into booking_cancellations(id,club_id,kind,session_id,player_id,starts_at,amount,status)
  values (pg_temp.uid(61),pg_temp.uid(1),'extra',gen_random_uuid(),pg_temp.uid(31),'2099-03-03 10:00',0,'awaiting');
-- Платёж А (71); платёж игрока А, записанный админом Б с номером запроса (72).
insert into payments(id,player_id,amount,paid_on,method,recorded_by) values
  (pg_temp.uid(71),pg_temp.uid(31),100,current_date,'Наличные',pg_temp.uid(11));
insert into payments(id,player_id,amount,paid_on,method,recorded_by,request_id) values
  (pg_temp.uid(72),pg_temp.uid(31),50,current_date,'Перевод',pg_temp.uid(12),pg_temp.uid(73));
-- Оплата за услугу клуба А в кассе дня.
insert into service_payments(kind,ref_id,player_id,amount,paid_on,op,method) values ('visit',pg_temp.uid(51),pg_temp.uid(33),20,current_date,'payment','Наличные');
-- Матч А (81).
insert into matches(id,club_id,played_on,team) values (pg_temp.uid(81),pg_temp.uid(1),current_date,'U10');

create temp table foreign_calls(label text, q text, coach boolean) on commit drop;
grant all on foreign_calls to authenticated;
insert into foreign_calls values
  ('гость: добавить',          format('select public.session_guest_add(%L, %L)', pg_temp.uid(51), pg_temp.uid(31)), true),
  ('гость: скидка',            format('select public.session_guest_discount(%L, %L, 10, %L)', pg_temp.uid(51), pg_temp.uid(33), 'тест'), false),
  ('гость: убрать',            format('select public.session_guest_remove(%L, %L)', pg_temp.uid(51), pg_temp.uid(33)), true),
  ('гость: оплата',            format('select public.session_guest_set_paid(%L, %L, true, %L, 20, current_date)', pg_temp.uid(51), pg_temp.uid(33), 'Наличные'), true),
  ('визит: оплата',            format('select public.own_visit_set_paid(%L, %L, true, %L, 15, current_date)', pg_temp.uid(51), pg_temp.uid(31), 'Наличные'), true),
  ('открыть тренировку',       format('select public.open_session(%L, current_date)', pg_temp.uid(21)), true),
  ('открыть особую тренировку', format('select public.open_session_special(%L, current_date, %L, %L)', pg_temp.uid(21), '12:00', 'unscheduled'), true),
  ('отмена: оставить',         format('select public.booking_cancel_keep(%L, %L)', pg_temp.uid(61), 'тест'), false),
  ('отмена: вернуть',          format('select public.booking_cancel_refund(%L, %L, current_date, %L)', pg_temp.uid(61), 'Наличные', 'тест'), false),
  ('скидки взноса матча',      format('select * from public.fee_discounts(%L, %L)', 'match', pg_temp.uid(81)), false);

-- О2, О5–О7: администратор клуба Б.
select pg_temp.login(12);
select throws_ok(q, '42501', null, 'админ Б: '||label||' — клуб А закрыт') from foreign_calls order by label;
select throws_ok(format('select public.payment_set_method(%L, %L, %L)', pg_temp.uid(71), 'Перевод', 'Наличные'), 'P0002', null, 'О2: способ оплаты чужого платежа не меняется (0410)');
select is(public.payment_intake_receipt(pg_temp.uid(73), pg_temp.uid(31), 50, current_date, 'Перевод', null, null), null::uuid,
  'О2: повтор запроса находится только у игрока своего клуба');
-- О1: абонементы и долги без игроков А.
select is((select count(*)::int from public.debtors(date_trunc('month', current_date)::date) x where x.player_id in (pg_temp.uid(31), pg_temp.uid(33))), 0, 'О1: в должниках Б нет игроков А');
select lives_ok($$select public.create_subscription_month(date_trunc('month', current_date)::date)$$, 'О1: админ Б создаёт абонементы месяца');
-- О4: касса без данных А.
select is((select count(*)::int from public.cash_find_players('Игрок')), 1, 'О4: поиск в кассе Б находит только игрока Б');
select ok(public.cash_report(current_date, current_date)::text !~ 'Игрок А', 'О4: отчёт кассы Б без платежей А');
select ok(public.cash_day_service(current_date)::text !~ 'Игрок А', 'О4: касса дня Б без услуг А');
-- О3: реквизиты Б в клубе Б.
select lives_ok($$select public.payment_info_save(
  '[{"label":"Beneficiary’s Bank","value":"Банк Б"},{"label":"Bank Code","value":"B"},{"label":"Beneficiary’s IBAN","value":"GE00B"},{"label":"Name of Beneficiary","value":"Клуб Б"}]'::jsonb,
  '[{"title":"Правило","items":["Платить вовремя"]}]'::jsonb)$$, 'О3: админ Б сохраняет реквизиты');
select pg_temp.logout();
select is((select count(*)::int from subscriptions where player_id in (pg_temp.uid(31), pg_temp.uid(33))), 0, 'О1: абонементы игрокам А не созданы');
select is((select count(*)::int from subscriptions where player_id = pg_temp.uid(32)), 1, 'О1: абонемент игроку Б создан');
select is((select club_id from payment_info where details::text ~ 'Банк Б'), pg_temp.uid(2), 'О3: реквизиты Б записаны в клуб Б');
select is((select count(*)::int from payment_info where club_id = pg_temp.uid(1)), 0, 'О3: реквизиты клуба А не тронуты');

-- Тренер клуба Б (функции, открытые тренерам).
select pg_temp.login(14);
select throws_ok(q, '42501', null, 'тренер Б: '||label||' — клуб А закрыт') from foreign_calls where coach order by label;
select pg_temp.logout();

-- Данные клуба А не изменились.
select is((select method from payments where id = pg_temp.uid(71)), 'Наличные', 'способ оплаты А прежний');
select ok((select not paid and amount = 20 from session_guests where session_id = pg_temp.uid(51) and player_id = pg_temp.uid(33)), 'гость А не оплачен, сумма прежняя');
select is((select count(*)::int from session_guests where session_id = pg_temp.uid(51)), 1, 'гости тренировки А прежние');
select ok((select not paid from own_visits where session_id = pg_temp.uid(51)), 'визит А не оплачен');
select is((select status from booking_cancellations where id = pg_temp.uid(61)), 'awaiting', 'отмена А не решена');
select is((select count(*)::int from sessions where group_id = pg_temp.uid(21)), 1, 'новых тренировок А не открыто');

-- О8: свой клуб работает.
select pg_temp.login(11);
select is((select count(*)::int from public.cash_find_players('Игрок')), 2, 'админ А: поиск в кассе находит своих игроков');
select ok(public.cash_report(current_date, current_date)::text ~ 'Игрок А', 'админ А: свои платежи в отчёте кассы');
select ok(public.cash_day_service(current_date)::text ~ 'Игрок А2', 'админ А: своя услуга в кассе дня');
select lives_ok(format('select public.session_guest_discount(%L, %L, 10, %L)', pg_temp.uid(51), pg_temp.uid(33), 'тест'), 'админ А: скидка гостю своей тренировки');
select lives_ok(format('select public.payment_set_method(%L, %L, %L)', pg_temp.uid(71), 'Перевод', 'Наличные'), 'админ А: меняет способ своего платежа');
select lives_ok(format('select public.booking_cancel_keep(%L, %L)', pg_temp.uid(61), 'тест'), 'админ А: решает свою отмену');
select lives_ok(format('select * from public.fee_discounts(%L, %L)', 'match', pg_temp.uid(81)), 'админ А: скидки своего матча');
select pg_temp.logout();
select pg_temp.login(13);
select lives_ok(format('select public.own_visit_set_paid(%L, %L, true, %L, 15, current_date)', pg_temp.uid(51), pg_temp.uid(31), 'Наличные'), 'тренер А: отмечает оплату визита своей тренировки');
select pg_temp.logout();

select * from finish();
rollback;
