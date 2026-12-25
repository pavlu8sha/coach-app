-- pgTAP 0455: напоминания по всем видам долгов. Условия Н1–Н15: docs/acceptance/debt-notices-2026-12-25.md. Два вымышленных клуба, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('0455/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.t() returns text language sql immutable as $$ select E'Привет!\n{долги}\nИтого: {сумма}' $$;
create function pg_temp.dm(n int) returns text language sql stable as $$ select to_char(tbilisi_day(now()) - n, 'DD.MM') $$;
create function pg_temp.pv(kinds text[] default null, pl uuid[] default null, refs text[] default null) returns jsonb language sql stable as $$ select public.debt_notice_preview(kinds, pl, refs, pg_temp.t()) $$;
create function pg_temp.fam(p jsonb, who text) returns jsonb language sql stable as $$ select x from jsonb_array_elements(p->'rows') x where x->>'parent_name' = who or (x->>'user_id' is null and x->>'names' = who) $$;
create function pg_temp.send(req text, users text[], kinds text[] default null, pl uuid[] default null) returns text language sql volatile as $$
  select (j->>'bot') || '|' || (j->>'manual') || '|' || (j->>'recent')
    from public.debt_notice_send(kinds, pl, null, pg_temp.t(), (select array_agg(pg_temp.id(u)) from unnest(users) u), pg_temp.id(req)) j $$;

insert into clubs (id, name) values (pg_temp.id('club'), 'Клуб'), (pg_temp.id('other'), 'Другой');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled)
select pg_temp.id(k), 99455000 + n, k, adm, case when cl is null then null else pg_temp.id(cl) end, k <> 'off'
  from (values (1, 'admin', true, 'club'), (2, 'admin2', true, 'other'), (3, 'noclub', true, null), (4, 'mama', false, 'club'), (5, 'off', false, 'club'),
               (6, 'revoked', false, 'club'), (7, 'papa', false, 'club'), (8, 'alien', false, 'other'), (9, 'coach', false, 'club'), (10, 'many', false, 'club')) v(n, k, adm, cl);
insert into groups (id, club_id, name) values (pg_temp.id('g'), pg_temp.id('club'), 'Т-0455'), (pg_temp.id('g2'), pg_temp.id('other'), 'Т-0455');
insert into coach_groups (user_id, group_id) values (pg_temp.id('coach'), pg_temp.id('g'));
insert into players (id, club_id, full_name, status, group_id, external_id)
select pg_temp.id(k), pg_temp.id(cl), nm, 'active', pg_temp.id(gr), 'Q455-' || k
  from (values ('anya', 'club', 'Аня', 'g'), ('vera', 'club', 'Вера', 'g'), ('gosha', 'club', 'Гоша', 'g'), ('dima', 'club', 'Дима', 'g'),
               ('zhenya', 'club', 'Женя', 'g'), ('petya', 'club', 'Петя', 'g'), ('many', 'club', 'Яков', 'g'), ('zoya', 'other', 'Зоя', 'g2')) v(k, cl, nm, gr);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at)
select pg_temp.id(p), pg_temp.id(u), 'v', now(), case when u = 'revoked' then now() end
  from (values ('anya', 'mama'), ('vera', 'mama'), ('gosha', 'off'), ('zhenya', 'revoked'), ('petya', 'papa'), ('many', 'many'), ('zoya', 'alien')) v(p, u);
insert into extra_sessions (id, club_id, starts_on, amount) values
  (pg_temp.id('x1'), pg_temp.id('club'), tbilisi_day(now()) - 3, 25), (pg_temp.id('x2'), pg_temp.id('other'), tbilisi_day(now()) - 3, 40),
  (pg_temp.id('x3'), pg_temp.id('club'), tbilisi_day(now()) + 3, 25);
insert into individual_sessions (id, club_id, external_id, starts_at, goalkeepers) values
  (pg_temp.id('i1'), pg_temp.id('club'), 'I455-1', (tbilisi_day(now()) - 2) + time '10:00', false),
  (pg_temp.id('i2'), pg_temp.id('club'), 'I455-2', (tbilisi_day(now()) - 1) + time '10:00', true);
insert into extra_bookings (session_id, player_id)
select pg_temp.id(s), pg_temp.id(p) from (values ('x1', 'anya'), ('x1', 'vera'), ('x1', 'gosha'), ('x1', 'dima'), ('x1', 'zhenya'), ('x2', 'zoya'), ('x3', 'petya')) v(s, p);
insert into individual_bookings (session_id, player_id, amount) values
  (pg_temp.id('i1'), pg_temp.id('anya'), 50), (pg_temp.id('i2'), pg_temp.id('petya'), 35.5);
insert into individual_sessions (id, club_id, external_id, starts_at)
select pg_temp.id('m' || g), pg_temp.id('club'), 'I455-m' || g, (tbilisi_day(now()) - 40) + time '10:00' + g * interval '1 day' from generate_series(1, 28) g;
insert into individual_bookings (session_id, player_id, amount) select pg_temp.id('m' || g), pg_temp.id('many'), 10 from generate_series(1, 28) g;
create temp table before_ as select (select count(*) from extra_bookings) || '|' || (select sum(amount) from individual_bookings) || '|' || (select count(*) from payments) v;

-- Н1, Н2, Н3, Н9: предпросмотр. Временные таблицы с теми же именами не подменяют настоящие.
select pg_temp.actor('admin');
create temp table player_guardians (junk int); create temp table notifications (junk int); create temp table debt_reminders (junk int); create temp table users (junk int);
create temp table pv on commit drop as select pg_temp.pv() j;
select is((select (j->>'count')::int from pv), 6, '[public.debt_notice_preview(text[],uuid[],text[],text)] direct');
drop table pg_temp.player_guardians, pg_temp.notifications, pg_temp.debt_reminders, pg_temp.users;
select is((select pg_temp.fam(j, 'mama')->>'message' from pv),
  format(E'Привет!\nАня:\n• Дополнительная тренировка %s: 25 ₾\n• Индивидуальная тренировка %s: 50 ₾\n\nВера:\n• Дополнительная тренировка %s: 25 ₾\nИтого: 100 ₾', pg_temp.dm(3), pg_temp.dm(2), pg_temp.dm(3)),
  'Н3. одно сообщение на семью: дети, долги с датой и суммой, итог');
select is((select (pg_temp.fam(j, 'mama')->>'channel') || '|' || (pg_temp.fam(j, 'mama')->>'debt')::numeric::int || '|' || (pg_temp.fam(j, 'mama')->>'names') from pv), 'bot|100|Аня, Вера', 'Н2. вид отправки, сумма и дети');
select is((select pg_temp.fam(j, 'papa')->>'message' from pv), format(E'Привет!\nПетя:\n• Вратарская тренировка %s: 35.50 ₾\nИтого: 35.50 ₾', pg_temp.dm(1)), 'Н3. вратарская, копейки; будущая доп. тренировка не долг');
select is((select string_agg((x->>'names') || ':' || (x->>'reason'), ',' order by x->>'names') from pv, jsonb_array_elements(j->'rows') x where x->>'channel' = 'manual'),
  'Гоша:notifications_off,Дима:no_parent,Женя:no_access', 'Н9. вручную с причинами');
select ok((select pg_temp.fam(j, 'Дима')->>'message' like '%Дополнительная тренировка%' from pv), 'Н9. текст для ручной отправки готов');
select ok((select pg_temp.fam(j, 'many')->>'message' like '%… и еще 3%' and pg_temp.fam(j, 'many')->>'message' like '%Итого: 280 ₾' from pv), 'Н3. 28 долгов: показаны 25, итог по всем');
select is((select array_length(string_to_array(pg_temp.fam(j, 'many')->>'message', '•'), 1) - 1 from pv), 25, 'Н3. ровно 25 строк');
select is(pg_temp.fam(pg_temp.pv(array['ind']), 'mama')->>'names', 'Аня', 'Н1. фильтр по направлению');
select is((pg_temp.pv(array['extra'], array[pg_temp.id('vera'), pg_temp.id('zoya')])->>'count')::int, 1, 'Н1, Н12. фильтр по детям; чужой ребенок не попадает');
select ok(pg_temp.pv()::text not like '%Зоя%', '[public.debt_notice_preview(text[],uuid[],text[],text)] cross-club');

-- Н16: взнос одного турнира (зимний кубок); отмененный турнир долга не дает
reset role;
insert into tournaments (id, club_id, team, name, kind, fee, status, starts_on) values
  (pg_temp.id('cup1'), pg_temp.id('club'), 'U9', 'Winter cup', 'cup', 120, 'active', tbilisi_day(now())), (pg_temp.id('cup2'), pg_temp.id('club'), 'U9', 'Другой кубок', 'cup', 120, 'active', tbilisi_day(now())),
  (pg_temp.id('cup3'), pg_temp.id('club'), 'U9', 'Отмененный кубок', 'cup', 120, 'active', tbilisi_day(now()));
insert into tournament_fees (tournament_id, player_id, amount) select pg_temp.id(c), pg_temp.id('petya'), 120 from unnest(array['cup1', 'cup2', 'cup3']) c;
update tournaments set status = 'cancelled' where id = pg_temp.id('cup3');
select pg_temp.actor('admin');
select is((select j->>'count' || '|' || (j->'rows'->0->>'message') from (select pg_temp.pv(array['event'], null, array[pg_temp.id('cup1')::text]) j) x), E'1|Привет!\nПетя:\n• Взнос за турнир: Winter cup: 120 ₾\nИтого: 120 ₾', 'Н16. только выбранный турнир');
select is(pg_temp.fam(pg_temp.pv(array['event']), 'papa')->>'debt', '240.00', 'Н16. без выбора все турниры, кроме отмененного');
reset role;
delete from tournament_fees where player_id = pg_temp.id('petya') and tournament_id <> pg_temp.id('cup3');
select pg_temp.actor('admin');

-- Н4: текст
select throws_ok($$select public.debt_notice_preview(null, null, null, 'Долг {сумма}')$$, '22023', 'bad template', 'Н4. без {долги} отказ');
select throws_ok($$select public.debt_notice_preview(null, null, null, '{долги} {долги}')$$, '22023', 'bad template', 'Н4. {долги} дважды: отказ');
select throws_ok($$select public.debt_notice_send(null, null, null, repeat('x', 1000) || '{долги}', array[pg_temp.id('mama')], pg_temp.id('bad'))$$, '22023', 'bad template', 'Н4. слишком длинный текст');
select throws_ok($$select public.debt_notice_preview(array['salary'], null, null, '{долги}')$$, '22023', 'bad kinds', 'неизвестное направление');
select throws_ok($$select public.debt_notice_send(null, null, null, '{долги}', '{}', pg_temp.id('bad'))$$, '22023', 'nobody selected', 'Н5. никто не отмечен');
select throws_ok($$select public.debt_notice_send(null, null, null, '{долги}', array[pg_temp.id('mama')], null)$$, '22023', 'request_id required', 'без ключа запроса отказ');
reset role;

-- Н5, Н6, Н8, Н10: Вера оплатила после предпросмотра; отмечена только mama
update extra_bookings set paid = true where session_id = pg_temp.id('x1') and player_id = pg_temp.id('vera');
select pg_temp.actor('admin');
select is(pg_temp.send('r1', array['mama'], array['extra']), '1|3|0', '[public.debt_notice_send(text[],uuid[],text[],text,uuid[],uuid)] direct');
select is(pg_temp.send('r1', array['mama', 'papa']), '1|3|0', 'Н8. повтор ключа возвращает итог первой отправки');
reset role;
select is((select string_agg(user_id::text || text || player_ids::text, '') from notifications where kind = 'debt_reminder'),
  pg_temp.id('mama')::text || format(E'Привет!\nАня:\n• Дополнительная тренировка %s: 25 ₾\nИтого: 25 ₾', pg_temp.dm(3)) || array[pg_temp.id('anya')]::text,
  'Н5, Н6, Н10. одно сообщение только отмеченной маме, без оплатившей Веры, с ребенком для проверки согласия');

-- Н7: о том же долге не чаще раза в сутки, о другом можно
select pg_temp.actor('admin');
select is(pg_temp.fam(pg_temp.pv(array['extra']), 'mama')->>'channel', 'recent', 'Н7. доп. тренировка: уже напоминали');
select ok(pg_temp.fam(pg_temp.pv(array['extra']), 'mama')->>'last_sent_at' is not null, 'Н7. видно, когда напоминали');
select is(pg_temp.fam(pg_temp.pv(), 'mama')->>'message', format(E'Привет!\nАня:\n• Индивидуальная тренировка %s: 50 ₾\nИтого: 50 ₾', pg_temp.dm(2)), 'Н7. новое сообщение только о том, о чем не напоминали');
select is(pg_temp.send('r2', array['mama'], array['extra']), '0|3|1', 'Н7. повторная рассылка тем же людям ничего не ставит');
reset role;
update debt_reminders set created_at = now() - interval '25 hours';
select pg_temp.actor('admin');
select is(pg_temp.fam(pg_temp.pv(array['extra']), 'mama')->>'channel', 'bot', 'Н7. через сутки можно снова');
reset role;

-- Н7: напоминание об абонементе за месяц (0288) учитывается
insert into prices (club_id, group_id, kind, amount, valid_from) values (pg_temp.id('club'), pg_temp.id('g'), 'subscription', 100, '2026-09-01');
insert into payments (player_id, amount, paid_on, for_month) values (pg_temp.id('petya'), 30, tbilisi_day(now()), date_trunc('month', tbilisi_day(now()))::date);
select pg_temp.actor('admin');
select ok(pg_temp.fam(pg_temp.pv(array['sub'], array[pg_temp.id('petya')]), 'papa')->>'message' like '%Абонемент за % 20__: 70 ₾ (внесено 30 ₾ из 100 ₾)%', 'Н3. частичная оплата: остаток и внесенное');
select lives_ok($$select * from public.debt_reminder_send(tbilisi_day(now()), 'Долг за {месяц}', 'месяц', array[pg_temp.id('petya')], pg_temp.id('month'))$$, 'рассылка 0288 работает как раньше');
select ok(coalesce(pg_temp.fam(pg_temp.pv(array['sub'], array[pg_temp.id('petya')]), 'papa')->>'message', '') not like '%за ' || (array['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'])[extract(month from tbilisi_day(now()))::int] || '%'
  or pg_temp.fam(pg_temp.pv(array['sub'], array[pg_temp.id('petya')]), 'papa')->>'channel' = 'recent', 'Н7. об этом месяце абонемента уже напомнила рассылка 0288');

-- Н11: журналы не смешиваются
select is(jsonb_array_length(public.debt_notice_log()), 2, '[public.debt_notice_log()] direct');
select is((select count(*)::int from public.debt_reminder_log(tbilisi_day(now()))), 1, 'Н11. в журнале 0288 только рассылка за месяц');
select is((select count(*)::int from public.debt_reminder_recipients_list((select (x->>'reminder_id')::uuid from jsonb_array_elements(public.debt_notice_log()) x where (x->>'bot')::int = 1))), 4, 'Н11. получатели рассылки видны');
reset role;
update notifications set state = 'sent' where kind = 'debt_reminder';
select pg_temp.actor('admin');
select is((select (x->>'delivered') || '|' || (x->>'created_by') || '|' || (x->>'kinds') from jsonb_array_elements(public.debt_notice_log()) x where (x->>'bot')::int = 1), '1|admin|["extra"]', 'Н11. доставка, автор, направление');

-- Н12: доступ
select throws_ok(format('select public.debt_notice_send(null, null, null, ''{долги}'', array[%L::uuid], %L)', pg_temp.id('mama'), pg_temp.id('month')), '42501', 'forbidden', 'ключ рассылки 0288 не подходит');
reset role;
select pg_temp.actor('admin2');
select ok(pg_temp.pv()::text like '%Зоя%' and pg_temp.pv()::text not like '%Аня%', 'Н12. другой клуб видит только своих');
select throws_ok($$select pg_temp.send('r1', array['alien'])$$, '42501', 'forbidden', '[public.debt_notice_send(text[],uuid[],text[],text,uuid[],uuid)] cross-club');
select is(pg_temp.send('r9', array['mama']), '0|0|0', 'Н12. чужой родитель сообщения не получает');
select is(jsonb_array_length(public.debt_notice_log()), 1, '[public.debt_notice_log()] cross-club');
reset role;
select is((select count(*)::int from notifications where kind = 'debt_reminder'), 2, 'Н12. попытки другого клуба ничего не поставили в очередь');
create function pg_temp.denied(k text) returns setof text language plpgsql as $$ begin
  perform pg_temp.actor(k);
  return next throws_ok('select pg_temp.pv()', '42501', 'forbidden', 'Н12. список закрыт: ' || k);
  return next throws_ok($q$select pg_temp.send('z', array['mama'])$q$, '42501', 'forbidden', 'Н12. отправка закрыта: ' || k);
  return next throws_ok('select public.debt_notice_log()', '42501', 'forbidden', 'Н12. журнал закрыт: ' || k);
  perform set_config('role', 'postgres', true);
end $$;
select pg_temp.denied(k) from unnest(array['mama', 'coach', 'noclub', 'nobody']) k;
reset role;
select is((select count(*)::int from unnest(array['debt_notice_preview(text[],uuid[],text[],text)', 'debt_notice_send(text[],uuid[],text[],text,uuid[],uuid)', 'debt_notice_log()']) f where has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute')), 0, 'Н12. права: только authenticated');
select is((select count(*)::int from pg_proc where proname in ('debt_notice_plan', 'debt_notice_check', 'debt_notice_line', 'debt_notice_money') and has_function_privilege('authenticated', oid, 'execute')), 0, 'Н12. внутренние функции закрыты');
select pg_temp.actor('admin');
select throws_ok('select 1 from public.debt_reminders', '42501', null, '[public.debt_reminders] rls');
select throws_ok('select 1 from public.debt_reminder_recipients', '42501', null, '[public.debt_reminder_recipients] rls');
reset role;
select throws_ok($$insert into debt_reminders (club_id, month, kinds, request_id, template) values (pg_temp.id('club'), null, null, gen_random_uuid(), 'x')$$, '23514', null, '[public.debt_reminders] constraint');
select throws_ok($$insert into debt_reminder_recipients (reminder_id, player_ids, text, channel, debt_keys) values (gen_random_uuid(), '{}', 'x', 'manual', '{}')$$, '23503', null, '[public.debt_reminder_recipients] constraint');

-- Н13, Н15
select is((select count(*) from extra_bookings) || '|' || (select sum(amount) from individual_bookings) || '|' || (select count(*) - 1 from payments), (select v from before_), 'Н13. долги и оплаты не изменились');
select is((select (length(prosrc) - length(replace(prosrc, 'club_dues()', ''))) / length('club_dues()') from pg_proc where proname = 'debt_notice_plan'), 1, 'Н15. долги клуба считаются один раз');
select ok((select prosrc !~ 'club_dues' from pg_proc where proname = 'debt_notice_send'), 'Н15. в цикле отправки долги не пересчитываются');
select * from finish();
rollback;
