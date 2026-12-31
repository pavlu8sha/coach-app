-- 0347 (#1234): отмененная запись или отмененное мероприятие больше не дают долга в списке участников, итогах мероприятия и повторе платежа.
-- Условия: docs/acceptance/club-event-cancellation-1234.md. Тесты: db/tests/rls_club_event_cancelled_debt_test.sql, db/tests/migration_0347_club_event_cancelled_debt.sh.
-- Откат: db/ops/rollback-0347-club-event-cancelled-debt.sql. Требует 0202, 0204, 0210, 0211.
--  * Меняется только расчет при чтении. Цены, платежи, возвраты, переплата и журнал не трогаются, строки данных не меняются.
--  * pay_state остается историческим; новое поле obligation_cancelled говорит, что требовать остаток нельзя.
--  * Правка точечная, поверх действующего текста функций: порядок с 0429 (часовой пояс клуба) любой, повторное применение ничего не меняет.
--  * Измененные функции и триггер платежей переведены на пустой search_path (правило #919).
-- Применять целиком, сначала db/ops/preflight.sql.
begin;
do $m$
declare r record; def text; cur text; n int; f oid; acl aclitem[];
begin
  for r in select * from (values
    ('public.club_event_participants_list(uuid,text)', array[
      $q$'debt', greatest(coalesce(pt.individual_price, ev.base_price) - b.counted, 0),$q$,
      $q$'debt', case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(coalesce(pt.individual_price, ev.base_price) - b.counted, 0) end,$q$,
      $q$'overpay', greatest(b.counted - coalesce(pt.individual_price, ev.base_price), 0),$q$,
      $q$'overpay', greatest(b.counted - coalesce(pt.individual_price, ev.base_price), 0),
             'obligation_cancelled', (ev.status = 'cancelled' or pt.status = 'cancelled'),$q$]),
    ('public.club_event_get(uuid)', array[
      $q$coalesce(sum(greatest(b.price - b.counted, 0)), 0)$q$,
      $q$coalesce(sum(greatest(b.price - b.counted, 0)) filter (where e.status <> 'cancelled' and b.participant_status <> 'cancelled'), 0)$q$,
      $q$and sp.op = 'payment'), 0) as counted$q$,
      $q$and sp.op = 'payment'), 0) as counted, x.status as participant_status$q$]),
    ('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)', array[
      $q$'debt', greatest(price - counted, 0), 'overpay', greatest(counted - price, 0), 'overpay_added', null$q$,
      $q$'debt', case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(price - counted, 0) end, 'overpay', greatest(counted - price, 0), 'overpay_added', null$q$]),
    ('public.service_payments_event_guard()', array[]::text[])
  ) v(sig, edits) loop
    f := to_regprocedure(r.sig);
    if f is null then raise exception '0347: нет функции %, сначала 0202, 0204, 0210, 0211', r.sig using errcode = '55000'; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    def := pg_get_functiondef(f); cur := def;
    for i in 1 .. coalesce(array_length(r.edits, 1), 0) / 2 loop
      if position(r.edits[2 * i] in def) > 0 then continue; end if;
      n := (length(def) - length(replace(def, r.edits[2 * i - 1], ''))) / length(r.edits[2 * i - 1]);
      if n <> 1 then raise exception '0347: % изменена, место расчета долга найдено % раз', r.sig, n using errcode = '55000'; end if;
      def := replace(def, r.edits[2 * i - 1], r.edits[2 * i]);
    end loop;
    -- Все таблицы и функции схемы public называются полностью: временная таблица с тем же именем не подменит их.
    def := regexp_replace(def, '(?<![\w.''])(club_event_assert_admin|club_event_current_club|club_event_participants|club_event_groups|club_events|service_payments|service_method_ok|current_user_id|tbilisi_day|players|groups)\M', 'public.\1', 'g');
    if def <> cur then execute def; end if;
    execute format('alter function %s set search_path = %L', r.sig, '');
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception '0347: права % изменились', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
commit;
