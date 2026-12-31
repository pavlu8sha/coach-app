-- pgTAP: цвет клуба (0385, docs/CLUB_THEME_ACCEPTANCE.md Ц11, Ц13–Ц15).
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.uid(n int) returns uuid language sql as $$
 select ('03850000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
insert into clubs(id,name) values (pg_temp.uid(1),'A'),(pg_temp.uid(2),'B');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),38511,pg_temp.uid(1),true,'Admin A'),(pg_temp.uid(12),38512,pg_temp.uid(2),true,'Admin B'),
  (pg_temp.uid(13),38513,pg_temp.uid(1),false,'Parent A'),(pg_temp.uid(14),38514,pg_temp.uid(2),false,'Parent B'),
  (pg_temp.uid(15),38515,null,false,'No club');

select ok(not has_function_privilege('anon','public.club_brand_color()','execute'),'гость без входа цвет не читает');
select ok(has_function_privilege('authenticated','public.club_brand_color()','execute'),'вошедший читает цвет');
select ok(not has_function_privilege('authenticated','public.club_setting_history_key(text)','execute'),'служебная функция закрыта');

select pg_temp.login(11);
select is(club_brand_color(),null,'Ц1: цвет не задан — null');
select lives_ok($$select club_setting_write(pg_temp.uid(1),'brand.color','','#c8102e')$$,'администратор меняет цвет своего клуба');
select is(club_brand_color(),'#c8102e','администратор видит новый цвет');
select throws_ok($$select club_setting_write(pg_temp.uid(2),'brand.color','','#00843d')$$,'42501',null,'цвет чужого клуба не меняется');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'brand.color','U7','#00843d')$$,'42501',null,'цвет только общий, без команды');
select throws_ok(format($$select club_setting_write(pg_temp.uid(1),'brand.color','',%L)$$,v),'23514',null,'неверный код не принят: '||v)
  from unnest(array['','red','#fff','#C8102E','#c8102e;','#c8102g',' #c8102e',E'#c8102e\n']) v;
select is(club_brand_color(),'#c8102e','после отказов цвет прежний');
select ok(exists(select from club_setting_history(pg_temp.uid(1)) where after->>'key'='brand.color' and after->>'value'='#c8102e' and author='Admin A'),
  'Ц13: изменение в журнале с автором');

select pg_temp.login(13);
select is(club_brand_color(),'#c8102e','родитель видит цвет своего клуба');
select is_empty($$select from club_settings where key='brand.color'$$,'таблица настроек родителю закрыта');
select throws_ok($$select club_setting_write(pg_temp.uid(1),'brand.color','','#00843d')$$,'42501',null,'родитель цвет не меняет');
select throws_ok($$insert into club_settings(club_id,key,scope,value) values(pg_temp.uid(1),'brand.color','','#00843d')$$,'42501',null,'прямая запись родителя закрыта');
update club_settings set value='#00843d' where key='brand.color';
select is(club_brand_color(),'#c8102e','прямой UPDATE родителя ничего не меняет');

select pg_temp.login(14);
select is(club_brand_color(),null,'Ц15: цвет клуба A не виден клубу B');
select pg_temp.login(15);
select is(club_brand_color(),null,'без клуба цвета нет (клубов несколько)');
select pg_temp.login(12);
select club_setting_write(pg_temp.uid(2),'brand.color','','#ffd100');
select is(club_brand_color(),'#ffd100','у клуба B свой цвет');
select pg_temp.login(11);
select is(club_brand_color(),'#c8102e','цвет клуба A не затронут');
select club_setting_write(pg_temp.uid(1),'brand.color','',null);
select is(club_brand_color(),null,'сброс возвращает стандартный');
reset role;
select * from finish();
rollback;
