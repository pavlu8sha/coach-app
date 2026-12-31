-- 0368 #1236 этап 3в: функции сборов сверяют клуб сбора (docs/CLUB_ISOLATION_CAMPS_ACCEPTANCE.md, С1–С6).
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0367) и дополнены только
-- проверкой клуба (строка «0368:») и созданием нового сбора в клубе администратора (camp_save).
-- Откат: db/ops/rollback-0368-club-isolation-camps.sql.

-- С1. Сбор чужого клуба: 42501. Несуществующий сбор — без ответа здесь (функции отвечают своим «camp not found»).
create or replace function public.camp_assert_club(cid uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if cid is not null and exists (select 1 from public.camps x where x.id = cid)
     and public.club_of_camp(cid) is distinct from public.my_club() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;
revoke all on function public.camp_assert_club(uuid) from public, anon;
grant execute on function public.camp_assert_club(uuid) to authenticated, service_role;

-- С2–С4.
CREATE OR REPLACE FUNCTION public.camp_save(cid uuid, nm text, loc text, d1 date, d2 date, fee numeric, fee_by date, pay_by date, act boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid; r uuid;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  if nullif(trim(nm), '') is null then raise exception 'name required' using errcode = '22023'; end if;
  if d1 is null or d2 is null or d2 < d1 then raise exception 'bad dates' using errcode = '22023'; end if;
  if fee is null or fee < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if cid is null then
    c := public.my_club();  -- 0368: новый сбор в клубе администратора, не в первом клубе базы
    if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
    insert into camps (club_id, name, location, starts_on, ends_on, booking_fee, booking_deadline, full_payment_deadline, active)
    values (c, trim(nm), nullif(trim(loc), ''), d1, d2, fee, fee_by, pay_by, coalesce(act, true)) returning id into r;
  else
    update camps set name = trim(nm), location = nullif(trim(loc), ''), starts_on = d1, ends_on = d2, booking_fee = fee,
      booking_deadline = fee_by, full_payment_deadline = pay_by, active = coalesce(act, true) where id = cid returning id into r;
    if r is null then raise exception 'camp not found' using errcode = 'P0002'; end if;
  end if;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_register(cid uuid, p uuid, tid uuid, amt numeric, tshirt text, cmt text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid; pc uuid; tp numeric; r uuid; st text;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  select club_id into c from camps where id = cid for update;
  if c is null then raise exception 'camp not found' using errcode = 'P0002'; end if;
  select club_id into pc from players where id = p;
  if pc is null or pc <> c then raise exception 'player not in club' using errcode = '22023'; end if;
  select price into tp from camp_tariffs where id = tid and camp_id = cid and active;
  if tp is null then raise exception 'tariff not found' using errcode = 'P0002'; end if;
  if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  select id, status into r, st from camp_participants where camp_id = cid and player_id = p;
  if r is not null and st = 'registered' then raise exception 'already registered' using errcode = '23505'; end if;
  if r is not null and coalesce(amt, tp) < (select coalesce(sum(amount), 0) from camp_payments where participant_id = r) then raise exception 'amount below paid' using errcode = '22023'; end if;
  perform camp_assert_seat(cid);
  perform set_config('camp.note', 'admin', true);
  if r is null then
    insert into camp_participants (camp_id, player_id, tariff_id, amount, tshirt_size, comment, status, registered_on)
    values (cid, p, tid, coalesce(amt, tp), nullif(trim(tshirt), ''), nullif(trim(cmt), ''), 'registered', current_date) returning id into r;
  else
    update camp_participants set tariff_id = tid, amount = coalesce(amt, tp), tshirt_size = nullif(trim(tshirt), ''), comment = nullif(trim(cmt), ''), status = 'registered' where id = r;
  end if;
  perform set_config('camp.note', '', true);
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_register_guest(cid uuid, nm text, contact text, tid uuid, amt numeric, tshirt text, cmt text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tp numeric; r uuid; st text; ow uuid;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  perform 1 from camps where id = cid for update;
  if not found then raise exception 'camp not found' using errcode = 'P0002'; end if;
  if nullif(btrim(nm), '') is null or length(btrim(nm)) > 80 or length(coalesce(contact, '')) > 80 then raise exception 'name required' using errcode = '22023'; end if;
  select price into tp from camp_tariffs where id = tid and camp_id = cid and active;
  if tp is null then raise exception 'tariff not found' using errcode = 'P0002'; end if;
  if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  select id, status, owner_user_id into r, st, ow from camp_participants where camp_id = cid and player_id is null and lower(btrim(guest_name)) = lower(btrim(nm));
  if r is not null and st = 'registered' then raise exception 'already registered' using errcode = '23505'; end if;
  if r is not null and ow is not null then raise exception 'guest has owner' using errcode = '23505'; end if;
  if r is not null and coalesce(amt, tp) < (select coalesce(sum(amount), 0) from camp_payments where participant_id = r) then raise exception 'amount below paid' using errcode = '22023'; end if;
  perform camp_assert_seat(cid);
  perform set_config('camp.note', 'admin', true);
  if r is null then
    insert into camp_participants (camp_id, player_id, guest_name, guest_contact, tariff_id, amount, tshirt_size, comment, status, registered_on)
    values (cid, null, btrim(nm), nullif(btrim(contact), ''), tid, coalesce(amt, tp), nullif(btrim(tshirt), ''), nullif(btrim(cmt), ''), 'registered', current_date) returning id into r;
  else
    update camp_participants set guest_contact = nullif(btrim(contact), ''), tariff_id = tid, amount = coalesce(amt, tp),
      tshirt_size = nullif(btrim(tshirt), ''), comment = nullif(btrim(cmt), ''), status = 'registered' where id = r;
  end if;
  perform set_config('camp.note', '', true);
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_set_public(cid uuid, sl text, cap integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s text := nullif(lower(btrim(sl)), '');
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  if s is not null and (length(s) not between 3 and 60 or s !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then raise exception 'bad slug' using errcode = '22023'; end if;
  if cap is not null and cap < 1 then raise exception 'bad capacity' using errcode = '22023'; end if;
  perform 1 from camps where id = cid for update;
  if not found then raise exception 'camp not found' using errcode = 'P0002'; end if;
  -- Лимит не ниже числа подтверждённых участников (registered). Отменённые, отказанные и гостевые заявки не считаются.
  if cap is not null and cap < (select count(*) from camp_participants where camp_id = cid and status = 'registered') then
    raise exception 'capacity below registered' using errcode = '22023';
  end if;
  -- sl = null: ссылку не менять; sl = '' (пусто): убрать ссылку; лимит: null = без лимита
  update camps set slug = case when sl is null then slug else s end, capacity = cap where id = cid;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_terms_save(cid uuid, periods jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p jsonb; f date; t date; v int; clean jsonb := '[]'::jsonb; fs text; ts text;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  perform 1 from camps where id = cid for update;
  if not found then raise exception 'camp not found' using errcode = 'P0002'; end if;
  if periods is null or jsonb_typeof(periods) <> 'array' or jsonb_array_length(periods) not between 1 and 10 or octet_length(periods::text) > 16000 then
    raise exception 'bad terms' using errcode = '22023';
  end if;
  for p in select * from jsonb_array_elements(periods) loop
    if jsonb_typeof(p) <> 'object' or jsonb_typeof(p -> 'text') is distinct from 'string'
       or regexp_replace(p ->> 'text', '[[:space:]\u00a0\u200b\u2060\ufeff]', '', 'g') = '' or length(p ->> 'text') > 500
       or jsonb_typeof(coalesce(p -> 'from', 'null'::jsonb)) not in ('string', 'null')
       or jsonb_typeof(coalesce(p -> 'to', 'null'::jsonb)) not in ('string', 'null') then
      raise exception 'bad terms' using errcode = '22023';
    end if;
    fs := nullif(p ->> 'from', ''); ts := nullif(p ->> 'to', '');
    if (fs is not null and fs !~ '^\d{4}-\d{2}-\d{2}$') or (ts is not null and ts !~ '^\d{4}-\d{2}-\d{2}$') then raise exception 'bad terms' using errcode = '22023'; end if;
    begin
      f := fs::date; t := ts::date;
    exception when others then
      raise exception 'bad terms' using errcode = '22023';
    end;
    if f is not null and t is not null and t < f then raise exception 'bad terms' using errcode = '22023'; end if;
    clean := clean || jsonb_build_array(jsonb_build_object('from', fs, 'to', ts, 'text', btrim(p ->> 'text')));
  end loop;
  select coalesce(max(version), 0) + 1 into v from camp_cancel_terms where camp_id = cid;
  insert into camp_cancel_terms (camp_id, version, periods, created_by) values (cid, v, clean, current_user_id());
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_seats(cid uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  if current_user_id() is null or not (is_admin() or camp_visible_to_parent(cid)) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select case when c.capacity is null then null
                      else greatest(c.capacity - (select count(*)::int from camp_participants where camp_id = c.id and status = 'registered'), 0) end
            from camps c where c.id = cid);
end $function$;

CREATE OR REPLACE FUNCTION public.camp_tariff_save(cid uuid, nm text, pr numeric, act boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tid uuid; old numeric; res jsonb;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  if nullif(trim(nm), '') is null or pr is null or pr < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if not exists (select 1 from camps where id = cid) then raise exception 'camp not found' using errcode = 'P0002'; end if;
  select id, price into tid, old from camp_tariffs where camp_id = cid and name = trim(nm) for update;
  if tid is null then
    insert into camp_tariffs (camp_id, name, price, active) values (cid, trim(nm), pr, coalesce(act, true))
    on conflict (camp_id, name) do update set price = excluded.price, active = excluded.active
    returning id into tid;
    return jsonb_build_object('old_price', pr, 'new_price', pr, 'updated', 0, 'overpaid', 0, 'manual', 0);
  end if;
  -- записи блокируются, чтобы параллельная оплата не успела сделать сумму ниже внесённого
  perform 1 from camp_participants where tariff_id = tid and status = 'registered' for update;
  res := camp_tariff_reprice_counts(tid, old, pr);
  update camp_tariffs set price = pr, active = coalesce(act, true) where id = tid;
  if old <> pr then
    update camp_participants p set amount = pr
     where p.tariff_id = tid and p.status = 'registered' and p.amount = old
       and pr >= coalesce((select sum(x.amount) from camp_payments x where x.participant_id = p.id), 0);
  end if;
  return res;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_tariff_reprice_preview(cid uuid, nm text, pr numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tid uuid; old numeric;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  select id, price into tid, old from camp_tariffs where camp_id = cid and name = trim(nm);
  if tid is null then return jsonb_build_object('old_price', pr, 'new_price', pr, 'updated', 0, 'overpaid', 0, 'manual', 0); end if;
  return camp_tariff_reprice_counts(tid, old, pr);
end $function$;

CREATE OR REPLACE FUNCTION public.camp_document_begin(cid uuid, title text, size bigint, replaces uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t text := btrim(regexp_replace(coalesce(title, ''), '[[:cntrl:]​⁠﻿]', '', 'g'));
        g uuid; v int := 1; r camp_documents; nid uuid := gen_random_uuid();
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  if t = '' or length(t) > 120 or size is null or size < 1 or size > 10485760 then
    raise exception 'bad document' using errcode = '22023';
  end if;
  perform 1 from camps where id = cid for update;
  if not found then raise exception 'camp not found' using errcode = 'P0002'; end if;
  -- Брошенные загрузки (старше часа) считаются сорвавшимися
  update camp_documents set status = 'failed' where camp_id = cid and status = 'pending' and created_at < now() - interval '1 hour';
  if replaces is not null then
    select * into r from camp_documents where id = replaces;
    if not found or r.camp_id <> cid or r.removed_at is not null then raise exception 'bad document' using errcode = '22023'; end if;
    g := r.doc_id;
    -- Побеждает последняя начатая замена: прежние незавершённые загрузки этого документа считаются сорвавшимися
    update camp_documents set status = 'failed' where doc_id = g and status = 'pending';
    select max(version) + 1 into v from camp_documents where doc_id = g;
  else
    g := gen_random_uuid();
    if (select count(distinct doc_id) from camp_documents where camp_id = cid and removed_at is null and status in ('pending', 'ready')) >= 20 then
      raise exception 'too many documents' using errcode = '22023';
    end if;
  end if;
  if (select count(*) from camp_documents where camp_id = cid and created_at > now() - interval '1 day') >= 60 then
    raise exception 'too many documents' using errcode = '22023';
  end if;
  insert into camp_documents (id, camp_id, doc_id, version, title, size_bytes, storage_path, uploaded_by)
  values (nid, cid, g, v, t, size, cid::text || '/' || nid::text || '.pdf', current_user_id());
  return jsonb_build_object('id', nid, 'path', cid::text || '/' || nid::text || '.pdf');
end $function$;

CREATE OR REPLACE FUNCTION public.camp_document_admin_list(cid uuid)
 RETURNS TABLE(id uuid, doc_id uuid, title text, version integer, status text, size_bytes bigint, storage_path text, uploaded_by uuid, created_at timestamp with time zone, ready_at timestamp with time zone, removed_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  return query
    select d.id, d.doc_id, d.title, d.version, d.status, d.size_bytes, d.storage_path, d.uploaded_by, d.created_at, d.ready_at, d.removed_at
      from camp_documents d where d.camp_id = cid order by d.created_at desc, d.version desc;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_documents_list(cid uuid)
 RETURNS TABLE(id uuid, title text, version integer, size_bytes bigint, ready_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  if current_user_id() is null or not camp_documents_can_read(cid) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select d.id, d.title, d.version, d.size_bytes, d.ready_at from camp_documents d
     where d.camp_id = cid and camp_document_is_current(d)
     order by d.title, d.ready_at;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_broadcast_preview(cid uuid, k text, b text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t text := camp_broadcast_check(cid, k, b); n int; s text; tok text; lst jsonb; blk jsonb;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  select count(*)::int, min(x.msg) filter (where x.rn = 1), md5(coalesce(string_agg(x.user_id::text || ':' || x.msg, '|' order by x.user_id), '')),
         coalesce(jsonb_agg(jsonb_build_object('name', x.name) order by x.name, x.user_id), '[]'::jsonb)
    into n, s, tok, lst
    from (select a.user_id, a.name, a.msg, row_number() over (order by a.name, a.user_id) as rn
            from camp_broadcast_audience(cid, k, t) a where a.status = 'ok') x;
  select coalesce(jsonb_agg(jsonb_build_object('name', a.name, 'reason', a.status) order by a.name, a.user_id), '[]'::jsonb)
    into blk from camp_broadcast_audience(cid, k, t) a where a.status <> 'ok';
  if s is null and k in ('info', 'participants', 'unregistered') then s := 'Сбор «' || left((select name from camps where id = cid), 200) || E'»:\n' || t; end if;
  return jsonb_build_object('recipients', n, 'messages', n, 'list', lst, 'blocked', blk, 'sample', s, 'token', tok,
                            'unreachable', case when k = 'reminder' then camp_broadcast_unreachable(cid)
                                                when k = 'participants' then camp_broadcast_unreachable_participants(cid) end,
                            'enabled', camp_notify_enabled((select club_id from camps where id = cid)));
end $function$;

CREATE OR REPLACE FUNCTION public.camp_broadcast_send(cid uuid, k text, b text, expected integer, tok text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t text := camp_broadcast_check(cid, k, b); stored text; c camps; n int; bid uuid := gen_random_uuid(); r record; nid uuid; list jsonb; cur text;
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  select * into c from camps where id = cid for update;
  if not camp_notify_enabled(c.club_id) then raise exception 'notifications off' using errcode = '22023'; end if;
  if expected is null then raise exception 'confirmation required' using errcode = '22023'; end if;
  -- сравнение с текстом так, как он записывается в журнал (у напоминания к тексту добавлена строка-префикс)
  stored := case when k = 'reminder' then 'Напоминание об оплате (остаток каждой семьи подставлен автоматически)' || case when t is not null then E'\n' || t else '' end else t end;
  if exists (select 1 from camp_broadcasts where camp_id = cid and kind = k and body is not distinct from stored and created_at > now() - interval '10 minutes') then
    raise exception 'duplicate broadcast' using errcode = '22023';
  end if;
  if (select count(*) from camp_broadcasts where camp_id = cid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'too many broadcasts' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('u', x.user_id, 'm', x.msg) order by x.user_id), '[]'::jsonb),
         md5(coalesce(string_agg(x.user_id::text || ':' || x.msg, '|' order by x.user_id), ''))
    into list, cur from camp_broadcast_targets(cid, k, t) x;
  n := jsonb_array_length(list);
  if n = 0 then raise exception 'no recipients' using errcode = '22023'; end if;
  -- подтверждается не только число, но и состав получателей с текстом каждому
  if n <> expected or tok is distinct from cur then raise exception 'recipients changed' using errcode = '22023'; end if;
  insert into camp_broadcasts (id, camp_id, kind, body, recipients, author_id, author_name)
  values (bid, cid, k, stored, n, current_user_id(), (select display_name from users where id = current_user_id()));
  for r in select (e ->> 'u')::uuid as user_id, e ->> 'm' as msg from jsonb_array_elements(list) e loop
    insert into notifications (user_id, kind, text, player_ids)
    values (r.user_id, 'camp_broadcast_' || k, r.msg,
            case when k = 'reminder' then camp_broadcast_player_ids(cid, r.user_id)
                 when k = 'participants' then camp_broadcast_participant_ids(cid, r.user_id) end) returning id into nid;
    insert into camp_broadcast_messages (broadcast_id, notification_id, user_id) values (bid, nid, r.user_id);
  end loop;
  return jsonb_build_object('id', bid, 'recipients', n);
end $function$;

CREATE OR REPLACE FUNCTION public.camp_broadcast_list(cid uuid)
 RETURNS TABLE(id uuid, kind text, body text, recipients integer, author_name text, created_at timestamp with time zone, pending integer, sent integer, failed integer, skipped integer, cleared integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.camp_assert_club(cid);  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  return query
    select b.id, b.kind, b.body, b.recipients, b.author_name, b.created_at,
           count(n.id) filter (where n.state = 'pending')::int,
           count(n.id) filter (where n.state = 'sent')::int,
           count(n.id) filter (where n.state = 'failed')::int,
           count(n.id) filter (where n.state = 'skipped')::int,
           (b.recipients - count(n.id))::int
      from camp_broadcasts b
      left join camp_broadcast_messages m on m.broadcast_id = b.id
      left join notifications n on n.id = m.notification_id
     where b.camp_id = cid
     group by b.id
     order by b.created_at desc;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_broadcast_recipients(bid uuid)
 RETURNS TABLE(name text, state text, error text, children text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.camp_assert_club((select camp_id from public.camp_broadcasts where id = bid));  -- 0368: сбор своего клуба
  perform public.camp_assert_admin();
  return query
    select public.camp_notify_name(u.display_name), coalesce(n.state, 'cleared'), left(n.last_error, 200),
           (select string_agg(k.child, ', ' order by k.child)
              from (select btrim(p.full_name) as child
                      from public.player_guardians g
                      join public.players p on p.id = g.player_id
                     where g.user_id = m.user_id and public.parent_access_ok(g.user_id, g.player_id)
                       and p.status = 'active' and p.club_id = c.club_id
                    union
                    select btrim(cp.guest_name)
                      from public.camp_participants cp
                     where cp.camp_id = b.camp_id and cp.owner_user_id = m.user_id
                       and cp.player_id is null and nullif(btrim(cp.guest_name), '') is not null) k
             where k.child <> '')
      from public.camp_broadcast_messages m
      join public.camp_broadcasts b on b.id = m.broadcast_id
      join public.camps c on c.id = b.camp_id
      left join public.notifications n on n.id = m.notification_id
      left join public.users u on u.id = m.user_id
     where m.broadcast_id = bid
     order by 1, m.user_id;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_update_participant(pid uuid, tid uuid, amt numeric, tshirt text, cmt text, st text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cid uuid; old text;
begin
  perform public.camp_assert_club((select camp_id from public.camp_participants where id = pid));  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  select camp_id, status into cid, old from camp_participants where id = pid;
  if cid is null then raise exception 'participant not found' using errcode = 'P0002'; end if;
  perform 1 from camps where id = cid for update;
  select status into old from camp_participants where id = pid;
  -- «cancelled» (отмена родителем) админ не выставляет, но может править сумму и комментарий отменённой записи, оставляя статус
  if st is null or (st not in ('registered', 'declined') and not (st = 'cancelled' and old = 'cancelled')) then raise exception 'bad status' using errcode = '22023'; end if;
  -- C-04: устаревшая карточка (открыта до отмены родителем) не воскрешает отменённую запись; вернуть можно только записью заново
  if old = 'cancelled' and st <> 'cancelled' then raise exception 'cancelled by parent' using errcode = '22023'; end if;
  if amt is null or amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if amt < (select coalesce(sum(amount), 0) from camp_payments where participant_id = pid) then raise exception 'amount below paid' using errcode = '22023'; end if;
  if tid is not null and not exists (select 1 from camp_tariffs where id = tid and camp_id = cid) then raise exception 'tariff not found' using errcode = 'P0002'; end if;
  if st = 'registered' and old <> 'registered' then perform camp_assert_seat(cid); end if;
  perform set_config('camp.note', 'admin', true);
  update camp_participants set tariff_id = coalesce(tid, tariff_id), amount = amt, tshirt_size = nullif(trim(tshirt), ''), comment = nullif(trim(cmt), ''), status = st where id = pid;
  perform set_config('camp.note', '', true);
end $function$;

CREATE OR REPLACE FUNCTION public.camp_update_guest(pid uuid, nm text, contact text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cp camp_participants;
begin
  perform public.camp_assert_club((select camp_id from public.camp_participants where id = pid));  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  select * into cp from camp_participants where id = pid;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if cp.player_id is not null then raise exception 'not a guest' using errcode = '22023'; end if;
  if nullif(btrim(nm), '') is null or length(btrim(nm)) > 80 or length(coalesce(contact, '')) > 80 then raise exception 'name required' using errcode = '22023'; end if;
  if exists (select 1 from camp_participants where camp_id = cp.camp_id and player_id is null and id <> pid and lower(btrim(guest_name)) = lower(btrim(nm))) then
    raise exception 'already registered' using errcode = '23505';
  end if;
  update camp_participants set guest_name = btrim(nm), guest_contact = nullif(btrim(contact), '') where id = pid;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_pay(pid uuid, amt numeric, k text, d date, mth text, cmt text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cp camp_participants; r uuid;
begin
  perform public.camp_assert_club((select camp_id from public.camp_participants where id = pid));  -- 0368: сбор своего клуба
  if not (is_admin() or has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into cp from camp_participants where id = pid;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if not is_admin() and not is_location_admin(camp_location(cp.camp_id)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if k not in ('booking', 'payment') then raise exception 'bad kind' using errcode = '22023'; end if;
  if amt is null or amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  -- C-05: тот же порядок блокировок, что у записи, отмены и возврата (сначала сбор), затем актуальные статус и сумма
  perform 1 from camps where id = cp.camp_id for update;
  select * into cp from camp_participants where id = pid;
  if cp.status <> 'registered' then raise exception 'not registered' using errcode = '22023'; end if;
  -- оплата сверх суммы участника допускается (решение владельца 13.11)
  if exists (select 1 from camp_payments where participant_id = pid and amount = amt and kind = k
                and method is not distinct from nullif(trim(mth), '') and paid_on = coalesce(d, (now() at time zone 'Asia/Tbilisi')::date)
                and created_at > now() - interval '60 seconds') then
    raise exception 'duplicate payment' using errcode = '22023';
  end if;
  insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method, comment)
  values (cp.camp_id, pid, cp.player_id, amt, coalesce(d, (now() at time zone 'Asia/Tbilisi')::date), k, nullif(trim(mth), ''), nullif(trim(cmt), ''))
  returning id into r;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_pay(pid uuid, amt numeric, k text, d date, mth text, cmt text, req uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid := public.current_user_id(); adm boolean := public.is_admin();
  cp public.camp_participants; ex public.camp_payments; cid uuid; loc text; rid uuid;
  a numeric; method_norm text := nullif(btrim(mth), ''); comment_norm text := nullif(btrim(cmt), '');
begin
  perform public.camp_assert_club((select camp_id from public.camp_participants where id = pid));  -- 0368: сбор своего клуба
  if actor is null or not (adm or exists (
    select 1 from public.location_admins la where la.user_id = actor
  )) then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.camp_id into cid from public.camp_participants p where p.id = pid;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  select c.location into loc from public.camps c where c.id = cid for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if not adm and not exists (
    select 1 from public.location_admins la where la.user_id = actor and la.location = loc
  ) then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.* into cp from public.camp_participants p where p.id = pid and p.camp_id = cid for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if req is null then raise exception 'request id required' using errcode = '22023'; end if;
  if d is null then raise exception 'paid date required' using errcode = '22023'; end if;
  if k is null or k not in ('booking', 'payment') then raise exception 'bad kind' using errcode = '22023'; end if;
  a := round(amt, 2);
  if a is null or a <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;

  -- A retry can succeed after the participation changes status. Only a fresh write requires registered.
  select p.* into ex from public.camp_payments p where p.recorded_by = actor and p.request_id = req;
  if not found then
    if cp.status <> 'registered' then raise exception 'not registered' using errcode = '22023'; end if;
    insert into public.camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method, comment, request_id)
    values (cid, pid, cp.player_id, a, d, k, method_norm, comment_norm, req)
    on conflict (recorded_by, request_id) where request_id is not null do nothing
    returning id into rid;
    if rid is not null then return jsonb_build_object('id', rid, 'duplicate', false); end if;
    -- A concurrent request on another camp can win the same actor-scoped key.
    select p.* into ex from public.camp_payments p where p.recorded_by = actor and p.request_id = req;
    if not found then raise exception 'request id conflict' using errcode = '40001'; end if;
  end if;
  if ex.camp_id = cid and ex.participant_id = pid and ex.amount = a and ex.paid_on = d and ex.kind = k
     and ex.method is not distinct from method_norm and ex.comment is not distinct from comment_norm then
    return jsonb_build_object('id', ex.id, 'duplicate', true);
  end if;
  raise exception 'request id reused' using errcode = '22023';
end $function$;

CREATE OR REPLACE FUNCTION public.camp_refund(pid uuid, amt numeric, d date, cmt text, req uuid DEFAULT NULL::uuid, mth text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare cp camp_participants; paid numeric; r uuid; ex camp_payments; c text := nullif(btrim(cmt), ''); m text := nullif(btrim(mth), '');
begin
  perform public.camp_assert_club((select camp_id from public.camp_participants where id = pid));  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  -- способ проверяется после прав: чужой вызов не узнаёт список допустимых значений; пусто = не указан (старый интерфейс)
  if m is not null and m not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  -- порядок блокировок как у остальных функций сборов: сначала сбор, потом участник (иначе взаимная блокировка)
  perform 1 from camps where id = (select camp_id from camp_participants where id = pid) for update;
  select * into cp from camp_participants where id = pid for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  -- повтор: запись с этим ключом уже есть. Проверяется до остальных правил: повтор возврата всего остатка не должен падать на «refund above paid».
  if req is not null then
    select * into ex from camp_payments where recorded_by = current_user_id() and request_id = req;
    if found then
      if ex.kind = 'refund' and ex.participant_id = pid and ex.amount = -round(amt, 2) and ex.comment is not distinct from c and ex.method is not distinct from m
         and (d is null or ex.paid_on = d) then
        return jsonb_build_object('id', ex.id, 'duplicate', true);
      end if;
      raise exception 'request id reused' using errcode = '22023';
    end if;
  end if;
  if amt is null or amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if d is not null and d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'bad date' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into paid from camp_payments where participant_id = pid;
  if amt > paid then raise exception 'refund above paid' using errcode = '22023'; end if;
  -- recorded_by ставит триггер stamp_payment_author из сессии; ключ принадлежит автору
  insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method, comment, request_id)
  values (cp.camp_id, pid, cp.player_id, -amt, coalesce(d, current_date), 'refund', m, c, req)
  on conflict (recorded_by, request_id) where request_id is not null do nothing
  returning id into r;
  if r is not null then
    return jsonb_build_object('id', r, 'duplicate', false);
  end if;
  -- конфликт на индексе (страховка: обычно блокировки выше уже сериализуют запросы по участнику и сбору)
  select * into ex from camp_payments where recorded_by = current_user_id() and request_id = req;
  if not found then raise exception 'request id conflict' using errcode = '40001'; end if;
  if ex.kind = 'refund' and ex.participant_id = pid and ex.amount = -round(amt, 2) and ex.comment is not distinct from c and ex.method is not distinct from m and (d is null or ex.paid_on = d) then
    return jsonb_build_object('id', ex.id, 'duplicate', true);
  end if;
  raise exception 'request id reused' using errcode = '22023';
end $function$;

CREATE OR REPLACE FUNCTION public.camp_cancel_payment(payid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p camp_payments; total numeric;
begin
  perform public.camp_assert_club((select camp_id from public.camp_payments where id = payid));  -- 0368: сбор своего клуба
  if not (is_admin() or has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into p from camp_payments where id = payid;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if not is_admin() and not is_location_admin(camp_location(p.camp_id)) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from camps where id = p.camp_id for update;
  perform 1 from camp_participants where id = p.participant_id for update;
  if p.kind = 'refund' or p.amount <= 0 then raise exception 'not cancellable' using errcode = '22023'; end if;
  if exists (select 1 from camp_payments where legacy_ref = 'cancel:' || payid) then raise exception 'already cancelled' using errcode = '23505'; end if;
  select coalesce(sum(amount), 0) into total from camp_payments where participant_id = p.participant_id;
  if total - p.amount < 0 then raise exception 'paid below zero' using errcode = '22023'; end if;
  insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method, comment, legacy_ref)
  values (p.camp_id, p.participant_id, p.player_id, -p.amount, current_date, 'refund', p.method, 'Отмена платежа', 'cancel:' || payid);
end $function$;

CREATE OR REPLACE FUNCTION public.camp_application_decide(aid uuid, approve boolean, note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a camp_applications; r uuid; nt text := nullif(btrim(note), ''); nm text; tp numeric;
begin
  perform public.camp_assert_club((select camp_id from public.camp_applications where id = aid));  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  if approve is null then raise exception 'bad decision' using errcode = '22023'; end if;
  if length(coalesce(nt, '')) > 500 then raise exception 'bad note' using errcode = '22023'; end if;
  select * into a from camp_applications where id = aid for update;
  if not found then raise exception 'application not found' using errcode = 'P0002'; end if;
  if a.status <> 'new' then raise exception 'already decided' using errcode = '22023'; end if;
  if approve then
    -- Каждое подтверждение создаёт новую запись участника: чужая запись с тем же именем не переиспользуется.
    -- Если имя занято (тёзка или прежняя запись), к имени добавляется дата рождения; если и оно занято, подтверждение отклоняется.
    perform 1 from camps where id = a.camp_id for update;
    select price into tp from camp_tariffs where id = a.tariff_id and camp_id = a.camp_id and active;
    if tp is null then raise exception 'tariff not found' using errcode = 'P0002'; end if;
    nm := a.child_name;
    if exists (select 1 from camp_participants where camp_id = a.camp_id and player_id is null and lower(btrim(guest_name)) = lower(nm)) then
      nm := left(a.child_name, 80 - 13) || ' (' || to_char(a.child_birth, 'DD.MM.YYYY') || ')';
    end if;
    if exists (select 1 from camp_participants where camp_id = a.camp_id and player_id is null and lower(btrim(guest_name)) = lower(nm)) then
      raise exception 'already registered' using errcode = '23505';
    end if;
    perform camp_assert_seat(a.camp_id);
    perform set_config('camp.note', 'admin', true);
    insert into camp_participants (camp_id, player_id, guest_name, guest_contact, tariff_id, amount, comment, status, registered_on, owner_user_id)
    values (a.camp_id, null, nm, left(a.parent_name, 45) || ', ' || a.parent_phone, a.tariff_id, tp, a.comment, 'registered', current_date, a.owner_user_id) returning id into r;
    perform set_config('camp.note', '', true);
    update camp_applications set status = 'approved', decided_by = current_user_id(), decided_at = now(), decision_note = nt, participant_id = r where id = aid;
    return r;
  end if;
  update camp_applications set status = 'rejected', decided_by = current_user_id(), decided_at = now(), decision_note = nt where id = aid;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_replace_participant(old_pid uuid, new_pid uuid, nt text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o camp_participants; n camp_participants; r uuid; note_t text := nullif(btrim(nt), '');
begin
  perform public.camp_assert_club((select camp_id from public.camp_participants where id = old_pid));
  perform public.camp_assert_club((select camp_id from public.camp_participants where id = new_pid));  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  if length(coalesce(note_t, '')) > 500 then raise exception 'bad note' using errcode = '22023'; end if;
  -- сначала блокировка сбора, потом чтение обеих записей: статус не меняется между проверкой и записью
  perform 1 from camps where id = (select camp_id from camp_participants where id = old_pid) for update;
  select * into o from camp_participants where id = old_pid for update;
  select * into n from camp_participants where id = new_pid for update;
  if o.id is null or n.id is null then raise exception 'participant not found' using errcode = 'P0002'; end if;
  if o.id = n.id or o.camp_id <> n.camp_id or o.status = 'registered' or n.status <> 'registered' then raise exception 'bad replacement' using errcode = '22023'; end if;
  if exists (select 1 from camp_participant_replacements where old_participant_id = old_pid) then raise exception 'already replaced' using errcode = '23505'; end if;
  insert into camp_participant_replacements (camp_id, old_participant_id, new_participant_id, by_user, note)
  values (o.camp_id, old_pid, new_pid, current_user_id(), note_t) returning id into r;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_document_path(did uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d camp_documents;
begin
  perform public.camp_assert_club((select camp_id from public.camp_documents where id = did));  -- 0368: сбор своего клуба
  select * into d from camp_documents where id = did;
  if found and current_user_id() is not null and d.status = 'ready' then
    if is_admin() then return d.storage_path; end if;
    if camp_documents_can_read(d.camp_id) and camp_document_is_current(d) then return d.storage_path; end if;
  end if;
  raise exception 'forbidden' using errcode = '42501';
end $function$;

CREATE OR REPLACE FUNCTION public.camp_document_remove(did uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d camp_documents;
begin
  perform public.camp_assert_club((select camp_id from public.camp_documents where id = did));  -- 0368: сбор своего клуба
  perform camp_assert_admin();
  select * into d from camp_documents where id = did;
  if not found then raise exception 'document not found' using errcode = 'P0002'; end if;
  perform 1 from camps where id = d.camp_id for update;
  update camp_documents set removed_at = now(), removed_by = current_user_id() where doc_id = d.doc_id and removed_at is null;
end $function$;
