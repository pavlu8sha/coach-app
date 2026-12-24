-- pgTAP: каникулы индивидуальных и вратарских (0440). Условия: docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md (К-12).
-- Даты: 2099-11-03 вторник (день автосоздания), 2099-11-07 суббота, 2099-11-08 воскресенье, 2099-11-14 следующая суббота.
begin;
create extension if not exists pgtap;
create function tp(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-000004400' || lpad(n::text, 3, '0'))::uuid $$;
select plan(45);

insert into clubs (id, name) values (tp(1), 'Клуб И'), (tp(2), 'Другой клуб И');
insert into users (id, telegram_id, display_name, is_admin) values (tp(3), 44000003, 'Админ И', true), (tp(4), 44000004, 'Админ другого клуба', true), (tp(5), 44000005, 'Тренер И', false),
  (tp(6), 44000006, 'Родитель двоих', false), (tp(7), 44000007, 'Родитель одного', false), (tp(8), 44000008, 'Без согласия', false);
update users set club_id = tp(1) where id in (tp(3), tp(5), tp(6), tp(7), tp(8));
update users set club_id = tp(2) where id = tp(4);
insert into groups (id, club_id, name) values (tp(11), tp(1), 'И-A'), (tp(12), tp(2), 'И-X');
insert into coach_groups (user_id, group_id) values (tp(5), tp(11));
insert into players (id, club_id, group_id, full_name, status) values (tp(21), tp(1), tp(11), 'Аня И', 'active'), (tp(22), tp(1), tp(11), 'Боря И', 'active'), (tp(23), tp(1), tp(11), 'Вера И', 'active'), (tp(24), tp(1), tp(11), 'Гриша И', 'active'), (tp(25), tp(2), tp(12), 'Чужой И', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (tp(21), tp(6), 'test', now()), (tp(22), tp(6), 'test', now()), (tp(23), tp(7), 'test', now());
insert into club_settings (club_id, key, value) values (tp(1), 'booking.notify', 'on'), (tp(2), 'booking.notify', 'on');
insert into individual_templates (club_id, isodow, start_time, goalkeepers, active) values (tp(1), 6, '19:00', false, true), (tp(1), 7, '18:00', false, true), (tp(1), 7, '18:00', true, true), (tp(1), 7, '10:00', false, false), (tp(2), 6, '19:00', false, true);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid), tp(int) to authenticated;
create temp table res (k text, j jsonb);
grant all on res to authenticated;
create function exts(c int) returns text language sql stable as $$ select coalesce(string_agg(external_id, ' ' order by external_id), '') from individual_sessions where club_id = tp(c) and external_id like 'IND-2099%' $$;

-- К-12е: права
select ok(not has_function_privilege('anon', 'ind_holiday_preview(date,date)', 'execute'), 'К-12е: anon без предпросмотра');
select ok(not has_function_privilege('anon', 'ind_holiday_set(date,date,text,boolean)', 'execute'), 'К-12е: anon без отмены');
select ok(not has_function_privilege('anon', 'ind_holiday_clear(date,date)', 'execute'), 'К-12е: anon без снятия');
select ok(not has_function_privilege('authenticated', 'ind_holiday_rows(uuid,date,date)', 'execute') and not has_function_privilege('authenticated', 'ind_holiday_check(date,date)', 'execute'), 'К-12е: служебные функции закрыты');
select as_user(tp(5));
select throws_ok($$select ind_holiday_preview('2099-11-07','2099-11-08')$$, '42501', null, '[public.ind_holiday_preview(date,date)] direct');
select throws_ok($$select ind_holiday_set('2099-11-07','2099-11-08',null,true)$$, '42501', null, '[public.ind_holiday_set(date,date,text,boolean)] direct');
select throws_ok($$select ind_holiday_clear('2099-11-07','2099-11-08')$$, '42501', null, '[public.ind_holiday_clear(date,date)] direct');
select as_user(tp(6));
select throws_ok($$select ind_holiday_set('2099-11-07','2099-11-08',null,true)$$, '42501', null, 'К-12е: родитель получает отказ');
select as_user(tp(3));
select throws_ok($$select ind_holiday_set('2099-11-08','2099-11-07',null,true)$$, '22023', 'invalid date range', 'К-02: конец раньше начала');
select throws_ok($$select ind_holiday_set('2099-11-01','2100-02-01',null,true)$$, '22023', 'invalid date range', 'К-02: больше 90 дней');
select throws_ok($$select ind_holiday_set('2020-11-01','2020-11-02',null,true)$$, '22023', 'date in the past', 'К-02: прошедший период');

-- К-12а: занятий еще нет, как перед вторником 29.12
insert into res select 'pv1', ind_holiday_preview('2099-11-07', '2099-11-08');
reset role;
select is((select j from res where k = 'pv1'), '{"kept": [], "cancel": [], "already": 0, "prevent": 3, "families": 0, "notify_enabled": true}'::jsonb, 'К-12а: предпросмотр обещает не создавать 3 занятия (выключенный шаблон не в счет)');
select is((select count(*)::int from individual_skips where club_id = tp(1)), 0, 'К-12г: предпросмотр ничего не сохранил');
select as_user(tp(3));
insert into res select 'set1', ind_holiday_set('2099-11-07', '2099-11-08', null, true);
insert into res select 'set1b', ind_holiday_set('2099-11-07', '2099-11-08', null, true);
reset role;
select is((select j from res where k = 'set1'), '{"kept": 0, "queued": 0, "cancelled": 0, "prevented": 3}'::jsonb, 'К-12а: три занятия не будут созданы');
select is((select j from res where k = 'set1b'), '{"kept": 0, "queued": 0, "cancelled": 0, "prevented": 0}'::jsonb, 'К-12г: повтор ничего не меняет');
delete from notifications;
select lives_ok($$select ind_autocreate('2099-11-03')$$, 'К-12а: автосоздание во вторник работает');
select is(exts(1), '', 'К-12а: занятия каникул не созданы');
select is(exts(2), 'IND-2099-11-07-1900', 'К-12а: другой клуб не затронут');
select is((select count(*)::int from notifications where user_id in (tp(6), tp(7))), 0, 'К-12а: «Открыта запись» не ушла');
select lives_ok($$select ind_autocreate('2099-11-10')$$, 'К-12а: автосоздание через неделю');
select is(exts(1), 'IND-2099-11-14-1900 IND-2099-11-15-1800 IND-2099-11-15-1800-GK', 'К-12а: после каникул занятия создаются как обычно');

-- К-12д: снятие возвращает только пропуски каникул
insert into individual_skips (club_id, external_id) values (tp(1), 'IND-2099-11-07-0900');
select as_user(tp(3));
insert into res select 'clear1', ind_holiday_clear('2099-11-07', '2099-11-08');
reset role;
select is((select j from res where k = 'clear1'), '{"restored": 3}'::jsonb, 'К-12д: разрешены 3 занятия');
select is((select string_agg(external_id, ' ') from individual_skips where club_id = tp(1)), 'IND-2099-11-07-0900', 'К-12д: удаленное вручную остается пропущенным');
select ind_autocreate('2099-11-03');
select is(exts(1), 'IND-2099-11-07-1900 IND-2099-11-08-1800 IND-2099-11-08-1800-GK IND-2099-11-14-1900 IND-2099-11-15-1800 IND-2099-11-15-1800-GK', 'К-12д: после снятия автосоздание снова создает');

-- К-12б, К-12в: занятия созданы, есть записанные. Воскресное вратарское оплачено.
insert into individual_bookings (session_id, player_id, amount, paid)
  select s.id, p.id, 50, (s.external_id like '%-GK') from individual_sessions s, players p
   where s.club_id = tp(1) and ((s.external_id = 'IND-2099-11-07-1900' and p.id in (tp(21), tp(22), tp(23), tp(24))) or (s.external_id = 'IND-2099-11-08-1800' and p.id = tp(21)) or (s.external_id = 'IND-2099-11-08-1800-GK' and p.id = tp(24)));
insert into individual_sessions (club_id, external_id, starts_at) values (tp(1), 'IND-2099-11-08-2000', '2099-11-08 20:00');
delete from notifications;
select as_user(tp(3));
insert into res select 'pv2', ind_holiday_preview('2099-11-07', '2099-11-08');
reset role;
select is((select jsonb_path_query_array(j, '$.cancel[*].players') from res where k = 'pv2'), '[4, 1, 0]'::jsonb, 'К-12б: отменяются 3 занятия с 4, 1 и 0 записанных');
select is((select j->'kept' from res where k = 'pv2'), '[{"starts": "2099-11-08T18:00:00", "goalkeepers": true}]'::jsonb, 'К-12б: оплаченное вратарское остается');
select is((select (j->>'families')::int from res where k = 'pv2'), 2, 'К-12в: две семьи (ребенок без родителя в приложении не в счет)');

-- чужой клуб: отмена и снятие идут в своем клубе, строки клуба И не меняются
create temp table before_foreign as select 's' as t, to_jsonb(x) j from individual_sessions x where club_id = tp(1) union all select 'k', to_jsonb(x) from individual_skips x where club_id = tp(1) union all select 'b', to_jsonb(x) from individual_bookings x;
create temp view foreign_same as select (select count(*) from before_foreign) > 0 and not exists (select * from before_foreign except
  (select 's', to_jsonb(x) from individual_sessions x where club_id = tp(1) union all select 'k', to_jsonb(x) from individual_skips x where club_id = tp(1) union all select 'b', to_jsonb(x) from individual_bookings x)) as ok;
select as_user(tp(4));
insert into res select 'fpv', ind_holiday_preview('2099-11-07', '2099-11-08');
insert into res select 'fset', ind_holiday_set('2099-11-07', '2099-11-08', null, true);
insert into res select 'fclear', ind_holiday_clear('2099-11-07', '2099-11-08');
reset role;
select ok((select jsonb_array_length(j->'cancel') = 1 and j->'families' = '0' from res where k = 'fpv') and (select ok from foreign_same), '[public.ind_holiday_preview(date,date)] cross-club');
select ok((select j->'cancelled' = '1' from res where k = 'fset') and (select ok from foreign_same), '[public.ind_holiday_set(date,date,text,boolean)] cross-club');
select ok((select j->'restored' = '1' from res where k = 'fclear') and (select ok from foreign_same), '[public.ind_holiday_clear(date,date)] cross-club');

select as_user(tp(3));
insert into res select 'set2', ind_holiday_set('2099-11-07', '2099-11-08', 'Новый год', true);
insert into res select 'set2b', ind_holiday_set('2099-11-07', '2099-11-08', 'Новый год', true);
reset role;
select is((select j from res where k = 'set2'), '{"kept": 1, "queued": 2, "cancelled": 3, "prevented": 0}'::jsonb, 'К-12б: отменены 3, оставлено 1, два сообщения');
select is((select j from res where k = 'set2b'), '{"kept": 1, "queued": 0, "cancelled": 0, "prevented": 0}'::jsonb, 'К-12г: повтор без отмен и сообщений');
select is(exts(1), 'IND-2099-11-08-1800-GK IND-2099-11-14-1900 IND-2099-11-15-1800 IND-2099-11-15-1800-GK', 'К-12б: осталось оплаченное и занятия после каникул');
select is((select count(*)::int from individual_bookings b join individual_sessions s on s.id = b.session_id where s.external_id = 'IND-2099-11-08-1800-GK' and b.paid), 1, 'К-12б: оплата на месте');
select is((select string_agg(text, '|') from notifications where user_id = tp(6)),
  E'Каникулы. Новый год.\nЗанятие отменено: Индивидуальная тренировка, сб 07.11 19:00. Записан(ы): Аня И, Боря И.\nЗанятие отменено: Индивидуальная тренировка, вс 08.11 18:00. Записан(ы): Аня И.', 'К-12в: одно сообщение семье со всеми занятиями');
select is((select count(*)::int from notifications where user_id in (tp(6), tp(7))), 2, 'К-12в: по одному сообщению');
select is((select count(*)::int from individual_skips where club_id = tp(1) and holiday), 2, 'К-12б: два занятия по шаблону больше не создаются, для добавленного вручную пропуск не нужен');
select ind_autocreate('2099-11-03');
select is(exts(1), 'IND-2099-11-08-1800-GK IND-2099-11-14-1900 IND-2099-11-15-1800 IND-2099-11-15-1800-GK', 'К-12б: автосоздание отмененное не вернуло');
select is((select count(*)::int from audit_log where entity_id = tp(1) and action = 'individual_holiday_set' and jsonb_array_length(before->'bookings') = 5), 1, 'К-12е: журнал хранит, кто был записан');

-- таблица пропусков: родитель и администратор другого клуба не видят и не меняют строки клуба И
create temp table rls_try (k text, n int);
grant all on rls_try to authenticated;
create function pg_temp.try_skip(k text) returns void language plpgsql as $$
begin
  insert into public.individual_skips (club_id, external_id, holiday) values ('00000000-0000-0000-0000-000004400001', 'IND-2099-12-05-1900', true);
  insert into rls_try values (k, 1);
exception when insufficient_privilege then insert into rls_try values (k, 0);
end $$;
select as_user(tp(6));
insert into rls_try select 'parent_read', count(*) from individual_skips;
select pg_temp.try_skip('parent_insert');
select as_user(tp(4));
insert into rls_try select 'foreign_read', count(*) from individual_skips where club_id = tp(1);
select pg_temp.try_skip('foreign_insert');
select as_user(tp(3));
insert into rls_try select 'own_read', count(*) from individual_skips where club_id = tp(1) and holiday;
reset role;
select is((select string_agg(k || '=' || n, ' ' order by k) from rls_try), 'foreign_insert=0 foreign_read=0 own_read=2 parent_insert=0 parent_read=0', '[public.individual_skips] rls');
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return 'ok'; exception when others then return sqlstate; end $$;
select is(pg_temp.err($$insert into individual_skips (club_id, external_id) select club_id, external_id from individual_skips where club_id = tp(1) limit 1$$)
  || ' ' || pg_temp.err($$insert into individual_skips (club_id, external_id, holiday) values (tp(1), 'IND-2099-12-06-1900', null)$$)
  || ' ' || pg_temp.err($$insert into individual_skips (club_id, external_id) values (tp(99), 'IND-2099-12-06-1900')$$), '23505 23502 23503', '[public.individual_skips] constraint');

-- К-12в: без оповещения и при выключенном booking.notify
insert into individual_sessions (id, club_id, external_id, starts_at) values (tp(31), tp(1), 'IND-2099-11-21-1200', '2099-11-21 12:00'), (tp(32), tp(1), 'IND-2099-11-22-1200', '2099-11-22 12:00');
insert into individual_bookings (session_id, player_id) values (tp(31), tp(21)), (tp(32), tp(21));
delete from notifications;
select as_user(tp(3));
insert into res select 'quiet', ind_holiday_set('2099-11-21', '2099-11-21', null, false);
reset role;
update club_settings set value = 'off' where club_id = tp(1) and key = 'booking.notify';
select as_user(tp(3));
insert into res select 'off', ind_holiday_set('2099-11-22', '2099-11-22', null, true);
reset role;
select is((select j->'cancelled' from res where k = 'quiet'), '1'::jsonb, 'К-12в: без оповещения занятие отменено');
select is((select j->'cancelled' from res where k = 'off'), '1'::jsonb, 'К-12в: при выключенной рассылке занятие отменено');
select is((select count(*)::int from notifications), 0, 'К-12в: сообщений нет в обоих случаях');
select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p where p.proname like 'ind\_holiday\_%'), 'К-12е: security definer с пустым search_path');

select * from finish();
rollback;
