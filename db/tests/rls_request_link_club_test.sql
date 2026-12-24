-- pgTAP: запрос на привязку только к ребёнку своего клуба (0454). Условия: docs/FIRST_CLUB_LIMITS_ACCEPTANCE.md, П1-П4.
begin;
create extension if not exists pgtap;
select plan(13);
insert into consent_versions (version) values ('draft-2026-10') on conflict do nothing;
create function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0454-' || lpad(n::text, 12, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб А 0454'), (k(2), 'Клуб Б 0454');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(11), 945411, 'Админ А', true, k(1)), (k(12), 945412, 'Админ Б', true, k(2)),
  (k(21), 945421, 'Родитель А', false, k(1)), (k(22), 945422, 'Родитель без клуба', false, null);
-- база сама ставит клуб, если он один (users_default_club); здесь клубов минимум два
update users set club_id = null where id = k(22);
insert into groups (id, club_id, name) values (k(31), k(1), 'U9'), (k(32), k(2), 'U9');
insert into players (id, club_id, group_id, full_name) values (k(41), k(1), k(31), 'Свой Ребёнок'), (k(42), k(2), k(32), 'Чужой Ребёнок');

create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function k(int), as_user(uuid) to authenticated, anon;

select as_user(k(21));
select throws_ok($$select request_link(k(42), 'draft-2026-10')$$, 'P0001', 'player not found', '[public.request_link(uuid,text)] cross-club: П1: ребёнок другого клуба отклонён');
select throws_ok($$select request_link(k(49), 'draft-2026-10')$$, 'P0001', 'player not found', 'П1: несуществующий ребёнок даёт тот же ответ');
reset role;
select is((select count(*)::int from link_requests where player_id = k(42)), 0, 'П2: запроса нет');
select is((select count(*)::int from notifications where user_id in (k(11), k(12))), 0, 'П2: администраторы обоих клубов уведомления не получили');

select as_user(k(21));
select lives_ok($$select request_link(k(41), 'draft-2026-10')$$, '[public.request_link(uuid,text)] direct: П3: ребёнок своего клуба, запрос принят');
select throws_ok($$select request_link(k(41), 'нет-такой')$$, 'P0001', 'consent required', 'П3: согласие проверяется как раньше');
reset role;
select is((select count(*)::int from link_requests where player_id = k(41) and user_id = k(21) and status = 'pending'), 1, 'П3: запрос ждёт решения');
select is((select count(*)::int from notifications where user_id = k(11) and kind = 'link_request'), 1, 'П3: администратор своего клуба уведомлён');

select as_user(k(22));
select throws_ok($$select request_link(k(41), 'draft-2026-10')$$, 'P0001', 'player not found', 'П1: человек без клуба запрос не подаёт');
reset role;

-- Уже поданный запрос, который подтвердили, повторный вызов старого клиента не меняет и второй не создаёт
update link_requests set status = 'approved', decided_at = now(), decided_by = k(11) where player_id = k(41);
create temp table was as select * from link_requests where player_id = k(41);
select as_user(k(21));
select is(request_link(k(41), 'draft-2026-10'), (select id from link_requests where player_id = k(41)), 'П3: повтор возвращает тот же запрос');
reset role;
select results_eq('select * from link_requests where player_id = k(41)', 'select * from was', '[public.request_link(uuid,text)] legacy: решённый запрос повторным вызовом не изменён');
select ok(not has_function_privilege('anon', 'public.request_link(uuid,text)', 'execute')
  and has_function_privilege('authenticated', 'public.request_link(uuid,text)', 'execute'), 'П4: права прежние');
select ok((select prosecdef and proconfig = array['search_path=""'] and position('link_pending_limit' in prosrc) > 0
  from pg_proc where oid = 'public.request_link(uuid,text)'::regprocedure), 'П4: definer, пустой search_path и блокировка 0342 на месте');
select * from finish();
rollback;
