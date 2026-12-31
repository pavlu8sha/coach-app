-- pgTAP: ручное заполнение и откат признака участия в матчах (#1008, этап 3); исполняем фактические ops-скрипты.
\set preview `cat db/ops/readonly-group-plays-matches-1008.sql`
\set backfill `cat db/ops/group-plays-matches-1008.sql`
\set undo `cat db/ops/rollback-group-plays-matches-1008.sql`
begin;
create extension if not exists pgtap;
select lower('И') = 'и' and 'ИНДИВИДУАЛЬНЫЕ' ~* 'индивидуальн' as locale_ok \gset
\if :locale_ok
select plan(14);
\else
select plan(4);
\endif

create function pg_temp.gid(n int) returns uuid language sql immutable as $$ select ('b0477000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into clubs (id, name) values (pg_temp.gid(90), 'Клуб 1'), (pg_temp.gid(91), 'Клуб 2');
insert into groups (id, club_id, name, plays_matches)
select pg_temp.gid(v.n), pg_temp.gid(v.club), v.name, v.val from (values
  (1, 90, 'U9-A', null::boolean),
  (2, 90, 'Индивидуальные / Вратарские', null),
  (3, 90, 'ВРАТАРСКИЕ', null),
  (4, 90, 'weekends', null),
  (5, 90, 'Isani', null),
  (6, 90, 'U12-A', false),
  (7, 90, 'U13-A', null),
  (8, 90, 'U14-A', null),
  (9, 91, 'Isani', null),
  (10, 90, 'Isani U11-B', null)
) v(n, club, name, val);
-- матчи есть у Isani и у команды «Isani U11» (название без буквы) клуба 1; в клубе 2 у одноименной группы матчей нет
insert into matches (club_id, played_on, team, opponent) values
  (pg_temp.gid(90), '2026-12-01', 'Isani', 'Соперник'), (pg_temp.gid(90), '2026-12-02', 'Isani U11', 'Соперник');

create function pg_temp.capture(stmt text) returns void language plpgsql as $$
begin execute 'create temporary table pm_preview on commit drop as ' || stmt; end $$;
create function pg_temp.run_op(stmt text, items jsonb) returns jsonb language plpgsql as $$
declare result jsonb;
begin
  execute replace(stmt, '$items$[]$items$', quote_literal(items::text)) into result;
  return result;
end $$;
select pg_temp.capture(:'preview');
\if :locale_ok
select is((select array_agg(proposed order by id) from pm_preview where id in (pg_temp.gid(1), pg_temp.gid(2), pg_temp.gid(3), pg_temp.gid(4), pg_temp.gid(9))),
  array[true, false, false, false, false], '7: предложение повторяет прежнее правило по названию');
select is((select count(*)::int from pm_preview where id in (pg_temp.gid(5), pg_temp.gid(10)) and proposed is null and backfill_item is null and team_matches = 1 and reason like '%решить вручную%'),
  2, '7: по названию не играет, но матчи есть: решает владелец');
select is((select count(*)::int from pm_preview where id = pg_temp.gid(6) and current is false and backfill_item is null), 1, '8: заданный признак не заполняется');
select is(pg_temp.run_op(:'backfill', '[]'), '[]'::jsonb, '8: пустое подтверждение ничего не меняет');
select is(pg_temp.run_op(:'undo', '[]'), '[]'::jsonb, '8: пустой откат ничего не меняет');

update groups set location = 'Другое место' where id = pg_temp.gid(8);
create temporary table pm_input on commit drop as
select (select jsonb_agg(backfill_item) from pm_preview where id in (pg_temp.gid(1), pg_temp.gid(2), pg_temp.gid(7), pg_temp.gid(8)))
    || (select jsonb_agg(jsonb_build_object('id', g.id, 'plays_matches', x.val, 'row_version', g.xmin::text || ':' || g.ctid::text))
          from groups g join (values (3, true), (5, false), (6, true)) x(n, val) on g.id = pg_temp.gid(x.n)) as items;
create temporary table pm_result on commit drop as select pg_temp.run_op(:'backfill', items) as items from pm_input;
select is((select jsonb_agg(x -> 'id' order by x ->> 'id') from pm_result, jsonb_array_elements(items) x),
  jsonb_build_array(pg_temp.gid(1), pg_temp.gid(2), pg_temp.gid(7)), '8: в результате только измененные группы');
select is((select array_agg(plays_matches order by id) from groups where id in (pg_temp.gid(1), pg_temp.gid(2), pg_temp.gid(7))), array[true, false, true], '8: значения записаны');
select is((select count(*)::int from groups where id in (pg_temp.gid(3), pg_temp.gid(4), pg_temp.gid(5), pg_temp.gid(8), pg_temp.gid(9)) and plays_matches is null),
  5, '8: спорные, противоречащие правилу, измененные и несогласованные остались пустыми');
select is((select plays_matches from groups where id = pg_temp.gid(6)), false, '8: ручное значение не перезаписано');
select is(pg_temp.run_op(:'backfill', (select items from pm_input)), '[]'::jsonb, '8: повтор ничего не меняет');

update groups set plays_matches = false where id = pg_temp.gid(7);
update groups set plays_matches = true where id = pg_temp.gid(7);
select is(pg_temp.run_op(:'undo', (select items from pm_result)), jsonb_build_array(pg_temp.gid(1), pg_temp.gid(2)), '8: откат только неизмененных групп');
select is((select count(*)::int from groups where id in (pg_temp.gid(1), pg_temp.gid(2)) and plays_matches is null), 2, '8: признаки снова пусты');
select is((select plays_matches from groups where id = pg_temp.gid(7)), true, '8: последующее решение не затерто');
select is(pg_temp.run_op(:'undo', (select items from pm_result)), '[]'::jsonb, '8: повторный откат ничего не меняет');
\else
select is((select count(*)::int from pm_preview where backfill_item is not null), 0, 'локаль без кириллицы: предложений нет');
select is((select count(*)::int from pm_preview where current is null and proposed is not null), 0, 'локаль без кириллицы: группы не классифицируются');
select is((select count(distinct reason)::int from pm_preview where reason like 'Локаль базы не поддерживает%'), 1, 'предпросмотр объясняет отказ');
select is(pg_temp.run_op(:'backfill', (select jsonb_agg(jsonb_build_object('id', g.id, 'plays_matches', true, 'row_version', g.xmin::text || ':' || g.ctid::text)) from groups g where g.id = pg_temp.gid(1))),
  '[]'::jsonb, 'подставленный JSON ничего не записывает');
\endif
select * from finish();
rollback;
