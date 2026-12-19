-- pgTAP: жизненный цикл игрока (0340, #707). Условия: docs/PLAYER_LIFECYCLE_ACCEPTANCE.md (С2–С6, С8). Фикстуры вымышленные.
-- Права проверяются на базе с привилегиями по умолчанию Supabase: миграция применяется повторно после alter default privileges.
begin;
create extension if not exists pgtap;
select plan(62);

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0340_player_lifecycle.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000707' || lpad(n::text, 4, '0'))::uuid $$;
grant execute on function k(int) to authenticated;
insert into clubs (id, name) values (k(1), 'Клуб'), (k(2), 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(11), 707011, 'Админ', true, k(1)),
  (k(12), 707012, 'Админ другого клуба', true, k(2)),
  (k(13), 707013, 'Тренер', false, k(1)),
  (k(14), 707014, 'Родитель', false, k(1)),
  (k(15), 707015, 'Родитель бывшего', false, k(1));
insert into groups (id, club_id, name, location) values (k(21), k(1), 'U9', 'Isani');
insert into coach_groups (user_id, group_id) values (k(13), k(21));
-- d31 активный с родителем; d32 бывший-импорт GUEST- без группы; d33 активный, станет бывшим (с родителем)
insert into players (id, club_id, group_id, full_name, status, external_id) values
  (k(31), k(1), k(21), 'Аня', 'active', null),
  (k(32), k(1), null, 'Гость Импорт', 'inactive', 'GUEST-IMPORT'),
  (k(33), k(1), k(21), 'Боря', 'active', null);
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) values
  (k(31), k(14), 'parent', 'v1', now()),
  (k(33), k(15), 'parent', 'v1', now());
insert into equipment_catalog (club_id, kit, price, valid_from) values (k(1), 'Носки', 20, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort) values (k(1), 'Носки', 'M', 1);
insert into club_settings (club_id, key, value) values (k(1), 'equipment.parent_order', 'on');
insert into matches (id, club_id, kind, team, opponent, starts_at, played_on, lifecycle_status)
  values (k(41), k(1), 'friendly', 'U9', 'Соперник', now() + interval '5 days', (now() + interval '5 days')::date, 'draft');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;
create or replace function log_n(p uuid) returns int language sql stable as $$ select count(*)::int from player_status_log where player_id = p $$;

-- С8. права и конфигурация
select ok(not has_function_privilege('anon', 'player_set_status(uuid,text,date,date,text)', 'execute'), 'anon не вызывает player_set_status (умолчания Supabase)');
select ok(not has_function_privilege('service_role', 'player_set_status(uuid,text,date,date,text)', 'execute'), 'service_role не вызывает player_set_status');
select ok(has_function_privilege('authenticated', 'player_set_status(uuid,text,date,date,text)', 'execute'), 'authenticated вызывает player_set_status');
select ok(not has_function_privilege('anon', 'player_exit_preview(uuid)', 'execute'), 'anon не вызывает player_exit_preview');
select ok(not has_function_privilege('anon', 'my_children()', 'execute'), 'anon не вызывает my_children');
select ok(not has_function_privilege('service_role', 'my_children()', 'execute'), 'service_role не вызывает my_children');
select is((select proconfig from pg_proc where oid = 'my_children()'::regprocedure), array['search_path=""'], 'my_children сохраняет закрытый путь 0334');
select ok(not has_function_privilege('authenticated', 'players_status_guard()', 'execute'), 'триггерную функцию статуса напрямую не вызвать');
select is((select proconfig from pg_proc where oid = 'player_set_status(uuid,text,date,date,text)'::regprocedure), array['search_path=public, pg_temp'], 'player_set_status: закрытый search_path');
select ok((select prosecdef from pg_proc where oid = 'player_exit_preview(uuid)'::regprocedure), 'player_exit_preview: security definer');

-- С2.1 кто переводит в «Бывший»
select as_user(k(13));
select throws_ok($$select player_set_status(k(33), 'inactive', null, null, 'переехали')$$, '42501', null, 'тренер не переводит в бывшие');
select as_user(k(14));
select throws_ok($$select player_set_status(k(33), 'inactive', null, null, 'переехали')$$, '42501', null, 'родитель не переводит в бывшие');
select as_user(k(12));
select throws_ok($$select player_set_status(k(33), 'inactive', null, null, 'переехали')$$, 'P0001', 'player not found', 'админ другого клуба не переводит');
reset role;
select is((select status from players where id = k(33)), 'active', 'после отказов статус прежний');

-- С2.2 причина обязательна
select as_user(k(11));
select throws_ok($$select player_set_status(k(33), 'inactive', null, null, null)$$, '22023', 'reason required', 'без причины нельзя');
select throws_ok($$select player_set_status(k(33), 'inactive', null, null, '  ')$$, '22023', 'reason required', 'причина из пробелов не принимается');
select throws_ok($$select player_set_status(k(33), 'inactive', null, null, 'ok')$$, '22023', 'reason required', 'причина короче 3 символов не принимается');
select throws_ok($$select player_set_status(k(33), 'inactive', null, null, repeat('я', 201))$$, '22023', 'reason too long', 'причина длиннее 200 символов не принимается');

-- С5.5 предпросмотр перед уходом (до перевода: приглашение на матч есть)
select lives_ok($$select match_rsvp_invite(k(41), array[k(33)])$$, 'админ приглашает активного на матч');
select is((player_exit_preview(k(33)) ->> 'matches')::int, 1, 'предпросмотр: одно приглашение на будущий матч');
select is((player_exit_preview(k(33)) ->> 'individual')::int, 0, 'предпросмотр: индивидуальных записей нет');
select as_user(k(12));
select throws_ok($$select player_exit_preview(k(33))$$, 'P0002', null, 'админ другого клуба не видит предпросмотр');
select as_user(k(13));
select throws_ok($$select player_exit_preview(k(33))$$, '42501', null, 'тренер не видит предпросмотр');

-- С2.3–С2.4 перевод и повтор
select as_user(k(11));
select lives_ok($$select player_set_status(k(33), 'inactive', '2026-12-10', null, ' переехали в другой город ')$$, 'админ переводит в бывшие с причиной');
reset role;
select is((select status from players where id = k(33)), 'inactive', 'статус «бывший»');
select is((select ends_on from players where id = k(33)), '2026-12-10'::date, 'дата ухода проставлена');
select is((select comment from player_status_log where player_id = k(33) order by created_at desc limit 1), 'переехали в другой город', 'причина в журнале без пробелов по краям');
select is((select changed_by from player_status_log where player_id = k(33) order by created_at desc limit 1), k(11), 'автор в журнале');
select as_user(k(11));
select lives_ok($$select player_set_status(k(33), 'inactive', '2026-12-11', null, 'ещё раз')$$, 'повторный перевод не падает');
reset role;
select is(log_n(k(33)), 1, 'повтор не пишет вторую строку журнала');
select is((select ends_on from players where id = k(33)), '2026-12-10'::date, 'повтор не меняет дату ухода');
select is((select count(*)::int from match_invitations where player_id = k(33) and status = 'invited'), 1, 'перевод не отменяет приглашение сам (С5.5)');

-- С5 что недоступно бывшему
select as_user(k(11));
select throws_ok($$select match_rsvp_invite(k(41), array[k(32)])$$, '22023', 'player not active', 'бывшего не пригласить на матч');
reset role;
select is((select count(*)::int from match_invitations where player_id = k(32)), 0, 'приглашение бывшему не создано');
update matches set lifecycle_status = 'published' where id = k(41);
update match_invitations set answer_until = now() + interval '4 days' where match_id = k(41);
select as_user(k(15));
select throws_ok($$select match_rsvp_answer(k(41), k(33), 'yes')$$, '22023', 'player not active', 'родитель бывшего не отвечает на приглашение');
select throws_ok($$select eq_parent_create_order(k(33), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, k(91))$$, '22023', 'player not active', 'родитель бывшего не заказывает экипировку');
select as_user(k(14));
select lives_ok($$select eq_parent_create_order(k(31), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, k(92))$$, 'родитель активного заказывает как раньше');
select as_user(k(11));
select lives_ok($$select player_set_status(k(31), 'inactive', '2026-12-11', null, 'перешёл в другой клуб')$$, 'активный с заказом переводится в бывшие');
select as_user(k(14));
select is((eq_parent_create_order(k(31), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, k(92)) ->> 'duplicate')::boolean, true, 'повтор предыдущего заказа бывшего возвращает тот же заказ');
select as_user(k(11));
select lives_ok($$select player_set_status(k(31), 'active', '2026-12-12', null, null)$$, 'возврат в активные оставляет доступ прежнего заказа');
-- регрессия: запреты, которые уже были (С5.4)
select as_user(k(15));
select throws_ok($$select request_link(k(33))$$, null, null, 'запрос привязки к бывшему отклоняется');
reset role;
-- удалить бывшего из приглашений можно (триггер не мешает снятию)
select as_user(k(11));
select lives_ok($$select match_rsvp_remove(k(41), array[k(33)])$$, 'бывшего можно убрать из приглашённых');
reset role;

-- С6 родитель бывшего
select as_user(k(15));
select is((select status from my_children() where player_id = k(33)), 'inactive', 'бывший остаётся в «Мои дети» со статусом');
select as_user(k(14));
select is((select status from my_children() where player_id = k(31)), 'active', 'у активного статус active');
select is((select count(*)::int from my_children()), 1, 'чужих детей нет');
select is((select player_id from parent_match_totals()), k(31), 'старый parent_match_totals использует те же первые поля');
reset role;
update players set status = 'paused' where id = k(31);
select as_user(k(14));
select is((select status from my_children()), 'paused', 'статус паузы доступен действующему родителю');
reset role;
update players set status = 'active' where id = k(31);
update player_guardians set consent_revoked_at = now() where player_id = k(31) and user_id = k(14);
select as_user(k(14));
select is((select count(*)::int from my_children()), 0, 'отозванное согласие не возвращает ребёнка');
select is((select count(*)::int from parent_match_totals()), 0, 'старый parent_match_totals тоже не возвращает ребёнка без согласия');
reset role;
update player_guardians set consent_revoked_at = null where player_id = k(31) and user_id = k(14);
reset role;

-- С4 статус только через журнал
select as_user(k(11));
select throws_ok($$select player_save(k(31), k(1), jsonb_build_object('full_name', 'Аня', 'group_id', k(21), 'status', 'inactive'), '{}'::jsonb)$$, '42501', 'status via player_set_status', 'форма игрока не переводит в бывшие');
select throws_ok($$update players set status = 'inactive' where id = k(31)$$, '42501', 'status via player_set_status', 'прямой update статуса отклоняется');
select lives_ok($$select player_save(k(31), k(1), jsonb_build_object('full_name', 'Аня Н.', 'group_id', k(21), 'status', 'active'), '{}'::jsonb)$$, 'форма без смены статуса сохраняется');
select throws_ok($$select player_save(null, k(1), jsonb_build_object('full_name', 'Новый', 'status', 'inactive'), '{}'::jsonb)$$, '42501', 'status via player_set_status', 'новый игрок из приложения не создаётся бывшим');
select lives_ok($$select player_save(null, k(1), jsonb_build_object('full_name', 'Новый', 'status', 'active'), '{}'::jsonb)$$, 'новый активный создаётся');
reset role;
select lives_ok($$update players set status = 'paused' where id = k(31)$$, 'скрипт владельца базы не ограничивается');
update players set status = 'active' where id = k(31);

-- С3 возврат той же записи, в том числе GUEST-
select as_user(k(11));
select lives_ok($$select player_set_status(k(32), 'active', '2026-12-15', null, null)$$, 'бывшего GUEST- можно вернуть');
select lives_ok($$select player_set_status(k(33), 'active', '2026-12-15', null, null)$$, 'бывшего можно вернуть без причины');
reset role;
select is((select status from players where id = k(33)), 'active', 'та же запись снова активна');
select is((select ends_on from players where id = k(33)), null, 'дата ухода снята');
select is((select count(*)::int from players where full_name = 'Боря'), 1, 'дубля игрока нет');
select is((select count(*)::int from player_guardians where player_id = k(33)), 1, 'привязка родителя сохранилась');

-- С2.5 страж: статус игрока меняет только player_set_status; player_save пишет status, но под ролью приложения его держит триггер (С4)
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname not in ('player_set_status', 'player_save')
              and p.prosrc ~* 'update\s+(public\.)?players\s+set[^;]*\mstatus\s*='), 0, 'никакая функция, кроме player_set_status, не меняет players.status');

select * from finish();
rollback;
