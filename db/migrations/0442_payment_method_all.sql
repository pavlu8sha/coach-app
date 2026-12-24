-- 0442 (#1322): «Изменить способ оплаты» для всех видов платежей из журнала, а не только для абонементов.
-- Условия: docs/PAYMENT_METHOD_ALL_ACCEPTANCE.md. Требует 0284, 0325, 0326, 0410. Откат: db/ops/rollback-0442-payment-method-all.sql.
--  * payment_method_change: администратор своего клуба меняет «Наличные» на «Перевод» или обратно у одной проводки. Абонементы идут в прежнюю payment_set_method (0410).
--  * Сумма, дата, автор, долг и филиал не меняются. Старый и новый способ, автор и время правки пишет журнал payment_history_audit.
--  * Отказ без изменений: проводка отменена или возвращена, входит в передачу кассы, в выдачу возврата, или за ней закреплен держатель наличных; оплата гостя сбора (#1325).
--  * camp_payments: разрешена правка только способа (раньше запрещалась любая), остальное по-прежнему неизменяемо; правка пишется в журнал.
--  * Отмена платежа с уже устаревшим способом отклоняется, чтобы касса не разошлась.
--  * Отмена взноса матча и события записывает способ отменяемой оплаты. Раньше он оставался пустым: «Наличные» и «Перевод» за день не уменьшались,
--    а возврат наличных нельзя было закрыть в кассе. Старые строки не правятся.
-- Строки данных миграция не меняет. Применять целиком, сначала db/ops/preflight.sql.
begin;

-- Одна проводка со всем, что нужно для решения. Клуб — клуб самой операции, как в cash_sources (0326).
create or replace function public.payment_method_source(p_source text, p_id uuid)
returns table (club uuid, player uuid, kind text, ref uuid, method text, recorded_by uuid, payable boolean, cancelled boolean, refunded boolean)
language sql stable security definer set search_path = '' as $$
  select c.club_id, x.player_id, 'camp', x.participant_id, x.method, x.recorded_by, x.amount > 0 and x.kind in ('booking', 'payment'),
         exists (select 1 from public.camp_payments r where r.legacy_ref = 'cancel:' || x.id::text),
         exists (select 1 from public.camp_payments r where r.participant_id = x.participant_id and r.amount < 0 and coalesce(r.legacy_ref, '') not like 'cancel:%')
    from public.camp_payments x join public.camps c on c.id = x.camp_id where p_source = 'camp_payments' and x.id = p_id
  union all
  select m.club_id, x.player_id, 'match', x.match_id, x.method, x.recorded_by, x.amount > 0 and x.cancels is null,
         exists (select 1 from public.match_payments r where r.cancels = x.id), false
    from public.match_payments x join public.matches m on m.id = x.match_id where p_source = 'match_payments' and x.id = p_id
  union all
  select t.club_id, x.player_id, 'tournament', x.tournament_id, x.method, x.recorded_by, x.amount > 0 and x.cancels is null,
         exists (select 1 from public.tournament_payments r where r.cancels = x.id), false
    from public.tournament_payments x join public.tournaments t on t.id = x.tournament_id where p_source = 'tournament_payments' and x.id = p_id
  union all
  select pl.club_id, x.player_id, x.kind, x.ref_id, x.method, x.recorded_by, x.amount > 0 and x.op = 'payment' and x.cancels is null,
         exists (select 1 from public.service_payments r where r.cancels = x.id),
         exists (select 1 from public.service_payments r where r.kind = x.kind and r.ref_id = x.ref_id and r.player_id = x.player_id and r.amount < 0 and r.cancels is null)
    from public.service_payments x join public.players pl on pl.id = x.player_id where p_source = 'service_payments' and x.id = p_id
$$;
revoke execute on function public.payment_method_source(text, uuid) from public, anon, authenticated, service_role;

create or replace function public.payment_method_change(p_source text, p_id uuid, p_new text, p_old text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_club uuid; s record; v_holder uuid;
begin
  if public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  v_club := public.club_event_current_club();
  if v_club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_source is null or p_source not in ('payments', 'camp_payments', 'match_payments', 'tournament_payments', 'service_payments') then
    raise exception 'bad source' using errcode = '22023';
  end if;
  if p_source = 'payments' then return public.payment_set_method(p_id, p_new, p_old); end if;
  if pg_catalog.current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception 'payment correction requires read committed' using errcode = '0A000';
  end if;
  if p_new is null or p_new not in ('Наличные', 'Перевод') or p_old is null or p_old not in ('Наличные', 'Перевод') then
    raise exception 'bad method' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = pg_catalog.to_regclass('public.' || p_source) and t.tgname = p_source || '_history_audit'
      and t.tgfoid = pg_catalog.to_regprocedure('public.payment_history_audit()') and t.tgenabled in ('O', 'A') and not t.tgisinternal) then
    raise exception 'payment history audit not installed' using errcode = '55000';
  end if;
  select * into s from public.payment_method_source(p_source, p_id);
  if not found or s.club is distinct from v_club then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if s.player is null then raise exception 'guest payment' using errcode = '22023'; end if;
  if not s.payable then raise exception 'not a payment' using errcode = '22023'; end if;

  -- L0: та же строка, которую первой блокируют оплата, отмена и возврат этого вида. Пока правка не закончена, они ждут, и наоборот.
  if p_source = 'camp_payments' then
    perform 1 from public.camps c where c.id = (select x.camp_id from public.camp_participants x where x.id = s.ref) for update;
    perform 1 from public.camp_participants x where x.id = s.ref for update;
  elsif p_source = 'match_payments' then
    perform 1 from public.match_fees f where f.match_id = s.ref and f.player_id = s.player for update;
  elsif p_source = 'tournament_payments' then
    perform 1 from public.tournament_fees f where f.tournament_id = s.ref and f.player_id = s.player for update;
  elsif s.kind = 'equipment' then
    perform 1 from public.players pl where pl.id = (select o.player_id from public.equipment_orders o where o.id = s.ref) for update;
    perform 1 from public.equipment_orders o where o.id = s.ref for update;
  elsif s.kind = 'individual' then
    perform 1 from public.individual_bookings b where b.session_id = s.ref and b.player_id = s.player for update;
  elsif s.kind = 'extra' then
    perform 1 from public.extra_bookings b where b.session_id = s.ref and b.player_id = s.player for update;
  elsif s.kind = 'visit' then
    perform 1 from public.session_guests g where g.session_id = s.ref and g.player_id = s.player for update;
  elsif s.kind = 'own_visit' then
    perform 1 from public.own_visits v where v.session_id = s.ref and v.player_id = s.player for update;
  end if;
  -- L2 держатель, L4 источник: порядок и ключи те же, что в 0325 и 0410.
  v_holder := coalesce((select a.holder_id from owner_private.cash_holder_assignments a where a.source_type = p_source and a.source_id = p_id), s.recorded_by);
  if v_holder is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cash_holder:' || v_holder::text, 719));
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source || ':' || p_id::text, 719));

  select * into s from public.payment_method_source(p_source, p_id);
  if not found or s.club is distinct from v_club then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if s.cancelled then raise exception 'payment cancelled' using errcode = '22023'; end if;
  if s.refunded then raise exception 'payment refunded' using errcode = '55000'; end if;
  if s.method is distinct from p_old then raise exception 'payment changed' using errcode = '40001'; end if;
  if s.method = p_new then return pg_catalog.jsonb_build_object('id', p_id, 'changed', false); end if;
  if exists (select 1 from owner_private.cash_handover_items i where i.source_type = p_source and i.source_id = p_id) then
    raise exception 'payment cash handover' using errcode = '55000';
  end if;
  if exists (select 1 from owner_private.cash_refund_allocations a where a.kind = 'source' and a.source_type = p_source and a.source_id = p_id) then
    raise exception 'payment cash refund allocation' using errcode = '55000';
  end if;
  if exists (select 1 from owner_private.cash_holder_assignments a where a.source_type = p_source and a.source_id = p_id) or s.recorded_by is distinct from v_holder then
    raise exception 'payment cash holder assigned' using errcode = '55000';
  end if;
  -- Общий триггер журнала обращается к audit_log без схемы: временная таблица с этим именем увела бы запись мимо журнала (как в 0410).
  if pg_catalog.to_regclass('pg_temp.audit_log') is not null then
    raise exception 'payment history audit shadowed' using errcode = '55000';
  end if;

  if p_source = 'camp_payments' then update public.camp_payments x set method = p_new where x.id = p_id;
  elsif p_source = 'match_payments' then update public.match_payments x set method = p_new where x.id = p_id;
  elsif p_source = 'tournament_payments' then update public.tournament_payments x set method = p_new where x.id = p_id;
  else
    update public.service_payments x set method = p_new where x.id = p_id;
    -- Способ показывается и в самой записи на занятие: держим его равным проводке.
    if s.kind = 'extra' then update public.extra_bookings b set method = p_new where b.session_id = s.ref and b.player_id = s.player and b.paid and b.method = p_old;
    elsif s.kind = 'visit' then update public.session_guests g set method = p_new where g.session_id = s.ref and g.player_id = s.player and g.paid and g.method = p_old;
    elsif s.kind = 'own_visit' then update public.own_visits v set method = p_new where v.session_id = s.ref and v.player_id = s.player and v.paid and v.method = p_old;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('id', p_id, 'changed', true);
end $$;
revoke execute on function public.payment_method_change(text, uuid, text, text) from public, anon, service_role;
grant execute on function public.payment_method_change(text, uuid, text, text) to authenticated;

-- Журнал оплат сборов: правка только способа; все остальное неизменяемо, как в 0165.
create or replace function public.camp_payments_history_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (pg_catalog.to_jsonb(old) - 'method') = (pg_catalog.to_jsonb(new) - 'method')
     and old.method in ('Наличные', 'Перевод') and new.method in ('Наличные', 'Перевод') then return new; end if;
  raise exception 'immutable' using errcode = 'P0001';
end $$;
revoke execute on function public.camp_payments_history_guard() from public, anon, authenticated, service_role;
create or replace trigger camp_payments_immutable before update or delete on public.camp_payments for each row execute function public.camp_payments_history_guard();
create or replace trigger camp_payments_history_audit after update on public.camp_payments for each row execute function public.payment_history_audit();

-- Отмена берет способ отменяемой проводки. Если его исправили, пока отмена ждала, отмена со старым способом не записывается.
create or replace function public.payment_reversal_method_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare src uuid; m text;
begin
  if tg_table_name = 'camp_payments' then
    src := substring(pg_catalog.to_jsonb(new)->>'legacy_ref' from '^cancel:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$')::uuid;
  else src := (pg_catalog.to_jsonb(new)->>'cancels')::uuid; end if;
  if src is null or new.method is null or new.method not in ('Наличные', 'Перевод') then return new; end if;
  execute pg_catalog.format('select x.method from public.%I x where x.id = $1', tg_table_name) into m using src;
  if m in ('Наличные', 'Перевод') and m <> new.method then raise exception 'payment changed' using errcode = '40001'; end if;
  return new;
end $$;
revoke execute on function public.payment_reversal_method_guard() from public, anon, authenticated, service_role;
create or replace trigger camp_payments_reversal_method before insert on public.camp_payments for each row execute function public.payment_reversal_method_guard();
create or replace trigger match_payments_reversal_method before insert on public.match_payments for each row execute function public.payment_reversal_method_guard();
create or replace trigger tournament_payments_reversal_method before insert on public.tournament_payments for each row execute function public.payment_reversal_method_guard();
create or replace trigger service_payments_reversal_method before insert on public.service_payments for each row execute function public.payment_reversal_method_guard();

-- Точечная правка действующего текста: добавлен только способ. Таблицы и функции в них уже названы полностью, поэтому search_path можно сделать пустым.
do $m$
declare r record; f oid; def text; old_s text; new_s text; n int;
begin
  for r in select * from (values ('public.match_cancel_payment(uuid)', 'match_payments', 'match_id'), ('public.event_cancel_payment(uuid)', 'tournament_payments', 'tournament_id')) v(sig, tbl, ref) loop
    f := to_regprocedure(r.sig);
    if f is null then raise exception '0442: нет функции %', r.sig using errcode = '55000'; end if;
    -- На рабочей базе тела функций с CRLF (вставка из Windows): переводы строк приводим к LF, иначе двухстрочный образец не найдется.
    def := replace(pg_get_functiondef(f), chr(13), '');
    old_s := format($q$insert into public.%s (%s, player_id, amount, paid_on, comment, cancels)
    values (p.%s, p.player_id, -p.amount, current_date, 'Отмена оплаты', payid)$q$, r.tbl, r.ref, r.ref);
    new_s := format($q$insert into public.%s (%s, player_id, amount, paid_on, comment, cancels, method)
    values (p.%s, p.player_id, -p.amount, current_date, 'Отмена оплаты', payid, p.method)$q$, r.tbl, r.ref, r.ref);
    old_s := replace(old_s, chr(13), ''); new_s := replace(new_s, chr(13), '');
    if position(new_s in def) = 0 then
      n := (length(def) - length(replace(def, old_s, ''))) / length(old_s);
      if n <> 1 then raise exception '0442: % изменена, запись отмены найдена % раз', r.sig, n using errcode = '55000'; end if;
      execute replace(def, old_s, new_s);
    end if;
    execute format('alter function %s set search_path = %L', r.sig, '');
  end loop;
end $m$;
commit;
