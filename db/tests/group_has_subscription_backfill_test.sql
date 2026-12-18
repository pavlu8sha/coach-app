-- pgTAP: ручное заполнение и откат #1008; исполняем фактические ops-скрипты.
\set preview `cat db/ops/readonly-group-has-subscription-1008.sql`
\set backfill `cat db/ops/group-has-subscription-1008.sql`
\set undo `cat db/ops/rollback-group-has-subscription-1008.sql`
begin;
create extension if not exists pgtap;
select plan(15);

create function pg_temp.flag_id(n int) returns uuid language sql immutable as $$
  select ('a1008000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
insert into public.clubs(id, name) values (pg_temp.flag_id(90), 'В клубе 1'), (pg_temp.flag_id(91), 'В клубе 2');
insert into public.groups(id, club_id, name, has_subscription)
select pg_temp.flag_id(v.n), pg_temp.flag_id(v.club), v.name, v.val
from (values
  (1, 90, 'U9-A', null::boolean),
  (2, 90, 'Индивидуальные / Вратарские', null),
  (3, 90, ' Индивидуальные / Вратарские ', null),
  (4, 90, 'Индивидуальные U11', null),
  (5, 90, E'\tИндивидуальные / Вратарские', null),
  (6, 90, 'U12-A', false),
  (7, 90, 'U13-A', null),
  (8, 90, 'U14-A', null),
  (9, 91, 'U9-A', null),
  (10, 90, 'Индивидуальные', true)
) v(n, club, name, val);

create function pg_temp.capture_group_flag_preview(stmt text) returns void language plpgsql as $$
begin
  execute 'create temporary table subscription_preview on commit drop as ' || stmt;
end
$$;
create function pg_temp.run_group_flag_op(stmt text, items jsonb) returns jsonb language plpgsql as $$
declare result jsonb;
begin
  execute replace(stmt, '$items$[]$items$', quote_literal(items::text)) into result;
  return result;
end
$$;

select pg_temp.capture_group_flag_preview(:'preview');
select is((select proposed from subscription_preview where id = pg_temp.flag_id(1)), true, 'обычная группа получает true');
select is((select proposed from subscription_preview where id = pg_temp.flag_id(2)), false, 'точное имя получает false');
select is((select count(*)::int from subscription_preview where id in (pg_temp.flag_id(3), pg_temp.flag_id(4), pg_temp.flag_id(5))
  and proposed is null and backfill_item is null and reason like '%расходятся%'), 3, 'пробелы, табуляция и неточный префикс требуют ручного решения');
select is((select count(*)::int from subscription_preview where id in (pg_temp.flag_id(6), pg_temp.flag_id(10))
  and current = proposed and backfill_item is null), 2, 'ранее заданные true и false не включаются в заполнение');
select is(pg_temp.run_group_flag_op(:'backfill', '[]'), '[]'::jsonb, 'пустое подтверждение не вносит изменений');
select is(pg_temp.run_group_flag_op(:'undo', '[]'), '[]'::jsonb, 'пустой откат не вносит изменений');

-- Группа менялась после предпросмотра, даже если одна и та же классификация.
update public.groups set location = 'Другое место' where id = pg_temp.flag_id(8);
-- Попытка выдать предварительное согласие в обход расхождений по имени и чужого непустого флага.
create temporary table subscription_backfill_input on commit drop as
select (select jsonb_agg(backfill_item) from subscription_preview
        where id in (pg_temp.flag_id(1), pg_temp.flag_id(2), pg_temp.flag_id(7), pg_temp.flag_id(8)))
    || (select jsonb_agg(jsonb_build_object('id', g.id, 'has_subscription', x.val,
                 'row_version', g.xmin::text || ':' || g.ctid::text))
        from public.groups g join (values (3, false), (4, true), (5, false), (6, true), (10, false)) x(n, val)
          on g.id = pg_temp.flag_id(x.n)) as items;
create temporary table subscription_backfill_result on commit drop as
select pg_temp.run_group_flag_op(:'backfill', i.items) as items from subscription_backfill_input i;
select is((select array_agg((x->>'id')::uuid order by x->>'id') from subscription_backfill_result r
  cross join jsonb_array_elements(r.items) x), array[pg_temp.flag_id(1), pg_temp.flag_id(2), pg_temp.flag_id(7)],
  'результат для отката содержит только реально изменённые записи');
select is((select array_agg((x->>'has_subscription')::boolean order by x->>'id') from subscription_backfill_result r
  cross join jsonb_array_elements(r.items) x), array[true, false, true], 'результат содержит новые значения true и false');
select is((select count(*)::int from public.groups where id in (pg_temp.flag_id(3), pg_temp.flag_id(4), pg_temp.flag_id(5), pg_temp.flag_id(8), pg_temp.flag_id(9))
  and has_subscription is null), 5, 'неоднозначные, изменённые после просмотра и несогласованные группы остались пустыми');
select is(pg_temp.run_group_flag_op(:'backfill', (select items from subscription_backfill_input)), '[]'::jsonb,
  'повторное заполнение по тому же подтверждению ничего не меняет');

-- Изменение и обратная запись того же значения после заполнения не дают откату затереть ручное решение.
update public.groups set has_subscription = false where id = pg_temp.flag_id(7);
update public.groups set has_subscription = true where id = pg_temp.flag_id(7);
select is(pg_temp.run_group_flag_op(:'undo', (select items from subscription_backfill_result)),
  jsonb_build_array(pg_temp.flag_id(1), pg_temp.flag_id(2)), 'откат вернул только неизменённые после заполнения группы');
select is((select count(*)::int from public.groups where id in (pg_temp.flag_id(1), pg_temp.flag_id(2)) and has_subscription is null),
  2, 'назначения true и false вернулись в null');
select is((select has_subscription from public.groups where id = pg_temp.flag_id(7)), true,
  'откат не затёр последующее решение с тем же значением');
select is((select array_agg(has_subscription order by id) from public.groups where id in (pg_temp.flag_id(6), pg_temp.flag_id(10))),
  array[false, true], 'откат не тронул ручные значения, заданные до заполнения');
select is(pg_temp.run_group_flag_op(:'undo', (select items from subscription_backfill_result)), '[]'::jsonb,
  'повторный откат ничего не меняет');

select * from finish();
rollback;
