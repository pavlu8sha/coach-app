-- 0238 (#652): заказ экипировки родителем на сервере. Условия: docs/acceptance/eq-652-stage4-parent-create-order-2026-12-03.md.
-- Новые функции:
--  * eq_parent_create_order(p, lines, insc, num, req): заказ одного ребёнка родителем (статус «Новый», source = 'parent');
--  * eq_parent_create_batch(items, req): пакет заказов на нескольких детей одного родителя, всё или ничего;
--  * eq_parent_make_order(...) и eq_parent_batch_key(...): внутренние (у клиентов нет права);
--  * таблица equipment_order_batches: отпечаток исходного состава пакета по паре (автор, ключ пакета); закрыта для клиентов.
-- Родитель не передаёт цену, рассрочку, итог, локацию и статус: цена из каталога, локация по группе ребёнка (eq_player_location, 0237),
-- размер из списка позиции (eq_size_assert, 0237), итог и скидка комплекта считает сервер (eq_bundle_auto, 0208).
-- Приём заказов выключен: включает настройка club_settings 'equipment.parent_order' ('on', 'true', '1', 'да'); без строки выключено.
-- Функции SECURITY DEFINER: search_path = '' (пусто), все объекты квалифицированы как public.*.
-- Админские eq_create_order / eq_edit_* и существующие таблицы и права не меняются. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.

-- Идентичность пакета (ревью #935): для пары «автор + ключ пакета» сервер хранит отпечаток исходного состава (дети, строки, надписи, номера).
-- Запись создаётся в той же транзакции, что и заказы пакета: при ошибке откатывается вместе с ними. Таблица закрыта: RLS без политик, прав у клиентов нет.
create table if not exists public.equipment_order_batches (
  created_by uuid not null,
  request_id uuid not null,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  primary key (created_by, request_id)
);
alter table public.equipment_order_batches enable row level security;
revoke all on public.equipment_order_batches from public, anon, authenticated, service_role;

-- Ключ заказа ребёнка в пакете: детерминированно из ключа пакета и ребёнка.
create or replace function public.eq_parent_batch_key(req uuid, p uuid) returns uuid
language sql immutable security definer set search_path = '' as $$ select md5(req::text || ':' || p::text)::uuid $$;
revoke execute on function public.eq_parent_batch_key(uuid, uuid) from public, anon, authenticated, service_role;

-- Внутренняя: один заказ ребёнка. Порядок: вход, блокировка ребёнка и доступ родителя (всегда), форма запроса, повтор по ключу (возврат прежнего заказа
-- без проверки выключателя и каталога; другой ребёнок, состав, надпись или номер под тем же ключом отклоняются), для нового запроса выключатель, каталог и размеры, запись.
create or replace function public.eq_parent_make_order(p uuid, lines jsonb, insc text, num text, req uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.current_user_id();
  c uuid; sw boolean; l jsonb; q int; kk text; sz text; pr numeric; tot numeric := 0; oid uuid; loc text;
  norm jsonb := '[]'::jsonb;
  ins text := nullif(btrim(insc), '');
  nm text := nullif(btrim(num), '');
  ex public.equipment_orders;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- ребёнок блокируется первым (общий порядок блокировок с админскими функциями)
  select club_id into c from public.players where id = p for update;
  if c is null or c is distinct from public.club_event_current_club() or not public.parent_access_ok(uid, p) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  if coalesce(jsonb_typeof(lines), '') <> 'array' or jsonb_array_length(lines) = 0 then raise exception 'no items' using errcode = '22023'; end if;
  if jsonb_array_length(lines) > 20 then raise exception 'too many lines' using errcode = '22023'; end if;
  if length(coalesce(ins, '')) > 40 then raise exception 'bad inscription' using errcode = '22023'; end if;
  if length(coalesce(nm, '')) > 40 then raise exception 'bad number' using errcode = '22023'; end if;

  -- Форма состава (не зависит от каталога): [позиция, размер, количество]; принимаются только kit, size, quantity.
  for l in select * from jsonb_array_elements(lines) loop
    if jsonb_typeof(l) <> 'object' then raise exception 'bad line' using errcode = '22023'; end if;
    if l->'quantity' is null or jsonb_typeof(l->'quantity') = 'null' then
      q := 1;
    elsif jsonb_typeof(l->'quantity') = 'number' and (l->>'quantity') ~ '^[0-9]{1,3}$' then
      q := (l->>'quantity')::int;
    else
      raise exception 'bad quantity' using errcode = '22023';
    end if;
    if q < 1 or q > 10 then raise exception 'bad quantity' using errcode = '22023'; end if;
    norm := norm || jsonb_build_array(jsonb_build_array(coalesce(btrim(l->>'kit'), ''), coalesce(btrim(l->>'size'), ''), q));
  end loop;

  -- Повтор проверяется ДО изменяемых условий (выключатель, каталог, список размеров): уже созданный заказ возвращается как был,
  -- если у родителя по-прежнему есть доступ к ребёнку (проверен выше). Один и тот же ключ одного автора обрабатывается по очереди.
  perform pg_advisory_xact_lock(hashtextextended('eq_parent_make_order:' || uid::text || ':' || req::text, 0));
  select * into ex from public.equipment_orders where created_by = uid and request_id = req;
  if found then
    if ex.player_id is distinct from p
       or ex.inscription is distinct from ins or ex.number is distinct from nm
       or (select coalesce(jsonb_agg(x order by x), '[]'::jsonb)
             from (select jsonb_build_array(kit, coalesce(size, ''), quantity) as x from public.equipment_order_lines where order_id = ex.id) s)
          is distinct from (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from jsonb_array_elements(norm) as x) then
      raise exception 'request id reused' using errcode = '22023';
    end if;
    return jsonb_build_object('order_id', ex.id, 'location_missing', ex.location is null, 'duplicate', true);
  end if;

  -- Новый запрос: выключатель, затем каталог и список размеров по текущим данным.
  select coalesce((select lower(btrim(value)) in ('on', 'true', '1', 'да') from public.club_settings where club_id = c and key = 'equipment.parent_order' limit 1), false) into sw;
  if not sw then raise exception 'parent order disabled' using errcode = '55000'; end if;
  for l in select * from jsonb_array_elements(norm) loop
    if public.eq_price(c, l->>0, current_date) is null then raise exception 'kit not in catalog' using errcode = '22023'; end if;
    perform public.eq_size_assert(c, l->>0, l->>1);
  end loop;
  perform public.eq_bundle_assert_ready();

  loc := public.eq_player_location(p);
  insert into public.equipment_orders (club_id, player_id, ordered_on, inscription, number, installment, total, paid, location, request_id, discount_forfeited, status, source)
  values (c, p, current_date, ins, nm, false, 0, 0, loc, req, false, 'new', 'parent') returning id into oid;
  for l in select * from jsonb_array_elements(norm) loop
    pr := public.eq_price(c, l->>0, current_date);
    q := (l->>2)::int;
    insert into public.equipment_order_lines (order_id, kit, size, quantity, unit_price) values (oid, l->>0, l->>1, q, pr);
    tot := tot + pr * q;
  end loop;
  update public.equipment_orders set total = tot where id = oid;
  insert into public.equipment_order_status_history (order_id, status, changed_by, changed_by_name)
  values (oid, 'new', uid, (select display_name from public.users where id = uid));
  perform public.eq_bundle_auto(p, 'create');
  return jsonb_build_object('order_id', oid, 'location_missing', loc is null, 'duplicate', false);
end $$;
revoke execute on function public.eq_parent_make_order(uuid, jsonb, text, text, uuid) from public, anon, authenticated, service_role;

create or replace function public.eq_parent_create_order(p uuid, lines jsonb, insc text, num text, req uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return public.eq_parent_make_order(p, lines, insc, num, req);
end $$;
revoke execute on function public.eq_parent_create_order(uuid, jsonb, text, text, uuid) from public, anon, service_role;
grant execute on function public.eq_parent_create_order(uuid, jsonb, text, text, uuid) to authenticated;

-- Пакет: items = [{player_id, lines, inscription, number}], 1…10 детей, один ребёнок один раз; всё или ничего (одна транзакция).
-- Дети обрабатываются по возрастанию идентификатора (нет взаимных блокировок у двух пакетов с общим ребёнком), ответ в порядке входа.
create or replace function public.eq_parent_create_batch(items jsonb, req uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.current_user_id();
  n int; it jsonb; pid uuid; r jsonb; fp text; fp_old text;
  ids uuid[] := '{}'::uuid[];
  keys uuid[] := '{}'::uuid[];
  res jsonb := '{}'::jsonb;
  outv jsonb := '[]'::jsonb;
  dup boolean := true;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(jsonb_typeof(items), '') <> 'array' or jsonb_array_length(items) = 0 then raise exception 'no items' using errcode = '22023'; end if;
  n := jsonb_array_length(items);
  if n > 10 then raise exception 'too many children' using errcode = '22023'; end if;
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  for it in select * from jsonb_array_elements(items) loop
    if jsonb_typeof(it) <> 'object' or coalesce(it->>'player_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
      raise exception 'bad item' using errcode = '22023';
    end if;
    pid := (it->>'player_id')::uuid;
    if pid = any(ids) then raise exception 'duplicate player' using errcode = '22023'; end if;
    ids := ids || pid;
    keys := keys || public.eq_parent_batch_key(req, pid);
  end loop;

  -- Отпечаток состава пакета: дети по возрастанию идентификатора, строки по возрастанию, надпись и номер без пробелов по краям (пустые = NULL).
  -- Количество нормализуется как при создании строки: отсутствующее поле и JSON null означают 1 (nullif сводит jsonb null к SQL NULL).
  select md5(coalesce(jsonb_agg(jsonb_build_object('p', x.pid, 'l', x.ls, 'i', x.ins, 'n', x.nm) order by x.pid)::text, '')) into fp
  from (select (e->>'player_id')::uuid as pid,
               case when jsonb_typeof(e->'lines') = 'array' then
                 (select coalesce(jsonb_agg(w order by w), '[]'::jsonb) from (
                    select jsonb_build_array(coalesce(btrim(l->>'kit'), ''), coalesce(btrim(l->>'size'), ''), coalesce(nullif(l->'quantity', 'null'::jsonb), '1'::jsonb)) as w
                    from jsonb_array_elements(e->'lines') l where jsonb_typeof(l) = 'object') q)
               else to_jsonb('invalid'::text) end as ls,
               nullif(btrim(e->>'inscription'), '') as ins, nullif(btrim(e->>'number'), '') as nm
        from jsonb_array_elements(items) e) x;

  -- Один ключ пакета одного автора обрабатывается по очереди; повтор возможен только с тем же составом.
  perform pg_advisory_xact_lock(hashtextextended('eq_parent_create_batch:' || uid::text || ':' || req::text, 0));
  select fingerprint into fp_old from public.equipment_order_batches where created_by = uid and request_id = req;
  if found then
    if fp_old is distinct from fp then raise exception 'request id reused' using errcode = '22023'; end if;
  else
    -- Заказы по ключам пакета без записи отпечатка (другим путём) значат изменившийся состав.
    if exists (select 1 from public.equipment_orders where created_by = uid and request_id = any(keys)) then
      raise exception 'request id reused' using errcode = '22023';
    end if;
    insert into public.equipment_order_batches (created_by, request_id, fingerprint) values (uid, req, fp);
  end if;

  for it in select e from jsonb_array_elements(items) e order by (e->>'player_id')::uuid loop
    pid := (it->>'player_id')::uuid;
    r := public.eq_parent_make_order(pid, it->'lines', it->>'inscription', it->>'number', public.eq_parent_batch_key(req, pid));
    res := res || jsonb_build_object(pid::text, r);
    if (r->>'duplicate')::boolean is not true then dup := false; end if;
  end loop;
  for it in select * from jsonb_array_elements(items) loop
    pid := (it->>'player_id')::uuid;
    r := res->(pid::text);
    outv := outv || jsonb_build_array(jsonb_build_object('player_id', pid, 'order_id', r->>'order_id', 'location_missing', (r->>'location_missing')::boolean));
  end loop;
  return jsonb_build_object('orders', outv, 'duplicate', dup);
end $$;
revoke execute on function public.eq_parent_create_batch(jsonb, uuid) from public, anon, service_role;
grant execute on function public.eq_parent_create_batch(jsonb, uuid) to authenticated;
