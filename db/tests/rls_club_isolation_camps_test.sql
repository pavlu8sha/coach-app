-- pgTAP: функции сборов сверяют клуб сбора (#1236 этап 3в, docs/CLUB_ISOLATION_CAMPS_ACCEPTANCE.md, С1–С6).
-- Администратор клуба Б получает 42501 на сборе клуба А; свой клуб работает. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13680000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); родитель 15 (А, автор заявки).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin) values
  (pg_temp.uid(11),1368011,pg_temp.uid(1),true), (pg_temp.uid(12),1368012,pg_temp.uid(2),true),
  (pg_temp.uid(15),1368015,pg_temp.uid(1),false);
insert into players(id,club_id,full_name,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',  'active'), (pg_temp.uid(33),pg_temp.uid(1),'Игрок А2','active'),
  (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б','active');
-- Сбор клуба А (41) с тарифом 51, участником-игроком 61, гостем 62, платежом 81, заявкой 91, документом 95, рассылкой 97.
insert into camps(id,club_id,name,starts_on,ends_on,booking_fee,capacity,active) values
  (pg_temp.uid(41),pg_temp.uid(1),'Сбор А','2099-07-01','2099-07-10',100,10,true),
  (pg_temp.uid(42),pg_temp.uid(2),'Сбор Б','2099-07-01','2099-07-10',100,10,true);
insert into camp_tariffs(id,camp_id,name,price) values (pg_temp.uid(51),pg_temp.uid(41),'Футболист',1000), (pg_temp.uid(52),pg_temp.uid(42),'Футболист',1000);
insert into camp_participants(id,camp_id,player_id,tariff_id,amount,status) values
  (pg_temp.uid(61),pg_temp.uid(41),pg_temp.uid(31),pg_temp.uid(51),1000,'registered');
insert into camp_participants(id,camp_id,guest_name,tariff_id,amount,status) values
  (pg_temp.uid(62),pg_temp.uid(41),'Гость А',pg_temp.uid(51),1000,'registered');
insert into camp_payments(id,camp_id,participant_id,player_id,amount,paid_on,kind,method) values
  (pg_temp.uid(81),pg_temp.uid(41),pg_temp.uid(61),pg_temp.uid(31),300,'2026-12-01','payment','Наличные');
insert into camp_applications(id,camp_id,owner_user_id,child_name,child_birth,parent_name,parent_phone,tariff_id) values
  (pg_temp.uid(91),pg_temp.uid(41),pg_temp.uid(15),'Ребенок А','2016-01-01','Родитель А','+995555000',pg_temp.uid(51));
insert into camp_documents(id,camp_id,doc_id,version,title,size_bytes,storage_path,status) values
  (pg_temp.uid(95),pg_temp.uid(41),pg_temp.uid(96),1,'Памятка',100,'camps/a/pamyatka.pdf','ready');
insert into camp_broadcasts(id,camp_id,kind,body,recipients) values (pg_temp.uid(97),pg_temp.uid(41),'info','Сбор А: сбор в 9:00',1);

-- С2–С4: администратор клуба Б на сборе клуба А.
select pg_temp.login(12);
create temp table foreign_calls(label text, q text) on commit drop;
insert into foreign_calls values
  ('запись игрока',            format('select public.camp_register(%L, %L, %L, null, null, null)', pg_temp.uid(41), pg_temp.uid(33), pg_temp.uid(51))),
  ('запись гостя',             format('select public.camp_register_guest(%L, %L, null, %L, null, null, null)', pg_temp.uid(41), 'Гость Б', pg_temp.uid(51))),
  ('публичная ссылка',         format('select public.camp_set_public(%L, %L, 5)', pg_temp.uid(41), 'chuzhoy')),
  ('условия отмены',           format('select public.camp_terms_save(%L, %L::jsonb)', pg_temp.uid(41), '[]')),
  ('места',                    format('select public.camp_seats(%L)', pg_temp.uid(41))),
  ('тариф',                    format('select public.camp_tariff_save(%L, %L, 1, true)', pg_temp.uid(41), 'Футболист')),
  ('предпросмотр цены',        format('select public.camp_tariff_reprice_preview(%L, %L, 1)', pg_temp.uid(41), 'Футболист')),
  ('загрузка документа',       format('select public.camp_document_begin(%L, %L, 100, null)', pg_temp.uid(41), 'Чужой')),
  ('документы (админ)',        format('select * from public.camp_document_admin_list(%L)', pg_temp.uid(41))),
  ('документы',                format('select * from public.camp_documents_list(%L)', pg_temp.uid(41))),
  ('рассылка: предпросмотр',   format('select public.camp_broadcast_preview(%L, %L, %L)', pg_temp.uid(41), 'info', 'текст')),
  ('рассылка: отправка',       format('select public.camp_broadcast_send(%L, %L, %L, 1, null)', pg_temp.uid(41), 'info', 'текст')),
  ('рассылка: история',        format('select * from public.camp_broadcast_list(%L)', pg_temp.uid(41))),
  ('рассылка: получатели',     format('select * from public.camp_broadcast_recipients(%L)', pg_temp.uid(97))),
  ('правка участника',         format('select public.camp_update_participant(%L, %L, 1, null, null, null)', pg_temp.uid(61), pg_temp.uid(51))),
  ('правка гостя',             format('select public.camp_update_guest(%L, %L, null)', pg_temp.uid(62), 'Гость Х')),
  ('оплата',                   format('select public.camp_pay(%L, 10, %L, current_date, %L, null)', pg_temp.uid(61), 'payment', 'Наличные')),
  ('оплата с ключом',          format('select public.camp_pay(%L, 10, %L, current_date, %L, null, gen_random_uuid())', pg_temp.uid(61), 'payment', 'Наличные')),
  ('возврат',                  format('select public.camp_refund(%L, 10, current_date, null, gen_random_uuid(), %L)', pg_temp.uid(61), 'Наличные')),
  ('отмена оплаты',            format('select public.camp_cancel_payment(%L)', pg_temp.uid(81))),
  ('решение по заявке',        format('select public.camp_application_decide(%L, false, %L)', pg_temp.uid(91), 'нет')),
  ('замена участника',         format('select public.camp_replace_participant(%L, %L, null)', pg_temp.uid(61), pg_temp.uid(62))),
  ('путь документа',           format('select public.camp_document_path(%L)', pg_temp.uid(95))),
  ('удаление документа',       format('select public.camp_document_remove(%L)', pg_temp.uid(95))),
  ('правка сбора',             format('select public.camp_save(%L, %L, null, %L, %L, 0, null, null, true)', pg_temp.uid(41), 'Чужое имя', '2099-07-01', '2099-07-10'));
select throws_ok(q, '42501', null, 'админ Б: '||label||' — сбор клуба А закрыт') from foreign_calls order by label;

-- С4: новый сбор администратора Б создаётся в клубе Б.
select lives_ok(format('select public.camp_save(null, %L, null, %L, %L, 0, null, null, true)', 'Новый сбор Б', '2099-08-01', '2099-08-05'), 'админ Б: создаёт сбор');
select pg_temp.logout();
select is((select club_id from camps where name = 'Новый сбор Б'), pg_temp.uid(2), 'С4: новый сбор Б в клубе Б, не в первом клубе базы');

-- Данные клуба А не изменились.
select is((select count(*)::int from camp_participants where camp_id = pg_temp.uid(41)), 2, 'участники сбора А прежние');
select is((select count(*)::int from camp_payments where camp_id = pg_temp.uid(41)), 1, 'платежи сбора А прежние');
select is((select name from camps where id = pg_temp.uid(41)), 'Сбор А', 'название сбора А прежнее');
select is((select price from camp_tariffs where id = pg_temp.uid(51)), 1000::numeric, 'тариф сбора А прежний');
select is((select status from camp_applications where id = pg_temp.uid(91)), 'new', 'заявка сбора А не решена');
select ok((select removed_at is null from camp_documents where id = pg_temp.uid(95)), 'документ сбора А не удалён');
select is((select slug from camps where id = pg_temp.uid(41)), null, 'публичная ссылка сбора А не задана');

-- С5: свой клуб работает.
select pg_temp.login(11);
select lives_ok(format('select public.camp_seats(%L)', pg_temp.uid(41)), 'админ А: места своего сбора');
select is((select count(*)::int from public.camp_document_admin_list(pg_temp.uid(41))), 1, 'админ А: документы своего сбора');
select is(public.camp_document_path(pg_temp.uid(95)), 'camps/a/pamyatka.pdf', 'админ А: путь документа своего сбора');
select lives_ok(format('select public.camp_pay(%L, 10, %L, current_date, %L, null)', pg_temp.uid(61), 'payment', 'Наличные'), 'админ А: оплата своего участника');
select lives_ok(format('select public.camp_save(%L, %L, null, %L, %L, 100, null, null, true)', pg_temp.uid(41), 'Сбор А', '2099-07-01', '2099-07-10'), 'админ А: правка своего сбора');
select lives_ok(format('select public.camp_register(%L, %L, %L, null, null, null)', pg_temp.uid(41), pg_temp.uid(33), pg_temp.uid(51)), 'админ А: запись своего игрока');
select pg_temp.logout();

-- С6: страж — функции сборов с проверкой администратора сверяют клуб.
select is(
  (select coalesce(string_agg(p.proname, ' ' order by p.proname), '') from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname like 'camp%' and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')
      and p.prosrc ~* '(camp_assert_admin|is_admin\s*\(|is_location_admin)'
      and p.prosrc !~* '(camp_assert_club|is_admin_of|my_club)'),
  '', 'С6: каждая функция сборов с проверкой администратора сверяет клуб');

select * from finish();
rollback;
