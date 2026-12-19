-- Откат 0340 (#707): прежние правила статусов, eq_parent_make_order (0238), my_children (0334).
-- Оставляем проверку клуба и пустой search_path: откат сценария не снимает ограничения доступа.
-- триггеры статуса и приглашений и player_exit_preview удаляются. Данные (статусы, журнал) не меняются.
begin;

drop trigger if exists players_status_guard on public.players;
drop function if exists public.players_status_guard();
drop trigger if exists match_invitations_former_guard on public.match_invitations;
drop function if exists public.match_invitations_former_guard();
drop function if exists public.player_exit_preview(uuid);

create or replace function public.player_set_status(p uuid, s text, d date, until date, note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  day date := coalesce(d, public.tbilisi_day(now()));
  club uuid := public.club_event_current_club();
begin
  if public.current_user_id() is null or not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if s not in ('active', 'paused', 'inactive') then raise exception 'invalid status'; end if;
  if until is not null and (s <> 'paused' or until < day) then raise exception 'invalid return date'; end if;
  update public.players
     set status = s,
         ends_on = case when s = 'inactive' then day else null end,
         starts_on = case when s = 'active' and starts_on is null then day else starts_on end
   where id = p and club_id = club;
  if not found then raise exception 'player not found'; end if;
  insert into public.player_status_log (player_id, status, on_date, until_on, comment, changed_by)
    values (p, s, day, until, nullif(trim(coalesce(note, '')), ''), public.current_user_id());
end $$;
revoke execute on function public.player_set_status(uuid, text, date, date, text) from public, anon, service_role;
grant execute on function public.player_set_status(uuid, text, date, date, text) to authenticated;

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

drop function if exists public.my_children() restrict;
create function public.my_children() returns table (player_id uuid, full_name text, group_id uuid, group_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name, p.group_id, gr.name
    from public.player_guardians g
    join public.players p on p.id = g.player_id
    left join public.groups gr on gr.id = p.group_id
   where g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, g.player_id)
   order by p.full_name, p.id;
end $$;
revoke execute on function public.my_children() from public, anon, service_role;
grant execute on function public.my_children() to authenticated;

commit;
