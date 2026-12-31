-- pgTAP: владелец сам создает клуб по одноразовой ссылке (#1236, миграция 0446, docs/CLUB_SELF_CREATE_ACCEPTANCE.md).
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04460000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create temp table tok (k text primary key, t text, id uuid);
grant all on tok to authenticated, service_role;

insert into clubs(id,name) values (pg_temp.uid(1),'Kickstart 0446'),(pg_temp.uid(2),'Другой 0446');
update club_profile set bot_username = 'other_bot_446', invite_code = 'old-'||md5(club_id::text);
insert into club_profile(club_id,title,bot_username,invite_code)
  select id, name, 'other_bot_446', 'old-'||md5(id::text) from clubs c where id <> pg_temp.uid(1) and not exists (select 1 from club_profile p where p.club_id = c.id);
insert into club_profile(club_id,title,bot_username) values (pg_temp.uid(1),'FC KICKSTART','kicksapp');
update users set club_id = pg_temp.uid(1) where club_id is null;
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),44611,pg_temp.uid(1),true,'Владелец К'),(pg_temp.uid(12),44612,pg_temp.uid(1),true,'Админ К'),
  (pg_temp.uid(13),44613,pg_temp.uid(1),false,'Родитель К'),(pg_temp.uid(14),44614,pg_temp.uid(2),true,'Владелец Б');
-- super_admin: с 0450 ссылки выдает владелец приложения, до нее владелец клуба Kickstart; тест верен в обоих состояниях
insert into owner_private.grants(user_id,role,club_id) values (pg_temp.uid(11),'owner',pg_temp.uid(1)),(pg_temp.uid(14),'owner',pg_temp.uid(2)),(pg_temp.uid(11),'super_admin',null);
insert into rules(club_id,code,version,points,explanation,active_from) values (pg_temp.uid(1),'attendance_present',1,1,'Тренировка',date '2026-01-01');
insert into points_rule_versions(club_id,effective_from,params) select pg_temp.uid(1), date '2026-12-01', '{"training":{"group":1}}'::jsonb;

-- права на функции и таблицу
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', 'П1: '||r||' '||f)
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['public.club_invite_create(text)','public.club_invite_list()','public.club_invite_revoke(uuid)']) f;
select is(has_function_privilege(r, f, 'execute'), r = 'service_role', 'К7: '||r||' '||f)
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['public.club_invite_ok(text)','public.club_self_create(text,text,uuid,bigint,text,jsonb)']) f;
select ok(not has_table_privilege(r, 'owner_private.club_invites', 'select'), 'П2: таблица закрыта для '||r) from unnest(array['anon','authenticated','service_role']) r;

-- П1: чужие
select pg_temp.login(12);
select throws_ok($$select club_invite_create('x')$$, '42501', 'forbidden', 'П1: отказ создать, 12');
select throws_ok($$select club_invite_list()$$, '42501', 'forbidden', 'П1: отказ читать, 12');
select throws_ok($$select club_invite_revoke(gen_random_uuid())$$, '42501', 'forbidden', 'П1: отказ отозвать, 12');
select pg_temp.login(13);
select throws_ok($$select club_invite_create('x')$$, '42501', 'forbidden', 'П1: отказ создать, 13');
select throws_ok($$select club_invite_list()$$, '42501', 'forbidden', 'П1: отказ читать, 13');
select throws_ok($$select club_invite_revoke(gen_random_uuid())$$, '42501', 'forbidden', 'П1: отказ отозвать, 13');
select pg_temp.login(14);
select throws_ok($$select club_invite_create('x')$$, '42501', 'forbidden', '[public.club_invite_create(text)] cross-club');
select throws_ok($$select club_invite_list()$$, '42501', 'forbidden', '[public.club_invite_list()] cross-club');
select throws_ok($$select club_invite_revoke(gen_random_uuid())$$, '42501', 'forbidden', '[public.club_invite_revoke(uuid)] cross-club');

-- П2, П3, П4
select pg_temp.login(11);
select throws_ok(format('select club_invite_create(%L)', repeat('я',61)), '22023', 'bad note', '[public.club_invite_create(text)] direct');
insert into tok select k, r->>'token', (r->>'id')::uuid from (select k, club_invite_create(' '||k||' ') r from unnest(array['ok','revoked','expired','bad']) k offset 0) x;
select ok(bool_and(t ~ '^[0-9a-f]{32}$') and count(distinct t) = 4, 'П2: ссылки разные, 32 знака') from tok;
select is(jsonb_array_length(club_invite_list()), 4, '[public.club_invite_list()] direct');
select is((select x->>'state' from jsonb_array_elements(club_invite_list()) x where x->>'note' = 'ok'), 'active', 'П4: ждет');
select ok(position((select t from tok where k = 'ok') in club_invite_list()::text) = 0, 'П2: список не отдает ссылку');
select lives_ok($$select club_invite_revoke(id) from tok where k = 'revoked'$$, '[public.club_invite_revoke(uuid)] direct');
select throws_ok($$select club_invite_revoke(gen_random_uuid())$$, 'P0002', 'invite not found', 'П3: неизвестное приглашение');
reset role;
update owner_private.club_invites set expires_at = now() - interval '1 second' where id = (select id from tok where k = 'expired');
select is((select count(*) from owner_private.club_invites i join tok on tok.id = i.id where i.expires_at between now() + interval '13 days' and now() + interval '14 days'), 3::bigint, 'П3: срок 14 дней');
select is((select count(*) from audit_log where entity = 'club_invite' and entity_id in (select id from tok)), 5::bigint, 'К9: создание и отзыв в журнале');
select ok(not exists (select 1 from audit_log a, tok where a.entity = 'club_invite' and position(tok.t in coalesce(a.after::text,'')||coalesce(a.before::text,'')) > 0), 'К9: ссылки в журнале нет');

-- К4
set local role service_role;
select is(club_invite_ok('new_'||t), k in ('ok','bad'), 'К4: '||k) from tok;
select is(club_invite_ok(v), false, 'К4: '||coalesce(v,'null')) from unnest(array[null,'','new_','club_x','new_'||repeat('0',32)]) v;
select is(club_invite_ok(t), false, 'К4: без new_') from tok where k = 'ok';
select throws_ok(format($$select club_self_create('shared_446','new_%s',pg_temp.uid(21),44621,'Н','{"title":"Клуб","currency":"RUB","time_zone":"Europe/Moscow"}')$$, t), 'P0002', 'club link inactive', 'К4: создание, '||k)
  from tok where k in ('revoked','expired');

reset role;
create temp table code2 as select invite_code v from club_profile where club_id = pg_temp.uid(2);
grant select on code2 to service_role;
set local role service_role;
select is(bool_or(club_invite_ok(p||v)), false, '[public.club_invite_ok(text)] cross-club') from code2, unnest(array['','new_','club_']) p;

-- К2: ошибки ничего не оставляют
reset role;
create temp table n0 as select (select count(*) from clubs) c, (select count(*) from users) u;
set local role service_role;
select throws_ok(format($$select club_self_create(%L,'new_%s',pg_temp.uid(21),44621,'Н',%L)$$, b, (select t from tok where k = 'bad'), p), '22023', null, 'К2: отказ '||p)
  from (values ('shared_446','{"title":" ","currency":"RUB","time_zone":"Europe/Moscow"}'),('shared_446','{"title":"Клуб","currency":"XXX","time_zone":"Europe/Moscow"}'),
    ('shared_446','{"title":"Клуб","currency":"RUB","time_zone":"Mars/Base"}'),('shared_446','{"title":"Клуб","currency":"RUB"}'),('shared_446','{"title":5,"currency":"RUB","time_zone":"Europe/Moscow"}'),
    ('shared_446','[]'),('kicksapp','{"title":"Клуб","currency":"RUB","time_zone":"Europe/Moscow"}')) v(b,p);
select throws_ok(format($$select club_self_create('shared_446','new_%s',pg_temp.uid(13),44613,'Р','{"title":"Клуб","currency":"RUB","time_zone":"Europe/Moscow"}')$$, (select t from tok where k = 'bad')), '55000', 'user has club', 'К5: у человека уже есть клуб');
reset role;
select ok((select count(*) from clubs) = c and (select count(*) from users) = u, 'К2: отказы ничего не создали') from n0;
select is(club_id, pg_temp.uid(1), '[public.club_self_create(text,text,uuid,bigint,text,jsonb)] cross-club') from users where id = pg_temp.uid(13);
set local role service_role;
select is(club_invite_ok('new_'||t), true, 'К2: ссылка осталась рабочей') from tok where k = 'bad';

-- К2: создание
select lives_ok(format($$select club_self_create('shared_446','new_%s',pg_temp.uid(21),44621,'Новый владелец','{"title":" Клуб Мечта ","short_title":"Мечта","currency":"RUB","time_zone":"Europe/Moscow"}')$$, t), '[public.club_self_create(text,text,uuid,bigint,text,jsonb)] direct') from tok where k = 'ok';
select is(club_invite_ok('new_'||t), false, '[public.club_invite_ok(text)] direct') from tok where k = 'ok';
select throws_ok(format($$select club_self_create('shared_446','new_%s',pg_temp.uid(22),44622,'Второй','{"title":"Клуб 2","currency":"RUB","time_zone":"Europe/Moscow"}')$$, t), 'P0002', 'club link inactive', 'К6: второй клуб по той же ссылке') from tok where k = 'ok';
reset role;
create temp table made as select u.club_id c from users u where u.id = pg_temp.uid(21);
grant select on made to authenticated;
select results_eq($$select title, short_title, bot_username, currency, time_zone from club_profile, made where club_id = c$$, $$values ('Клуб Мечта','Мечта','shared_446','RUB','Europe/Moscow')$$, 'К2: паспорт');
select ok(invite_code ~ '^c[0-9a-f]{9}$', 'К3: код приглашения') from club_profile, made where club_id = c;
select ok(is_admin and display_name = 'Новый владелец', 'К2: администратор') from users where id = pg_temp.uid(21);
select ok(exists (select 1 from owner_private.grants g, made where g.club_id = c and g.user_id = pg_temp.uid(21) and g.role = 'owner' and g.revoked_at is null), 'К2: владелец');
select ok(exists (select 1 from owner_private.cash_receivers g, made where g.club_id = c and g.user_id = pg_temp.uid(21)), 'К2: получатель наличных');
select ok(exists (select 1 from rules r, made where r.club_id = c and r.code = 'attendance_present'), 'К2: правила');
select is(auth_shared_login_club('shared_446', 'new_whatever', c)->>'club', c::text, 'К5: владелец входит в свой клуб') from made;
select is(auth_shared_login_club('shared_446', 'new_whatever', pg_temp.uid(1))->>'error', 'other_club', 'К5: человек Kickstart');
select is(auth_shared_login_club('shared_446', 'club_'||invite_code, null)->>'club', c::text, 'К3: приглашение клуба работает') from club_profile, made where club_id = c;

select pg_temp.login(21);
select is((owner_me()->>'is_owner')::boolean, true, 'К2: раздел «Владелец» открыт');
select is(club_currency()->>'time_zone', 'Europe/Moscow', 'К2: пояс нового клуба');
select throws_ok($$select club_invite_create(null)$$, '42501', 'forbidden', 'П1: новый владелец приглашать клубы не может');
select is((select count(*) from users where club_id = '04460000-0000-0000-0000-000000000001'), 0::bigint, 'К2: людей Kickstart не видит');
select pg_temp.login(11);
select results_eq($$select x->>'state', x->>'club' from jsonb_array_elements(club_invite_list()) x where x->>'note' = 'ok'$$, $$values ('used','Клуб Мечта')$$, 'П4: создан клуб');
select throws_ok($$select club_invite_revoke(id) from tok where k = 'ok'$$, '55000', 'invite used', 'П3: использованную не отозвать');

-- П5
select lives_ok($$select club_invite_create(null) from generate_series(1,19)$$, 'П5: до 20 действующих');
select throws_ok($$select club_invite_create(null)$$, '54000', 'too many invites', 'П5: 21-я');
reset role;
select * from finish();
rollback;
