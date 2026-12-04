-- 0241: оповещение о заказах экипировки от родителей (продолжение #652). Условия: docs/acceptance/eq-order-alerts-2026-12-04.md.
--  * eq_digest_run(): ежедневная сводка админам клуба в Telegram (через очередь notifications / tg-notify): новые заказы родителей по позиции и размеру.
--    Только service_role (расписание pg_cron, db/ops/equipment_digest_cron.sql). Выключатель club_settings 'equipment.digest' (нет строки = выключено).
--  * Экран «К пошиву»: eq_sewing_summary() (сводка и детализация), eq_sewing_mark(line_ids, req) (передано в пошив), eq_sewing_unmark(batch) (снять последнюю передачу);
--    таблица equipment_sewing_batches (закрыта для клиентов), колонка equipment_order_lines.sewing_batch_id.
--  * Мгновенное сообщение на каждый родительский заказ: отложенный триггер, выключатель 'equipment.notify_each' (нет строки = выключено, в этом этапе не включаем).
-- Функции 0238 и админские eq_* не пересоздаются. Функции SECURITY DEFINER: search_path = public, pg_temp, объекты квалифицированы public.*.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторный запуск безопасен.

-- 1. Колонки и таблица передач.
-- Старые заказы считаются учтёнными: колонка добавляется со значением по умолчанию now() (существующие строки заполняются без срабатывания триггеров), затем default снимается.
alter table public.equipment_orders add column if not exists digest_sent_at timestamptz default now();
alter table public.equipment_orders alter column digest_sent_at drop default;

alter table public.equipment_order_events drop constraint if exists equipment_order_events_event_check;
alter table public.equipment_order_events add constraint equipment_order_events_event_check
  check (event in ('cancel', 'restore', 'recalc', 'forfeit', 'forfeit_reset', 'sewing_mark', 'sewing_unmark'));

create table if not exists public.equipment_sewing_batches (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  club_id uuid not null references public.clubs(id),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  created_by_name text,
  request_id uuid not null,
  qty int not null check (qty > 0),
  undone_at timestamptz,
  undone_by uuid,
  undone_by_name text,
  unique (created_by, request_id)
);
alter table public.equipment_sewing_batches enable row level security;
revoke all on public.equipment_sewing_batches from public, anon, authenticated, service_role;

alter table public.equipment_order_lines add column if not exists sewing_batch_id uuid references public.equipment_sewing_batches(id);
create index if not exists equipment_order_lines_sewing_idx on public.equipment_order_lines (sewing_batch_id) where sewing_batch_id is not null;

-- 2. Выключатели (нет строки = выключено).
create or replace function public.eq_digest_enabled(c uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select lower(btrim(value)) in ('on', 'true', '1', 'да') from public.club_settings where club_id = c and key = 'equipment.digest' and scope = '' limit 1), false)
$$;
create or replace function public.eq_notify_each_enabled(c uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select lower(btrim(value)) in ('on', 'true', '1', 'да') from public.club_settings where club_id = c and key = 'equipment.notify_each' and scope = '' limit 1), false)
$$;
revoke execute on function public.eq_digest_enabled(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.eq_notify_each_enabled(uuid) from public, anon, authenticated, service_role;

-- 3. Ежедневная сводка. Возвращает число поставленных в очередь сообщений.
-- Заказ входит в сводку один раз: digest_sent_at проставляется в той же транзакции, что и постановка в очередь (ошибка откатывает обе части).
create or replace function public.eq_digest_run() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c uuid; ids uuid[]; recips uuid[]; n int := 0; u uuid; r record;
  total int; ords int; cur_kit text; chunk text; acc text; rest int; cut boolean; body text;
begin
  for c in select id from public.clubs order by id loop
    if not public.eq_digest_enabled(c) then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended('eq_digest:' || c::text, 0));
    -- Получатели определяются ДО того, как заказы помечаются: нет получателей (нет админов или у всех отключены уведомления) — заказы остаются непомеченными
    -- и попадут в сводку после появления получателя. Строки получателей блокируются (for share): отключить уведомления между проверкой и постановкой нельзя.
    select array_agg(rc.id order by rc.id) into recips from (
      select x.id from public.users x
       where x.is_admin and x.notifications_enabled
         and (x.club_id = c or (x.club_id is null and (select count(*) from public.clubs) = 1))
       order by x.id for share) rc;
    if recips is null then continue; end if;
    with claimed as (
      update public.equipment_orders o set digest_sent_at = now()
       where o.club_id = c and o.source = 'parent' and o.status <> 'cancelled' and o.digest_sent_at is null
      returning o.id)
    select array_agg(id) into ids from claimed;
    if ids is null then continue; end if;
    select coalesce(sum(l.quantity), 0)::int, count(distinct l.order_id)::int into total, ords from public.equipment_order_lines l where l.order_id = any (ids);
    if total = 0 then continue; end if;

    acc := ''; cur_kit := null; rest := 0; cut := false;
    for r in
      select l.kit, l.size, sum(l.quantity)::int as qty
        from public.equipment_order_lines l
        left join public.equipment_sizes s on s.club_id = c and s.kit = l.kit and s.size = l.size
       where l.order_id = any (ids)
       group by l.kit, l.size, s.sort
       order by l.kit, (l.size is null), s.sort nulls last, l.size
    loop
      chunk := case when r.kit is distinct from cur_kit then r.kit || E'\n' else '' end
               || '  ' || coalesce(r.size, 'без размера') || ' — ' || r.qty::text || E'\n';
      if cut or length(acc) + length(chunk) > 3200 then
        cut := true; rest := rest + 1;
      else
        acc := acc || chunk; cur_kit := r.kit;
      end if;
    end loop;
    if rest > 0 then acc := acc || 'и ещё ' || rest::text || ' поз., смотрите «К пошиву»' || E'\n'; end if;
    body := '🧵 Заказы экипировки за сутки' || E'\n\n' || acc || E'\n'
            || 'Итого: ' || total::text || ' шт., заказов: ' || ords::text || E'\n'
            || 'Передать в пошив: приложение → Экипировка → К пошиву';

    foreach u in array recips loop
      perform public.enqueue_notification(u, 'eq_digest', body);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.eq_digest_run() from public, anon, authenticated, service_role;
grant execute on function public.eq_digest_run() to service_role;

-- 4. Мгновенное сообщение на каждый родительский заказ (выключено). Триггер отложенный: срабатывает в конце транзакции, когда строки заказа уже записаны.
-- Условие WHEN: события откладываются только для родительских заказов (остальные заказы и ALTER TABLE в одной транзакции не затрагиваются).
-- Любая ошибка перехватывается: заказ родителя из-за уведомления не откатывается.
create or replace function public.eq_notify_each_order() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid; body text;
begin
  if new.source is distinct from 'parent' or not public.eq_notify_each_enabled(new.club_id) then return null; end if;
  select string_agg(x.kit || coalesce(' ' || x.size, '') || ' × ' || x.qty::text, ', ' order by x.kit, (x.size is null), x.size) into body
    from (select l.kit, l.size, sum(l.quantity)::int as qty from public.equipment_order_lines l where l.order_id = new.id group by l.kit, l.size) x;
  if body is null then return null; end if;
  for u in
    select x.id from public.users x
     where x.is_admin and x.notifications_enabled
       and (x.club_id = new.club_id or (x.club_id is null and (select count(*) from public.clubs) = 1))
     order by x.id
  loop
    perform public.enqueue_notification(u, 'eq_order', 'Новый заказ экипировки: ' || body);
  end loop;
  return null;
exception when others then
  raise warning 'eq_notify_each_order: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.eq_notify_each_order() from public, anon, authenticated, service_role;
drop trigger if exists equipment_orders_notify_each on public.equipment_orders;
create constraint trigger equipment_orders_notify_each after insert on public.equipment_orders
  deferrable initially deferred for each row when (new.source = 'parent') execute function public.eq_notify_each_order();

-- 5. Правка позиции, размера или количества переданной строки снимает отметку: изменённую строку нужно передать заново.
create or replace function public.eq_sewing_lines_reset() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.sewing_batch_id is not null and new.sewing_batch_id is not distinct from old.sewing_batch_id
     and (new.kit is distinct from old.kit or new.size is distinct from old.size or new.quantity is distinct from old.quantity) then
    new.sewing_batch_id := null;
  end if;
  return new;
end $$;
revoke execute on function public.eq_sewing_lines_reset() from public, anon, authenticated, service_role;
drop trigger if exists equipment_lines_sewing_reset on public.equipment_order_lines;
create trigger equipment_lines_sewing_reset before update on public.equipment_order_lines
  for each row execute function public.eq_sewing_lines_reset();

-- 6. «К пошиву»: сводка. В список входят строки не отменённых заказов в статусах «Новый» и «Принят в заказ», ещё не переданные (заказы админа и родителей).
create or replace function public.eq_sewing_summary() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c uuid; res jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  with el as (
    select l.id, l.order_id, l.kit, l.size, l.quantity, o.player_id, o.inscription, o.number, o.source
      from public.equipment_order_lines l
      join public.equipment_orders o on o.id = l.order_id
     where o.club_id = c and o.status in ('new', 'accepted') and l.sewing_batch_id is null
  ), agg as (
    select el.kit, el.size, sum(el.quantity)::int as qty, count(distinct el.order_id)::int as orders, min(s.sort) as sort
      from el left join public.equipment_sizes s on s.club_id = c and s.kit = el.kit and s.size = el.size
     group by el.kit, el.size
  ), bat as (
    select b.id, b.seq, b.created_at, b.created_by_name, b.qty
      from public.equipment_sewing_batches b where b.club_id = c and b.undone_at is null order by b.seq desc limit 10
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('kit', a.kit, 'size', a.size, 'qty', a.qty, 'orders', a.orders) order by a.kit, (a.size is null), a.sort nulls last, a.size) from agg a), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_id', e.id, 'order_id', e.order_id, 'player', p.full_name, 'group', g.name, 'kit', e.kit, 'size', e.size,
                                                            'qty', e.quantity, 'inscription', e.inscription, 'number', e.number, 'source', e.source)
                                         order by e.kit, (e.size is null), e.size, p.full_name, e.id)
                         from el e left join public.players p on p.id = e.player_id left join public.groups g on g.id = p.group_id), '[]'::jsonb),
    'total_qty', coalesce((select sum(quantity) from el), 0)::int,
    'total_orders', (select count(distinct order_id) from el)::int,
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'created_at', b.created_at, 'by', b.created_by_name, 'qty', b.qty,
                                                              'can_undo', b.seq = (select max(seq) from bat)) order by b.seq desc) from bat b), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke execute on function public.eq_sewing_summary() from public, anon, authenticated, service_role;
grant execute on function public.eq_sewing_summary() to authenticated;

-- 7. «К пошиву»: отметка. Передаются идентификаторы строк, которые админ видел на экране (не «всё»). Всё или ничего, идемпотентно по (автор, req).
create or replace function public.eq_sewing_mark(line_ids uuid[], req uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := public.current_user_id();
  c uuid; ids uuid[]; n int; q int; bid uuid; who text;
  ex public.equipment_sewing_batches;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  if line_ids is null or cardinality(line_ids) = 0 or cardinality(line_ids) > 500 or array_position(line_ids, null) is not null then
    raise exception 'bad lines' using errcode = '22023';
  end if;
  select array_agg(distinct x) into ids from unnest(line_ids) x;
  who := (select display_name from public.users where id = uid);

  perform pg_advisory_xact_lock(hashtextextended('eq_sewing:' || c::text, 0));
  select * into ex from public.equipment_sewing_batches where created_by = uid and request_id = req;
  if found then
    if ex.club_id is distinct from c or ex.undone_at is not null then raise exception 'request id reused' using errcode = '22023'; end if;
    return jsonb_build_object('batch_id', ex.id, 'qty', ex.qty, 'duplicate', true);
  end if;

  -- заказы блокируются раньше строк (общий порядок с eq_cancel_order и правкой заказа)
  perform 1 from public.equipment_orders o
   where o.id in (select l.order_id from public.equipment_order_lines l where l.id = any (ids)) order by o.id for update;
  perform 1 from public.equipment_order_lines l where l.id = any (ids) order by l.id for update;

  select count(*) into n from public.equipment_order_lines l join public.equipment_orders o on o.id = l.order_id where l.id = any (ids) and o.club_id = c;
  if n <> cardinality(ids) then raise exception 'line not found' using errcode = '22023'; end if;
  if exists (select 1 from public.equipment_order_lines l join public.equipment_orders o on o.id = l.order_id where l.id = any (ids) and o.status = 'cancelled') then
    raise exception 'order cancelled' using errcode = '22023';
  end if;
  if exists (select 1 from public.equipment_order_lines l join public.equipment_orders o on o.id = l.order_id where l.id = any (ids) and o.status not in ('new', 'accepted')) then
    raise exception 'not eligible' using errcode = '22023';
  end if;
  if exists (select 1 from public.equipment_order_lines l where l.id = any (ids) and l.sewing_batch_id is not null) then
    raise exception 'already sent' using errcode = '22023';
  end if;

  select sum(l.quantity)::int into q from public.equipment_order_lines l where l.id = any (ids);
  insert into public.equipment_sewing_batches (club_id, created_by, created_by_name, request_id, qty) values (c, uid, who, req, q) returning id into bid;
  update public.equipment_order_lines set sewing_batch_id = bid where id = any (ids);
  insert into public.equipment_order_events (order_id, event, data, created_by, created_by_name)
  select l.order_id, 'sewing_mark', jsonb_build_object('batch_id', bid, 'qty', sum(l.quantity)::int, 'lines', jsonb_agg(l.id)), uid, who
    from public.equipment_order_lines l where l.id = any (ids) group by l.order_id;
  return jsonb_build_object('batch_id', bid, 'qty', q, 'duplicate', false);
end $$;
revoke execute on function public.eq_sewing_mark(uuid[], uuid) from public, anon, authenticated, service_role;
grant execute on function public.eq_sewing_mark(uuid[], uuid) to authenticated;

-- 8. «К пошиву»: снять последнюю неснятую передачу клуба. Строки отменённых заказов заморожены и остаются отмеченными (в список они не попадают).
create or replace function public.eq_sewing_unmark(batch uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := public.current_user_id();
  c uuid; who text; b public.equipment_sewing_batches; latest uuid; restored int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  who := (select display_name from public.users where id = uid);
  perform pg_advisory_xact_lock(hashtextextended('eq_sewing:' || c::text, 0));
  select * into b from public.equipment_sewing_batches where id = batch and club_id = c for update;
  if not found then raise exception 'batch not found' using errcode = '22023'; end if;
  if b.undone_at is not null then raise exception 'already undone' using errcode = '22023'; end if;
  select x.id into latest from public.equipment_sewing_batches x where x.club_id = c and x.undone_at is null order by x.seq desc limit 1;
  if latest is distinct from b.id then raise exception 'not latest' using errcode = '22023'; end if;

  perform 1 from public.equipment_orders o
   where o.id in (select l.order_id from public.equipment_order_lines l where l.sewing_batch_id = b.id) order by o.id for update;
  with u as (
    update public.equipment_order_lines l set sewing_batch_id = null
      from public.equipment_orders o
     where o.id = l.order_id and l.sewing_batch_id = b.id and o.status <> 'cancelled'
    returning l.id, l.order_id, l.quantity
  ), ev as (
    insert into public.equipment_order_events (order_id, event, data, created_by, created_by_name)
    select u.order_id, 'sewing_unmark', jsonb_build_object('batch_id', b.id, 'qty', sum(u.quantity)::int, 'lines', jsonb_agg(u.id)), uid, who
      from u group by u.order_id
    returning 1
  )
  select count(*)::int into restored from u;
  update public.equipment_sewing_batches set undone_at = now(), undone_by = uid, undone_by_name = who where id = b.id;
  return jsonb_build_object('batch_id', b.id, 'restored', restored);
end $$;
revoke execute on function public.eq_sewing_unmark(uuid) from public, anon, authenticated, service_role;
grant execute on function public.eq_sewing_unmark(uuid) to authenticated;
