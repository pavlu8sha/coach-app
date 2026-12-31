-- pgTAP: клуб у существующих пользователей, поиск ребёнка для привязки, фото клуба по клубам
-- (#1236 этап 3и, docs/CLUB_ISOLATION_SINGLE_CLUB_ACCEPTANCE.md, Е1–Е4). Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13740000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); родитель Б (16); пользователь без клуба (17).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1374011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1374012,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(16),1374016,pg_temp.uid(2),false,'Родитель Б');
insert into users(id,telegram_id,is_admin,display_name) values (pg_temp.uid(17),1374017,false,'Без клуба');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10'), (pg_temp.uid(22),pg_temp.uid(2),'U10');
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Зурабов Лука',pg_temp.uid(21),'active'), (pg_temp.uid(32),pg_temp.uid(2),'Зурабов Нико',pg_temp.uid(22),'active');

-- Е1: при нескольких клубах заполнение пользователей ничего не меняет.
select is(public.users_fill_single_club(), 0, 'Е1: при нескольких клубах пользователи не меняются');
select ok((select club_id is null from users where id = pg_temp.uid(17)), 'Е1: пользователь без клуба остался без клуба');
select ok(not has_function_privilege('authenticated', 'public.users_fill_single_club()', 'execute')
  and not has_function_privilege('anon', 'public.users_fill_single_club()', 'execute'), 'Е1: заполнение недоступно приложению');

-- Е2: поиск ребёнка — только свой клуб.
select pg_temp.login(16);
select is((select string_agg(full_name, ',') from public.search_players_for_link('Зурабов')), 'Зурабов Нико', 'Е2: родитель Б находит только ребёнка клуба Б');
select pg_temp.logout();
select pg_temp.login(17);
select is((select count(*)::int from public.search_players_for_link('Зурабов')), 0, 'Е2: без клуба поиск пустой, не первый клуб базы');
select pg_temp.logout();

-- Е3: фото клуба по клубам.
select pg_temp.login(11);
select lives_ok($$select public.club_photo_set('hero', 'data:image/jpeg;base64,QQ==')$$, 'Е3: админ А ставит фото');
select pg_temp.logout();
select pg_temp.login(12);
select is((select count(*)::int from club_photos where key = 'hero'), 0, 'Е3: админ Б не видит фото клуба А');
select lives_ok($$select public.club_photo_set('hero', 'data:image/jpeg;base64,Qg==')$$, 'Е3: админ Б ставит своё фото с тем же ключом');
select lives_ok($$select public.club_photo_clear('hero')$$, 'Е3: админ Б убирает своё фото');
select throws_ok(format($$insert into club_photos(club_id, key, data) values (%L, 'side', 'data:image/jpeg;base64,QQ==')$$, pg_temp.uid(1)), '42501', null,
  'Е3: прямая запись в фото чужого клуба закрыта');
select pg_temp.logout();
select is((select data from club_photos where club_id = pg_temp.uid(1) and key = 'hero'), 'data:image/jpeg;base64,QQ==', 'Е3: фото клуба А не затёрто и не удалено');
select is((select count(*)::int from club_photos where club_id = pg_temp.uid(2)), 0, 'Е3: фото клуба Б удалено своим админом');
select pg_temp.login(11);
select is((select data from club_photos where key = 'hero'), 'data:image/jpeg;base64,QQ==', 'Е4: админ А видит своё фото');
select lives_ok($$select public.club_photo_clear('hero')$$, 'Е4: админ А убирает своё фото');
select pg_temp.logout();
select is((select count(*)::int from club_photos where club_id = pg_temp.uid(1) and key = 'hero'), 0, 'Е4: фото клуба А удалено');

select * from finish();
rollback;
