-- pgTAP: цвет клуба на публичной карточке игрока (0394, docs/CLUB_THEME_ACCEPTANCE.md Ц22).
-- Функция пересоздаётся при привилегиях по умолчанию Supabase: лишние права обязаны сняться самой миграцией.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists public.public_card_color(text);
\i db/migrations/0394_public_card_color.sql

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('03940000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.guest() returns void language plpgsql as $$
begin
  perform set_config('role','anon',true);
  perform set_config('request.jwt.claims','{}',true);
end $$;
insert into clubs(id,name) values (pg_temp.uid(1),'A'),(pg_temp.uid(2),'B');
insert into groups(id,club_id,name) values (pg_temp.uid(3),pg_temp.uid(1),'U10-A'),(pg_temp.uid(4),pg_temp.uid(2),'U10-A');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),39411,pg_temp.uid(1),false,'Parent A'),(pg_temp.uid(12),39412,pg_temp.uid(2),false,'Parent B');
insert into players(id,club_id,group_id,full_name) values
  (pg_temp.uid(21),pg_temp.uid(1),pg_temp.uid(3),'Синтетик Альфа'),(pg_temp.uid(22),pg_temp.uid(2),pg_temp.uid(4),'Синтетик Бета');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values
  (pg_temp.uid(21),pg_temp.uid(11),'lawyer-2026-11-v1',now()),(pg_temp.uid(22),pg_temp.uid(12),'lawyer-2026-11-v1',now());
insert into club_settings(club_id,key,scope,value) values (pg_temp.uid(1),'brand.color','','#c8102e');

select ok(has_function_privilege('anon','public.public_card_color(text)','execute'),'гость без входа читает цвет');
select ok(has_function_privilege('authenticated','public.public_card_color(text)','execute'),'вошедший читает цвет');
select ok(not has_function_privilege('service_role','public.public_card_color(text)','execute'),'лишнее право из привилегий по умолчанию снято');
select ok((select prosecdef and proconfig=array['search_path=""'] from pg_proc where oid=to_regprocedure('public.public_card_color(text)')),'путь поиска закрыт');

select pg_temp.login(11);
select set_config('cc.a',player_card_link_create(pg_temp.uid(21),'{"group":true}'),true);
select pg_temp.login(12);
select set_config('cc.b',player_card_link_create(pg_temp.uid(22),'{"group":true}'),true);
select pg_temp.guest();
-- Ц22: свой цвет клуба игрока; клуб без цвета даёт null, цвет чужого клуба не подставляется. Метки direct и cross-club: docs/DB_CONTRACTS.md.
select isnt(public_player_card(current_setting('cc.a')),null,'ссылка A открывается');
select is(public_card_color(current_setting('cc.a')),'#c8102e','[public.public_card_color(text)] direct');
select isnt(public_player_card(current_setting('cc.b')),null,'ссылка B открывается');
select is(public_card_color(current_setting('cc.b')),null,'[public.public_card_color(text)] cross-club');
select is(public_card_color(v),null,'неизвестная ссылка: null') from unnest(array['','abc',repeat('0',64),null]) v;
select throws_ok($$select value from club_settings$$,'42501',null,'таблица настроек гостю закрыта');

reset role;
update players set status='inactive' where id=pg_temp.uid(21);
select pg_temp.guest();
select is(public_card_color(current_setting('cc.a')),null,'неактивный игрок: цвета нет, как и карточки');
reset role;
update players set status='active' where id=pg_temp.uid(21);
select pg_temp.guest();
select is(public_card_color(current_setting('cc.a')),'#c8102e','снова активен: цвет вернулся');
select pg_temp.login(11);
select player_card_link_revoke(pg_temp.uid(21));
select pg_temp.guest();
select is(public_card_color(current_setting('cc.a')),null,'отключённая ссылка: null');
reset role;
select * from finish();
rollback;
