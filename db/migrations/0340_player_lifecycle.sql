-- 0340 (#707, docs/PLAYER_LIFECYCLE_ACCEPTANCE.md): жизненный цикл игрока «Активный / Пауза / Бывший».
-- Статусы в базе прежние (active / paused / inactive), данные не меняются. «Пробный» = открытая заявка (trials), решение Павла 17.12.
-- 1) player_set_status: клуб администратора, причина ухода обязательна (3–200 символов), повтор того же статуса ничего не пишет.
-- 2) Статус меняется только через player_set_status: триггер отказывает роли приложения (player_save, прямой update);
--    новый игрок из приложения только активный. SQL-скрипты владельца базы не ограничиваются.
-- 3) Бывшему: нет нового заказа экипировки родителем, нет приглашения на матч и ответа по приглашению.
-- Без begin/commit, как 0226 и 0266: тест применяет миграцию повторно внутри своей транзакции (умолчания Supabase).
-- 4) player_exit_preview: что у игрока осталось в будущем (для формы ухода). 5) my_children отдаёт статус.

-- my_children: тот же список (0215, стандарт 0334: пустой search_path) плюс статус игрока, чтобы экраны родителя скрывали действия у бывшего.
-- Не заменять неожиданную версию my_children. Сохраняем владельца, каноническую проверку
-- согласия и защиту 0334; при повторном применении не удаляем пятиколоночную функцию.
do $$
declare
  target regprocedure := to_regprocedure('public.my_children()');
  v4 constant text := 'TABLE(player_id uuid, full_name text, group_id uuid, group_name text)';
  v5 constant text := 'TABLE(player_id uuid, full_name text, group_id uuid, group_name text, status text)';
  result text;
begin
  if target is null then
    raise exception '0340 requires my_children from 0334' using errcode = '55000';
  end if;
  select pg_get_function_result(p.oid) into result
    from pg_proc p
   where p.oid = target
     and p.proowner = (select oid from pg_roles where rolname = current_user)
     and p.prosecdef and p.proconfig = array['search_path=""']
     and btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g')) =
          'begin if public.current_user_id() is null then raise exception ''forbidden'' using errcode = ''42501''; end if; return query select p.id, p.full_name, p.group_id, gr.name'
          || case pg_get_function_result(p.oid) when v5 then ', p.status' else '' end
          || ' from public.player_guardians g join public.players p on p.id = g.player_id left join public.groups gr on gr.id = p.group_id where g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, g.player_id) order by p.full_name, p.id; end'
     and has_function_privilege('authenticated', p.oid, 'execute')
     and not has_function_privilege('anon', p.oid, 'execute')
     and (
       not has_function_privilege('service_role', p.oid, 'execute')
       or (pg_get_function_result(p.oid) = v4 and exists (
         -- The Supabase default direct grant can survive 0215 + 0334. This
         -- predecessor variant is accepted only if ordinary and revoked on upgrade.
         select from aclexplode(p.proacl) a
          where a.grantee = 'service_role'::regrole and a.grantor = p.proowner
            and a.privilege_type = 'EXECUTE' and not a.is_grantable
       ))
     )
     and not exists (
       select from aclexplode(p.proacl) a
        where a.grantee <> p.proowner and
          (a.grantor <> p.proowner or a.is_grantable or a.privilege_type <> 'EXECUTE'
            or (a.grantee <> 'authenticated'::regrole
                and (a.grantee <> 'service_role'::regrole or pg_get_function_result(p.oid) <> v4)))
     );
  case result
    when v4 then
      -- RESTRICT is intentional: a database dependent on the old row type must be reviewed.
      drop function public.my_children() restrict;
    when v5 then null;
    else raise exception '0340 requires the canonical hardened my_children' using errcode = '55000';
  end case;
end $$;
create or replace function public.my_children() returns table (player_id uuid, full_name text, group_id uuid, group_name text, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name, p.group_id, gr.name, p.status
    from public.player_guardians g
    join public.players p on p.id = g.player_id
    left join public.groups gr on gr.id = p.group_id
   where g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, g.player_id)
   order by p.full_name, p.id;
end $$;
revoke execute on function public.my_children() from public, anon, service_role;
grant execute on function public.my_children() to authenticated;

create or replace function public.player_set_status(p uuid, s text, d date, until date, note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  day date := coalesce(d, public.tbilisi_day(now()));
  pl public.players%rowtype;
  why text := nullif(btrim(coalesce(note, '')), '');
begin
  if public.current_user_id() is null or not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if s is null or s not in ('active', 'paused', 'inactive') then raise exception 'invalid status'; end if;
  if until is not null and (s <> 'paused' or until < day) then raise exception 'invalid return date'; end if;
  if s = 'inactive' and (why is null or char_length(why) < 3) then raise exception 'reason required' using errcode = '22023'; end if;
  if char_length(coalesce(why, '')) > 200 then raise exception 'reason too long' using errcode = '22023'; end if;
  select * into pl from public.players where id = p for update;
  if not found or pl.club_id is distinct from public.club_event_current_club() then raise exception 'player not found'; end if;
  -- повтор того же перевода (бывший → бывший, активный → активный) ничего не меняет и не пишет журнал
  if pl.status = s and s in ('active', 'inactive') then return; end if;
  update public.players
     set status = s,
         ends_on = case when s = 'inactive' then day else null end,
         starts_on = case when s = 'active' and starts_on is null then day else starts_on end
   where id = p;
  insert into public.player_status_log (player_id, status, on_date, until_on, comment, changed_by)
    values (p, s, day, until, why, public.current_user_id());
end $$;
revoke execute on function public.player_set_status(uuid, text, date, date, text) from public, anon, service_role;
grant execute on function public.player_set_status(uuid, text, date, date, text) to authenticated;

-- Статус игрока роль приложения (authenticated, anon) меняет только через player_set_status (журнал, дата, причина).
-- Триггер security invoker: внутри player_set_status (security definer) current_user = владелец, проверка не мешает;
-- player_save (security invoker) и прямой update из API идут под ролью authenticated и получают отказ.
create or replace function public.players_status_guard() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    if new.status is distinct from 'active' then raise exception 'status via player_set_status' using errcode = '42501'; end if;
  elsif new.status is distinct from old.status then
    raise exception 'status via player_set_status' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.players_status_guard() from public, anon, authenticated, service_role;
drop trigger if exists players_status_guard on public.players;
create trigger players_status_guard before insert or update of status on public.players
  for each row execute function public.players_status_guard();

-- Бывшего не приглашают на матч и не отвечают за него (любым путём: приглашение, повторное приглашение, ответ родителя или тренера).
create or replace function public.match_invitations_former_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public.current_user_id() is null or new.status is distinct from 'invited' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'invited' and new.response is not distinct from old.response then return new; end if;
  if (select pl.status from public.players pl where pl.id = new.player_id) = 'inactive' then
    raise exception 'player not active' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.match_invitations_former_guard() from public, anon, authenticated, service_role;
drop trigger if exists match_invitations_former_guard on public.match_invitations;
create trigger match_invitations_former_guard before insert or update of status, response on public.match_invitations
  for each row execute function public.match_invitations_former_guard();

-- Тело 0238 без изменений, кроме проверки статуса после выключателя (повтор созданного заказа отвечает как раньше).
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
  -- 0340 (#707): бывшему игроку новый заказ не оформляется; повтор уже созданного заказа выше отвечает как раньше
  if (select pl.status from public.players pl where pl.id = p) = 'inactive' then raise exception 'player not active' using errcode = '22023'; end if;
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

-- Что у игрока осталось в будущем: показывается в форме ухода, ничего не отменяет.
create or replace function public.player_exit_preview(p uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c uuid;
  today date := public.tbilisi_day(now());
  now_local timestamp := now() at time zone 'Asia/Tbilisi';
begin
  if public.current_user_id() is null or not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select club_id into c from public.players where id = p;
  if c is null or c is distinct from public.club_event_current_club() then raise exception 'player not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'individual', (select count(*) from public.individual_bookings b join public.individual_sessions s on s.id = b.session_id
                    where b.player_id = p and s.starts_at >= now_local),
    'extra', (select count(*) from public.extra_bookings b join public.extra_sessions s on s.id = b.session_id
               where b.player_id = p and s.cancelled_at is null and s.starts_on >= today),
    'waitlist', (select count(*) from public.booking_waitlist w where w.player_id = p),
    'regular_slots', (select count(*) from public.individual_slot_members m where m.player_id = p and m.month >= date_trunc('month', today)::date),
    'matches', (select count(*) from public.match_invitations i join public.matches mt on mt.id = i.match_id
                 where i.player_id = p and i.status = 'invited' and mt.starts_at > now() and mt.lifecycle_status <> 'cancelled'),
    'camps', (select count(*) from public.camp_participants cp join public.camps cm on cm.id = cp.camp_id
               where cp.player_id = p and cp.status = 'registered' and cm.ends_on >= today),
    'events', (select count(*) from public.club_event_participants ep join public.club_events e on e.id = ep.event_id
                where ep.player_id = p and ep.status = 'active' and e.status in ('draft', 'active') and e.starts_on >= today)
  );
end $$;
revoke execute on function public.player_exit_preview(uuid) from public, anon, service_role;
grant execute on function public.player_exit_preview(uuid) to authenticated;
