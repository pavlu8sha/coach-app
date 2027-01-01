-- pgTAP: цвет выбранного клуба из кабинета владельца приложения (#1643, миграция 0485, docs/acceptance/app-club-color-0485.md).
begin;
create extension if not exists pgtap;
select no_plan();
-- 0488 (#1647) закрыла вызов этих функций. Сначала проверяется, что они закрыты, затем право возвращается внутри теста: поведение 0485 должно остаться верным на случай отката.
select ok(not has_function_privilege(r, f, 'execute'), '0488: '||r||' не вызывает '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.app_club_colors(uuid)','public.app_club_color_set(uuid,text,bigint)']) f;
grant execute on function public.app_club_colors(uuid), public.app_club_color_set(uuid,text,bigint) to authenticated;

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04850000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.color(n int) returns text language sql as $$ select app_club_colors(pg_temp.uid(n))->0->>'color' $$;
create function pg_temp.rev(n int) returns bigint language sql as $$ select (app_club_colors(pg_temp.uid(n))->0->>'revision')::bigint $$;
create function pg_temp.set_(n int, c text, r bigint) returns jsonb language sql as $$ select app_club_color_set(pg_temp.uid(n), c, r) $$;

-- 1 и 2: два вымышленных клуба. 11 админ и владелец клуба 1, 12 владелец приложения (админ клуба 1), 13 родитель, 14 админ и владелец клуба 2, 15 владелец приложения без клуба, 16 тренер
insert into clubs(id,name) values (pg_temp.uid(1),'Первый 0485'),(pg_temp.uid(2),'Второй 0485'),(pg_temp.uid(3),'Без паспорта 0485');
insert into club_profile(club_id,title,bot_username,invite_code,time_zone) values (pg_temp.uid(1),'Первый','a_485','a-485','Asia/Tbilisi'),(pg_temp.uid(2),'Второй','b_485','b-485','Asia/Almaty');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),48511,pg_temp.uid(1),true,'Админ А'),(pg_temp.uid(12),48512,pg_temp.uid(1),true,'Платформа'),(pg_temp.uid(13),48513,pg_temp.uid(1),false,'Родитель А'),
  (pg_temp.uid(14),48514,pg_temp.uid(2),true,'Админ Б'),(pg_temp.uid(15),48515,null,false,'Платформа без клуба'),(pg_temp.uid(16),48516,pg_temp.uid(2),false,'Тренер Б');
insert into owner_private.grants(user_id,role,club_id) values (pg_temp.uid(11),'owner',pg_temp.uid(1)),(pg_temp.uid(14),'owner',pg_temp.uid(2)),(pg_temp.uid(12),'super_admin',null),(pg_temp.uid(15),'super_admin',null);
insert into club_settings(club_id,key,value) values (pg_temp.uid(1),'matches.guestFee','25'),(pg_temp.uid(2),'matches.guestFee','30');
create temp table was as select club_id, key, scope, value, updated_at, changed_at from club_settings where key <> 'brand.color';
create temp table who as select id, club_id, is_admin from users;

-- П: права
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', 'П1: '||r||' '||f)
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['public.app_club_colors(uuid)','public.app_club_color_set(uuid,text,bigint)']) f;
select ok(not has_function_privilege(r, 'public.club_color_revision(uuid)', 'execute'), 'П1: служебная версия закрыта для '||r) from unnest(array['anon','authenticated','service_role']) r;

-- владелец приложения
select pg_temp.login(12);
select is(app_club_colors(pg_temp.uid(2)), jsonb_build_array(jsonb_build_object('club_id',pg_temp.uid(2),'color',null,'revision',0)), '[public.app_club_colors(uuid)] direct');
select ok(app_club_colors() @> jsonb_build_array(jsonb_build_object('club_id',pg_temp.uid(1),'color',null),jsonb_build_object('club_id',pg_temp.uid(2),'color',null)), 'Ч1: список всех клубов');
select is(app_club_color_set(pg_temp.uid(2),'#c8102e',0) - 'revision', jsonb_build_object('club_id',pg_temp.uid(2),'color','#c8102e','changed',true), '[public.app_club_color_set(uuid,text,bigint)] direct');
select is(pg_temp.color(2), '#c8102e', 'З1: цвет выбранного клуба сохранен');
select is(pg_temp.color(1), null, 'З1: у другого клуба цвет прежний');
select is(club_brand_color(), null, 'З1: свой клуб владельца приложения не перекрашен');
select ok(pg_temp.rev(2) > 0 and pg_temp.rev(1) = 0, 'З1: версия выросла только у выбранного клуба');

-- Д: повтор и устаревшее состояние
create temp table r1 as select pg_temp.rev(2) as rev;
grant select on r1 to authenticated;
select is(pg_temp.set_(2,'#c8102e',0), jsonb_build_object('club_id',pg_temp.uid(2),'color','#c8102e','revision',(select rev from r1),'changed',false), 'Д1: повтор с прежней версией ничего не пишет');
select throws_ok($$select pg_temp.set_(2,'#00843d',0)$$, '55000', 'conflict', 'Д2: другой цвет с устаревшей версией');
select throws_ok($$select pg_temp.set_(2,null,0)$$, '55000', 'conflict', 'Д2: сброс с устаревшей версией');
select throws_ok($$select pg_temp.set_(2,'#00843d',(select rev + 1000 from r1))$$, '55000', 'conflict', 'Д2: версия из будущего');
select throws_ok($$select pg_temp.set_(2,'#00843d',null)$$, '22023', 'revision required', 'Д2: без версии');
select is(pg_temp.color(2), '#c8102e', 'Д2: после отказов цвет прежний');

-- Д3: ответ потерян, администратор клуба вернул стандартный цвет; повтор не перезаписывает его решение
select pg_temp.login(14);
select is(club_brand_color(), '#c8102e', 'З2: клуб видит новый цвет');
select club_setting_write(pg_temp.uid(2),'brand.color','',null);
select pg_temp.login(12);
select throws_ok($$select pg_temp.set_(2,'#c8102e',0)$$, '55000', 'conflict', 'Д3: повтор после сброса администратором');
select throws_ok($$select pg_temp.set_(2,'#c8102e',(select rev from r1))$$, '55000', 'conflict', 'Д3: и с версией до сброса');
select is(pg_temp.color(2), null, 'Д3: решение администратора на месте');
-- Д4: А, затем Б, затем снова А: цвет тот же, но версия уже другая
select pg_temp.login(14);
select club_setting_write(pg_temp.uid(2),'brand.color','','#c8102e');
select pg_temp.login(12);
select throws_ok($$select pg_temp.set_(2,'#00843d',(select rev from r1))$$, '55000', 'conflict', 'Д4: возврат к прежнему цвету тоже новая версия');

-- С: сброс
select is(pg_temp.set_(2,null,pg_temp.rev(2)) - 'revision', jsonb_build_object('club_id',pg_temp.uid(2),'color',null,'changed',true), 'С1: сброс к стандартному');
select is((pg_temp.set_(2,null,0)->>'changed')::boolean, false, 'С1: повтор сброса');
select is(pg_temp.set_(2,'#0a4fd0',pg_temp.rev(2))->>'color', '#0a4fd0', 'С1: после сброса цвет задается снова');

-- В: проверка цвета
select throws_ok(format('select pg_temp.set_(2,%L,pg_temp.rev(2))',v), '22023', 'bad color', 'В1: '||replace(quote_literal(v),E'\n','\n'))
  from unnest(array['','red','#fff','#C8102E','#c8102e;','#c8102g',' #c8102e',E'#c8102e\n','c8102e','#c8102eff']) v;
select throws_ok(format('select pg_temp.set_(2,%L,pg_temp.rev(2))',v), '22023', 'color too light', 'В2: '||v) from unnest(array['#ffffff','#f0f0f0','#e6e6e6','#fffde7']) v;
select lives_ok(format('select pg_temp.set_(2,%L,pg_temp.rev(2))',v), 'В2: принят '||v) from unnest(array['#e5e5e5','#ffd100','#000000','#1a1a1a','#6cace4']) v;
select throws_ok('select app_club_color_set(pg_temp.uid(9),''#c8102e'',0)', 'P0002', 'club not found', 'В3: клуба нет');
select throws_ok('select app_club_color_set(null,''#c8102e'',0)', 'P0002', 'club not found', 'В3: клуб не указан');
select throws_ok('select app_club_color_set(pg_temp.uid(3),''#c8102e'',0)', 'P0002', 'club not found', 'В3: клуба нет в списке кабинета');
select throws_ok('select app_club_colors(pg_temp.uid(9))', 'P0002', 'club not found', 'В3: чтение, клуба нет');

-- П2: других прав в чужом клубе не появилось
select throws_ok($$select club_setting_write(pg_temp.uid(2),'brand.color','','#c8102e')$$, '42501', null, 'П2: настройки чужого клуба закрыты');
select throws_ok($$select club_setting_write(pg_temp.uid(2),'matches.guestFee','','1')$$, '42501', null, 'П2: взнос чужого клуба закрыт');
select throws_ok('select club_setting_history(pg_temp.uid(2))', '42501', null, 'П2: журнал чужого клуба закрыт');
select is((select count(*) from club_settings where club_id = pg_temp.uid(2)), 0::bigint, 'П2: таблица настроек чужого клуба закрыта');
select pg_temp.login(15);
select is(pg_temp.set_(1,'#00843d',0)->>'color', '#00843d', 'П1: право не зависит от своего клуба');

-- П3: остальные роли
create function pg_temp.denied(n int, who text) returns setof text language plpgsql as $$
begin
  perform pg_temp.login(n);
  return next throws_ok('select app_club_colors()', '42501', 'forbidden', 'П3: чтение, '||who);
  return next throws_ok('select app_club_colors(pg_temp.uid(1))', '42501', 'forbidden', 'П3: чтение клуба, '||who);
  return next throws_ok('select app_club_color_set(pg_temp.uid(1),''#7a1f2b'',0)', '42501', 'forbidden', 'П3: запись, '||who);
  return next throws_ok('select app_club_color_set(pg_temp.uid(9),''bad'',null)', '42501', 'forbidden', 'П3: отказ раньше проверки данных, '||who);
end $$;
select pg_temp.denied(n, w) from (values (11,'админ и владелец клуба 1'),(13,'родитель'),(16,'тренер'),(99,'неизвестный')) v(n, w);
select pg_temp.login(14);
select throws_ok('select app_club_colors(pg_temp.uid(1))', '42501', 'forbidden', '[public.app_club_colors(uuid)] cross-club');
select throws_ok('select app_club_color_set(pg_temp.uid(1),''#7a1f2b'',0)', '42501', 'forbidden', '[public.app_club_color_set(uuid,text,bigint)] cross-club');
select throws_ok('select app_club_color_set(pg_temp.uid(2),''#7a1f2b'',0)', '42501', 'forbidden', 'П3: и своему клубу только через настройки клуба');
select lives_ok($$select club_setting_write(pg_temp.uid(2),'brand.color','','#6f2c91')$$, 'П4: администратор по-прежнему меняет цвет своего клуба');

-- Ж: журнал
select ok(exists(select from club_setting_history(pg_temp.uid(2)) h where h.action='change' and h.before->>'value'='#6cace4' and h.after->>'value'='#6f2c91' and h.author='Админ Б'), 'Ж1: свое изменение с автором');
select ok(exists(select from club_setting_history(pg_temp.uid(2)) h where h.action='change' and h.before->>'value'='#1a1a1a' and h.after->>'value'='#6cace4' and h.author is null and h.at is not null), 'Ж2: клуб видит изменение платформы без имени');
reset role;
select ok(exists(select from audit_log a join club_settings_private.audit_actor p on p.event_id=a.id where a.entity='club_settings' and a.entity_id=pg_temp.uid(2)
  and a.action='create' and a.after->>'value'='#c8102e' and p.actor_id=pg_temp.uid(12)), 'Ж3: кто, какой клуб и значение записаны');
select is((select count(*) from audit_log a where a.entity='club_settings' and a.entity_id=pg_temp.uid(2) and a.action='reset' and a.after is null and a.before->>'key'='brand.color'), 2::bigint, 'Ж3: сбросы записаны, повтор сброса нет');
select is((select updated_at from club_settings where club_id=pg_temp.uid(1) and key='brand.color'), (now() at time zone 'Asia/Tbilisi')::date, 'Ж4: день по времени клуба');
select is_empty($$(select * from was except select club_id,key,scope,value,updated_at,changed_at from club_settings) union all (select club_id,key,scope,value,updated_at,changed_at from club_settings where key<>'brand.color' except select * from was)$$, 'З3: остальные настройки обоих клубов прежние');
select is_empty($$select * from who except select id,club_id,is_admin from users$$, 'П2: клуб и роли людей прежние');

-- П5: отзыв права
update owner_private.grants set revoked_at = now(), revoked_by = 'test' where role = 'super_admin' and user_id = pg_temp.uid(12);
select pg_temp.denied(12,'право отозвано');
select pg_temp.login(15);
select lives_ok('select app_club_colors()', 'П5: у другого владельца приложения право осталось');
-- Без входа
reset role;
set local role anon;
select throws_ok('select app_club_colors()', '42501', null, 'П3: гость читает');
select throws_ok('select app_club_color_set(pg_temp.uid(1),null,0)', '42501', null, 'П3: гость пишет');
reset role;
select * from finish();
rollback;
