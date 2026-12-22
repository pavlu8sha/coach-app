-- pgTAP: функции экипировки сверяют клуб заказа или игрока (#1236 этап 3г, docs/CLUB_ISOLATION_EQUIPMENT_ACCEPTANCE.md, Э1–Э7).
-- Администратор клуба Б получает 42501 на заказе клуба А; свой клуб работает. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13690000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); игроки 31, 33 (А).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1369011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1369012,pg_temp.uid(2),true,'Админ Б');
insert into players(id,club_id,full_name,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А','active'), (pg_temp.uid(33),pg_temp.uid(1),'Игрок А2','active');
insert into equipment_catalog(club_id,kit,price,valid_from) values
  (pg_temp.uid(1),'Форма',300,'2026-09-01'), (pg_temp.uid(2),'Форма',500,'2026-09-01');

-- Заказ клуба А с оплатой — от имени администратора А.
create temp table ids(k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;
select pg_temp.login(11);
insert into ids select 'o', public.eq_create_order(pg_temp.uid(31), '[{"kit":"Форма","size":"128"}]'::jsonb, null, '7', false, 'Исани', 300);
select public.eq_add_payment((select id from ids where k = 'o'), 40, '2026-12-01', 'Наличные');
select pg_temp.logout();
insert into ids select 'l', id from equipment_order_lines where order_id = (select id from ids where k = 'o');
insert into ids select 'pay', id from service_payments where kind = 'equipment' and ref_id = (select id from ids where k = 'o') and op = 'payment';
create temp table snap on commit drop as select status, ordered_on, cancelled_at from equipment_orders where id = (select id from ids where k = 'o');

-- Э2–Э4: администратор клуба Б на заказе и игроке клуба А.
create temp table foreign_calls(label text, q text) on commit drop;
grant all on foreign_calls to authenticated;
insert into foreign_calls
select x.label, format(x.q, (select id from ids where k = 'o'), (select id from ids where k = 'l'), (select id from ids where k = 'pay'), pg_temp.uid(31),
                        '9', 'Исани', 'Форма', 'accepted', 'причина', 'Наличные', '140', '[{"kit":"Форма"}]', 'manual')
from (values
  ('правка заказа',        'select public.eq_edit_order(%1$L, null, %5$L, false, %6$L, 300)'),
  ('выдача',               'select public.eq_set_issued(%1$L, %7$L, true)'),
  ('удаление заказа',      'select public.eq_delete_order(%1$L)'),
  ('статус заказа',        'select public.eq_set_order_status(%1$L, %8$L)'),
  ('дата заказа',          'select public.eq_set_order_date(%1$L, current_date)'),
  ('отмена заказа',        'select public.eq_cancel_order(%1$L, %9$L)'),
  ('оплата',               'select public.eq_add_payment(%1$L, 10, current_date, %10$L)'),
  ('возврат',              'select public.eq_refund(%1$L, 10, current_date, %10$L, %9$L, gen_random_uuid())'),
  ('сброс скидки',         'select public.eq_forfeit_reset(%1$L, %9$L)'),
  ('предпросмотр восстановления', 'select public.eq_restore_preview(%1$L)'),
  ('восстановление',       'select public.eq_restore_order(%1$L, %9$L, null)'),
  ('новая строка',         'select public.eq_add_line(%1$L, %7$L, %11$L, 1)'),
  ('правка строки',        'select public.eq_edit_line(%2$L, %11$L, 2)'),
  ('удаление строки',      'select public.eq_delete_line(%2$L)'),
  ('сторно оплаты',        'select public.eq_reverse_payment(%3$L, %9$L, gen_random_uuid())'),
  ('новый заказ игроку А', 'select public.eq_create_order(%4$L, %12$L::jsonb, null, null, false, null, null)'),
  ('комплект: предпросмотр', 'select public.eq_bundle_preview(%4$L)'),
  ('комплект: пересчёт',   'select public.eq_bundle_recalc(%4$L, %13$L, null)')
) x(label, q);

select pg_temp.login(12);
select throws_ok(q, '42501', null, 'админ Б: '||label||' — заказ клуба А закрыт') from foreign_calls order by label;
-- Э5: цена администратора Б — в каталог Б.
select lives_ok($$select public.eq_catalog_save('Форма', 550, '2026-12-01')$$, 'админ Б: цена в своём каталоге');
select pg_temp.logout();
select is((select price from equipment_catalog where club_id = pg_temp.uid(2) and kit = 'Форма' and valid_from = '2026-12-01'), 550::numeric, 'Э5: цена Б в каталоге клуба Б');
select is((select count(*)::int from equipment_catalog where club_id = pg_temp.uid(1) and valid_from = '2026-12-01'), 0, 'Э5: каталог клуба А не тронут');

-- Данные клуба А не изменились.
select is((select status from equipment_orders where id = (select id from ids where k = 'o')), (select status from snap), 'заказ А в прежнем статусе (не отменён, не принят чужим)');
select ok((select cancelled_at is null from equipment_orders where id = (select id from ids where k = 'o')), 'заказ А не отменён');
select is((select paid from equipment_orders where id = (select id from ids where k = 'o')), 40::numeric, 'оплачено по заказу А прежнее');
select is((select count(*)::int from equipment_order_lines where order_id = (select id from ids where k = 'o')), 1, 'строки заказа А прежние');
select is((select quantity from equipment_order_lines where id = (select id from ids where k = 'l')), 1, 'количество в строке А прежнее');
select is((select count(*)::int from equipment_orders where player_id in (pg_temp.uid(31), pg_temp.uid(33))), 1, 'новых заказов игрокам А нет');

-- Э6: свой клуб работает.
select pg_temp.login(11);
select lives_ok(format('select public.eq_add_payment(%L, 10, current_date, %L)', (select id from ids where k = 'o'), 'Наличные'), 'админ А: оплата своего заказа');
select lives_ok(format('select public.eq_edit_line(%L, %L, 2)', (select id from ids where k = 'l'), '140'), 'админ А: правка своей строки');
select lives_ok(format('select public.eq_set_order_date(%L, current_date)', (select id from ids where k = 'o')), 'админ А: дата своего заказа');
select lives_ok($$select public.eq_catalog_save('Форма', 320, '2026-12-01')$$, 'админ А: цена в своём каталоге');
select pg_temp.logout();
select is((select price from equipment_catalog where club_id = pg_temp.uid(1) and kit = 'Форма' and valid_from = '2026-12-01'), 320::numeric, 'Э5: цена А в каталоге клуба А');

-- Э7: страж.
select is(
  (select coalesce(string_agg(p.proname, ' ' order by p.proname), '') from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname like 'eq\_%' and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')
      and p.prosrc ~* '(eq_assert_admin|is_admin\s*\()'
      and p.prosrc !~* '(assert_my_club|my_club|club_event_current_club|is_admin_of)'
      and p.prosrc !~* '^\s*select\s+public\.eq_|^\s*select\s+eq_'),
  '', 'Э7: каждая функция экипировки с проверкой администратора сверяет клуб');

select * from finish();
rollback;
