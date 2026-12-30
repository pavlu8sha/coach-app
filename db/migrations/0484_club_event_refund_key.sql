-- 0484 (#1228): закрытие ключа возврата за мероприятие, когда ответ на возврат потерян. Условия и контракт для WEB: docs/acceptance/club-event-refund-key-0484.md.
--  * club_event_refund_finalize: возврат записан -> его ID; не записан -> ключ закрыт навсегда, и запоздавший запрос с ним получает отказ.
--  * Возврат и закрытие берут одну блокировку на пару «клуб + ключ», поэтому исход всегда один.
-- Данные не пересчитываются. Нужна 0479. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
-- После 0484 не применять 0479 повторно: она вернет тела без проверки ключа (preflight покажет 0484 как UNKNOWN, тогда применить 0484 еще раз).
-- Откат: db/ops/rollback-0484-club-event-refund-key.sql (отказывает, пока есть ключи, закрытые за последние сутки).
begin;
set local lock_timeout = '5s';

create table if not exists public.club_event_refund_cancellations (
  club_id uuid not null references public.clubs(id) on delete cascade,
  request_id uuid not null,
  cancelled_at timestamptz not null default now(),
  primary key (club_id, request_id)
);
alter table public.club_event_refund_cancellations enable row level security;
revoke all on table public.club_event_refund_cancellations from public, anon, authenticated, service_role;
comment on table public.club_event_refund_cancellations is 'Закрытые ключи возвратов за мероприятия (0484): возврат с таким ключом не записывается. Только через club_event_refund_finalize.';

-- Вызывается до любых других блокировок: сначала ключ, потом мероприятие, участник, платеж и касса.
create or replace function public.club_event_refund_key(p_club uuid, p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('event_refund_key:' || p_club::text || ':' || p_request::text, 484));
  if exists (select 1 from public.club_event_refund_cancellations x where x.club_id = p_club and x.request_id = p_request) then
    raise exception 'refund request cancelled' using errcode = '55000';
  end if;
  -- Уникальность ключа в таблице действует в пределах сотрудника, а закрытие отвечает за весь клуб.
  if exists (select 1 from public.service_payments sp join public.club_events e on e.id = sp.ref_id
              where sp.kind = 'event' and sp.op = 'refund' and sp.request_id = p_request and e.club_id = p_club
                and sp.recorded_by is distinct from public.current_user_id()) then
    raise exception 'request id reused' using errcode = '22023';
  end if;
end $$;
revoke all on function public.club_event_refund_key(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.club_event_refund_finalize(p_event uuid, p_player uuid, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid; ec uuid; r public.service_payments; at_ timestamptz;
begin
  c := public.club_event_assert_admin();
  -- Ответ читается после ожидания блокировки: нужен свежий снимок.
  if pg_catalog.current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception 'refund requires read committed' using errcode = '0A000';
  end if;
  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
  select e.club_id into ec from public.club_events e where e.id = p_event;
  if not found then raise exception 'event not found' using errcode = 'P0002'; end if;
  if ec <> c then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('event_refund_key:' || c::text || ':' || p_request::text, 484));
  select sp.* into r from public.service_payments sp
   where sp.request_id = p_request and sp.kind = 'event' and sp.op = 'refund' and sp.ref_id = p_event and sp.player_id = p_player;
  if found then
    return jsonb_build_object('state', 'recorded', 'refund_id', r.id, 'payment_id', r.cancels, 'amount', -r.amount, 'method', r.method, 'paid_on', r.paid_on, 'reason', r.note);
  end if;
  select x.cancelled_at into at_ from public.club_event_refund_cancellations x where x.club_id = c and x.request_id = p_request;
  if not found then
    if exists (select 1 from public.service_payments sp where sp.request_id = p_request and public.club_of_player(sp.player_id) = c) then
      raise exception 'request id reused' using errcode = '22023';
    end if;
    insert into public.club_event_refund_cancellations (club_id, request_id) values (c, p_request) returning cancelled_at into at_;
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (public.current_user_id(), 'club_event.refund_key_cancel', 'club_events', p_event, jsonb_build_object('player_id', p_player, 'request_id', p_request));
  end if;
  return jsonb_build_object('state', 'cancelled', 'refund_id', null, 'cancelled_at', at_);
end $$;
revoke all on function public.club_event_refund_finalize(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.club_event_refund_finalize(uuid, uuid, uuid) to authenticated;

-- Одна строка в телах 0479: проверка ключа сразу после проверки, что он задан. Триггер держит правило и для вставки мимо функции.
do $m$
declare r record; f oid; def text; acl aclitem[];
begin
  for r in select * from (values
    ('public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)', $q$  if p_request is null then raise exception 'request id required' using errcode = '22023'; end if;
$q$, $q$  perform public.club_event_refund_key(c, p_request);
$q$),
    ('public.service_payments_event_refund_guard()', $q$  if new.request_id is null then raise exception 'request id required' using errcode = '22023'; end if;
$q$, $q$  perform public.club_event_refund_key(c, new.request_id);
$q$)) v(sig, was, add_) loop
    f := to_regprocedure(r.sig);
    if f is null then raise exception '0484: нет функции %, сначала 0479', r.sig using errcode = '55000'; end if;
    def := pg_get_functiondef(f);
    if position(r.was || r.add_ in def) > 0 then continue; end if;
    if length(def) - length(replace(def, r.was, '')) <> length(r.was) or position('club_event_refund_key' in def) > 0 then
      raise exception '0484: % изменена, место для проверки ключа не найдено', r.sig using errcode = '55000'; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    execute replace(def, r.was, r.was || r.add_);
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception '0484: права % изменились', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
commit;
