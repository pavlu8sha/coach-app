-- 0479 (#1228): возврат за мероприятие. Условия и контракты для WEB: docs/acceptance/club-event-refunds-0479.md.
-- Заменяет подготовленную, но не выпущенную 0344 (#1229); 0344 не применять.
--  * Записывается только уже возвращенная сумма: отдельная строка service_payments (kind 'event', op 'refund', сумма с минусом), cancels = исходный платеж.
--    Исходный платеж, статус участия и цена не меняются. Приложение деньги не переводит.
--  * Наличные: выдача в #719 (cash_refund_issue) создается той же транзакцией, поэтому касса не учитывает возврат дважды.
--  * Засчитанное = платежи минус возвраты: карточка, долги администратора и родителя. Отмененная запись долга не дает (0347).
--  * Касса, доходы, бюджет, выгрузка и история родителя уже читают эту строку и не меняются.
-- Данные не пересчитываются. Нужны 0204, 0210, 0286, 0305, 0325, 0326, 0347, 0442. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
-- Повторное применение безопасно. Откат: db/ops/rollback-0479-club-event-refunds.sql (отказывает, если возвраты уже записаны).
begin;
set local lock_timeout = '5s';

do $m$ declare s text; begin
  foreach s in array array['public.cash_refund_issue(text,uuid,numeric,text,uuid)', 'public.cash_settlement_overview()', 'owner_private.cash_state(uuid)', 'public.club_event_assert_admin()'] loop
    if to_regprocedure(s) is null then raise exception '0479: нет функции %', s using errcode = '55000'; end if;
  end loop;
end $m$;

-- Отмена платежа по-прежнему одна на платеж; возвратов мероприятия по одному платежу может быть несколько.
alter table public.service_payments drop constraint if exists service_payments_cancels_key;
create unique index if not exists service_payments_single_reversal on public.service_payments (cancels) where cancels is not null and op <> 'refund';
create index if not exists service_payments_refund_source on public.service_payments (cancels) where op = 'refund';
alter table public.service_payments drop constraint if exists service_payments_event_op_check;
alter table public.service_payments add constraint service_payments_event_op_check check (kind <> 'event'
  or (op = 'payment' and cancels is null and note is null)
  or (op = 'refund' and cancels is not null and note is not null and request_id is not null));
alter table public.service_payments drop constraint if exists service_payments_op_kind_check;
alter table public.service_payments add constraint service_payments_op_kind_check check ((op <> 'opening_balance' or kind = 'equipment')
  and (op <> 'refund' or (kind = 'equipment' and cancels is null) or (kind = 'event' and cancels is not null)));

-- Правила возврата держит триггер: они действуют при любой вставке, не только через функцию.
create or replace function public.service_payments_event_refund_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c uuid; ev public.club_events; src public.service_payments; done numeric;
begin
  c := public.club_event_assert_admin();
  -- Сумма прежних возвратов читается после блокировки платежа: нужен свежий снимок.
  if pg_catalog.current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception 'refund requires read committed' using errcode = '0A000';
  end if;
  if new.request_id is null then raise exception 'request id required' using errcode = '22023'; end if;
  if new.amount is null or new.amount >= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if pg_catalog.length(pg_catalog.btrim(coalesce(new.note, ''))) not between 3 and 200 then raise exception 'refund reason required' using errcode = '22023'; end if;
  perform public.service_method_ok(new.method);
  select * into ev from public.club_events where id = new.ref_id for share;
  if not found or ev.status = 'deleted' then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ev.club_id <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.club_event_participants where event_id = new.ref_id and player_id = new.player_id for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  select * into src from public.service_payments where id = new.cancels and kind = 'event' and op = 'payment' and ref_id = new.ref_id and player_id = new.player_id for update;
  if not found then raise exception 'refund source unavailable' using errcode = '22023'; end if;
  if src.method is distinct from new.method then raise exception 'refund method mismatch' using errcode = '22023'; end if;
  if new.paid_on is null or new.paid_on < src.paid_on or new.paid_on > public.tbilisi_day((select public.club_tz()), now()) then raise exception 'bad refund date' using errcode = '22023'; end if;
  select coalesce(-sum(r.amount), 0) into done from public.service_payments r where r.cancels = src.id and r.op = 'refund';
  if -new.amount > src.amount - done then raise exception 'refund exceeds remainder' using errcode = '22023'; end if;
  return new;
end $$;
revoke all on function public.service_payments_event_refund_guard() from public, anon, authenticated, service_role;
drop trigger if exists service_payments_event_guard on public.service_payments;
create trigger service_payments_event_guard before insert on public.service_payments
  for each row when (new.op is distinct from 'refund') execute function public.service_payments_event_guard();
drop trigger if exists service_payments_event_refund_guard on public.service_payments;
create trigger service_payments_event_refund_guard before insert on public.service_payments
  for each row when (new.kind = 'event' and new.op = 'refund') execute function public.service_payments_event_refund_guard();

-- Платежи участника: остаток и сколько может записать вошедший сейчас. Касса клуба читается один раз и только при наличных с остатком.
create or replace function public.club_event_refund_state(p_club uuid, p_event uuid, p_player uuid)
returns table(payment_id uuid, paid_on date, method text, amount numeric, refunded numeric, remaining numeric, available numeric, blocked text)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); recv boolean := owner_private.cash_is_owner(); allowed boolean; free numeric := 0; st jsonb := '{}';
begin
  if exists (select 1 from public.service_payments sp where sp.kind = 'event' and sp.ref_id = p_event and sp.player_id = p_player and sp.op = 'payment' and sp.method = 'Наличные'
              and sp.amount > coalesce((select -sum(r.amount) from public.service_payments r where r.cancels = sp.id and r.op = 'refund'), 0)) then
    -- Те же условия, что в cash_refund_issue: клуб получателя передач или явный клуб администратора.
    if recv then allowed := owner_private.cash_receiver_club() = p_club;
    else allowed := exists (select 1 from public.users u where u.id = me and u.club_id = p_club); end if;
    select coalesce(sum(greatest(s.amount - s.confirmed - s.reserved, 0)) filter (where s.holder_id = me), 0),
           coalesce(jsonb_object_agg(s.sid, case when not (allowed and (recv or s.holder_id is not distinct from me)) then 'cash_not_yours' when s.disputed then 'cash_disputed' else 'ok' end)
             filter (where s.stype = 'service_payments' and s.kind = 'event' and s.player_id = p_player), '{}')
      into free, st from owner_private.cash_state(p_club) s;
    if recv and allowed then free := owner_private.cash_receiver_free(p_club); end if;
  end if;
  return query
  select x.id, x.paid_on, x.method, x.amount, x.done, x.amount - x.done,
         case when x.why is null then case when x.method = 'Наличные' then least(x.amount - x.done, free) else x.amount - x.done end else 0 end, x.why
    from (select sp.id, sp.paid_on, sp.method, sp.amount, d.done,
                 case when sp.amount <= d.done then 'refunded'
                      when sp.method is null or sp.method not in ('Наличные', 'Перевод') then 'method_unknown'
                      when sp.method = 'Перевод' then null
                      when coalesce(st ->> sp.id::text, 'cash_not_yours') <> 'ok' then coalesce(st ->> sp.id::text, 'cash_not_yours')
                      when free <= 0 then 'cash_no_balance' end as why
            from public.service_payments sp
            cross join lateral (select coalesce(-sum(r.amount), 0) as done from public.service_payments r where r.cancels = sp.id and r.op = 'refund') d
           where sp.kind = 'event' and sp.ref_id = p_event and sp.player_id = p_player and sp.op = 'payment') x
   order by x.paid_on, x.id;
end $$;
revoke all on function public.club_event_refund_state(uuid, uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.club_event_refund_sources(p_event uuid, p_player uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid; ev public.club_events; pt public.club_event_participants; price numeric; gross numeric; refunded numeric; pays jsonb;
begin
  c := public.club_event_assert_admin();
  select * into ev from public.club_events where id = p_event;
  if not found or ev.status = 'deleted' then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ev.club_id <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into pt from public.club_event_participants where event_id = p_event and player_id = p_player;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  select coalesce(sum(s.amount), 0), coalesce(sum(s.refunded), 0), coalesce(jsonb_agg(jsonb_build_object(
           'payment_id', s.payment_id, 'paid_on', s.paid_on, 'method', s.method, 'amount', s.amount, 'refunded', s.refunded, 'remaining', s.remaining,
           'available', s.available, 'blocked', s.blocked,
           'refunds', coalesce((select jsonb_agg(jsonb_build_object('refund_id', r.id, 'amount', -r.amount, 'paid_on', r.paid_on, 'method', r.method, 'reason', r.note, 'recorded_by_name', u.display_name)
                                                 order by r.paid_on, r.id)
                                  from public.service_payments r left join public.users u on u.id = r.recorded_by where r.cancels = s.payment_id and r.op = 'refund'), '[]'::jsonb))
         order by s.paid_on, s.payment_id), '[]'::jsonb)
    into gross, refunded, pays from public.club_event_refund_state(c, p_event, p_player) s;
  price := coalesce(pt.individual_price, ev.base_price);
  return jsonb_build_object('price', price, 'gross', gross, 'refunded', refunded, 'counted', gross - refunded,
    'debt', case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(price - gross + refunded, 0) end,
    'participant_status', pt.status, 'payments', pays);
end $$;
revoke all on function public.club_event_refund_sources(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.club_event_refund_sources(uuid, uuid) to authenticated;

-- Порядок блокировок: мероприятие, участник, исходный платеж, затем L1–L4 кассы внутри cash_refund_issue.
-- Участника первым блокируют и club_event_pay, и payment_method_change (ниже), поэтому они не проходят одновременно с возвратом.
create or replace function public.club_event_record_refund(p_event uuid, p_player uuid, p_payment uuid, p_amount numeric, p_method text, p_date date, p_reason text,
  p_request uuid, p_cash_issued_by_me boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid; me uuid := public.current_user_id(); ev public.club_events; old public.service_payments; s record; rid uuid;
        m text := pg_catalog.btrim(p_method); why text := pg_catalog.btrim(coalesce(p_reason, ''));
begin
  c := public.club_event_assert_admin();
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 100000000 or p_amount <> round(p_amount, 2) then raise exception 'bad amount' using errcode = '22023'; end if;
  if pg_catalog.length(why) not between 3 and 200 then raise exception 'refund reason required' using errcode = '22023'; end if;
  perform public.service_method_ok(m);
  if m = 'Наличные' and p_cash_issued_by_me is not true then raise exception 'cash issuer confirmation required' using errcode = '22023'; end if;
  select * into ev from public.club_events where id = p_event for share;
  if not found or ev.status = 'deleted' then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ev.club_id <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.club_event_participants where event_id = p_event and player_id = p_player for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  select * into old from public.service_payments where recorded_by = me and request_id = p_request;
  if found then
    if old.kind = 'event' and old.op = 'refund' and old.ref_id = p_event and old.player_id = p_player and old.cancels = p_payment
       and old.amount = -p_amount and old.method = m and old.paid_on = p_date and old.note = why then return old.id; end if;
    raise exception 'request id reused' using errcode = '22023';
  end if;
  if m = 'Наличные' then
    select x.* into s from public.club_event_refund_state(c, p_event, p_player) x where x.payment_id = p_payment;
    if found and s.method = m then
      if s.blocked like 'cash%' then raise exception 'cash issuer unavailable' using errcode = '55000'; end if;
      if p_amount > s.available and p_amount <= s.remaining then raise exception 'insufficient free balance' using errcode = '22023'; end if;
    end if;
  end if;
  -- Платеж, остаток, способ и дату проверяет service_payments_event_refund_guard.
  insert into public.service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method, note, request_id)
    values ('event', p_event, p_player, 'refund', -p_amount, p_payment, p_date, m, why, p_request) returning id into rid;
  if m = 'Наличные' then perform public.cash_refund_issue('service_payments', rid, p_amount, why, p_request); end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (me, 'club_event.refund', 'service_payments', rid, jsonb_build_object('payment_id', p_payment, 'amount', p_amount, 'paid_on', p_date, 'method', m, 'reason', why));
  return rid;
end $$;
revoke all on function public.club_event_record_refund(uuid, uuid, uuid, numeric, text, date, text, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.club_event_record_refund(uuid, uuid, uuid, numeric, text, date, text, uuid, boolean) to authenticated;

-- Точечные замены в действующих телах: другое место или другое число мест означает чужую правку, миграция отказывает целиком.
do $m$
declare r record; f oid; def text; n int; acl aclitem[];
begin
  for r in select * from (values
    ('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)', 2, $q$sp.player_id = p_player and sp.op = 'payment'), 0)$q$, $q$sp.player_id = p_player and sp.op in ('payment', 'refund')), 0)$q$),
    ('public.club_event_participant_set_price(uuid,numeric,text)', 1, $q$sp.player_id = pt.player_id and sp.op = 'payment'), 0)$q$, $q$sp.player_id = pt.player_id and sp.op in ('payment', 'refund')), 0)$q$),
    ('public.club_event_get(uuid)', 1, $q$sp.player_id = x.player_id and sp.op = 'payment'), 0) as counted$q$, $q$sp.player_id = x.player_id and sp.op in ('payment', 'refund')), 0) as counted$q$),
    ('public.club_event_participants_list(uuid,text)', 1, $q$'counted', b.counted,$q$, $q$'counted', b.counted, 'gross', b.gross, 'refunded', b.gross - b.counted,$q$),
    ('public.club_event_participants_list(uuid,text)', 1, $q$select coalesce(sum(sp.amount), 0) as counted from$q$, $q$select coalesce(sum(sp.amount), 0) as counted, coalesce(sum(sp.amount) filter (where sp.op = 'payment'), 0) as gross from$q$),
    ('public.club_event_participants_list(uuid,text)', 1, $q$sp.player_id = pt.player_id and sp.op = 'payment') b$q$, $q$sp.player_id = pt.player_id and sp.op in ('payment', 'refund')) b$q$),
    ('public.club_dues()', 1, $q$and x.player_id = pt.player_id and x.op = 'payment') pm on true$q$, $q$and x.player_id = pt.player_id and x.op in ('payment', 'refund')) pm on true$q$),
    ('public.parent_dues()', 1, $q$and x.player_id = pt.player_id and x.op = 'payment') pm on true$q$, $q$and x.player_id = pt.player_id and x.op in ('payment', 'refund')) pm on true$q$),
    ('public.parent_dues_with_payment_status()', 1, $q$and x.player_id = pt.player_id and x.op = 'payment') pm on true$q$, $q$and x.player_id = pt.player_id and x.op in ('payment', 'refund')) pm on true$q$),
    ('public.payment_method_source(text,uuid)', 1, $q$exists (select 1 from public.service_payments r where r.cancels = x.id)$q$, $q$exists (select 1 from public.service_payments r where r.cancels = x.id and r.op <> 'refund')$q$),
    ('public.payment_method_source(text,uuid)', 1, $q$and r.amount < 0 and r.cancels is null)$q$, $q$and r.amount < 0 and (r.cancels is null or (r.op = 'refund' and r.cancels = x.id)))$q$),
    ('public.payment_method_change(text,uuid,text,text)', 1, $q$where v.session_id = s.ref and v.player_id = s.player for update;
  end if;$q$, $q$where v.session_id = s.ref and v.player_id = s.player for update;
  elsif s.kind = 'event' then
    perform 1 from public.club_event_participants p where p.event_id = s.ref and p.player_id = s.player for update;
  end if;$q$)
  ) v(sig, cnt, was, now_) loop
    f := to_regprocedure(r.sig);
    if f is null then raise exception '0479: нет функции %', r.sig using errcode = '55000'; end if;
    def := pg_get_functiondef(f);
    if position(r.now_ in def) > 0 and position(r.was in replace(def, r.now_, '')) = 0 then continue; end if;
    n := (length(def) - length(replace(def, r.was, ''))) / length(r.was);
    if n <> r.cnt then raise exception '0479: % изменена, место найдено % раз вместо %', r.sig, n, r.cnt using errcode = '55000'; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    execute replace(def, r.was, r.now_);
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception '0479: права % изменились', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;

-- club_event_participant_set_price переводится на пустой search_path (правило #919), как остальные функции мероприятий в 0347.
do $m$
declare f oid := to_regprocedure('public.club_event_participant_set_price(uuid,numeric,text)'); def text;
begin
  def := regexp_replace(pg_get_functiondef(f), '(?<![\w.''])(club_event_assert_admin|club_event_participants|club_event_price_log|club_events|service_payments|current_user_id)\M', 'public.\1', 'g');
  if def <> pg_get_functiondef(f) then execute def; end if;
  alter function public.club_event_participant_set_price(uuid, numeric, text) set search_path = '';
end $m$;
commit;
