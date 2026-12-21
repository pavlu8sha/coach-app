-- 0372 #1236 этап 3ж: оплаты, абонементы, касса и гостевые посещения сверяют клуб (docs/CLUB_ISOLATION_PAYMENTS_ACCEPTANCE.md, О1–О8).
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0371) и дополнены только
-- проверкой клуба (строки «0372:» через assert_my_club из 0369), фильтром списков и отчётов по клубу и клубом реквизитов.
-- Откат: db/ops/rollback-0372-club-isolation-payments.sql. Требует 0369 (assert_my_club).
-- Тела не проверяются при создании: own_visit_set_paid объявляет тип из 0351, а проверка preflight на неполной базе
-- применяет 0372 без 0351. На полной базе поведение то же.
set check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.payment_set_method(pid uuid, new_method text, old_method text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p payments;
begin
  perform public.assert_my_club((select pl.club_id from public.payments x join public.players pl on pl.id = x.player_id where x.id = pid));  -- 0372: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_method is null or new_method not in ('Наличные', 'Перевод') or old_method is null or old_method not in ('Наличные', 'Перевод') then
    raise exception 'bad method' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.payments'::regclass and tgname = 'payments_history_audit' and tgenabled <> 'D') then
    raise exception 'payment history audit not installed' using errcode = '55000';
  end if;
  select * into p from payments where id = pid for update;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if p.amount <= 0 or p.cancels is not null then raise exception 'not a payment' using errcode = '22023'; end if;
  if exists (select 1 from payments c where c.cancels = pid) then raise exception 'payment cancelled' using errcode = '22023'; end if;
  if p.method is distinct from old_method then raise exception 'payment changed' using errcode = '40001'; end if;
  if p.method = new_method then return jsonb_build_object('id', pid, 'changed', false); end if;
  update payments set method = new_method where id = pid;
  return jsonb_build_object('id', pid, 'changed', true);
end $function$;

CREATE OR REPLACE FUNCTION public.session_guest_add(s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ses sessions; pl players; club uuid;
begin
  perform public.assert_my_club((select gx.club_id from public.sessions sx join public.groups gx on gx.id = sx.group_id where sx.id = s));
  perform public.assert_my_club(public.club_of_player(p));  -- 0372: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from sessions where id = s;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  select * into pl from players where id = p;
  if not found then raise exception 'player not found' using errcode = 'P0002'; end if;
  select g.club_id into club from groups g where g.id = ses.group_id;
  if pl.club_id is distinct from club then raise exception 'player not found' using errcode = 'P0002'; end if;
  if tbilisi_day(ses.starts_at) > tbilisi_day(now()) then raise exception 'date in the future' using errcode = '22023'; end if;
  if pl.group_id is not distinct from ses.group_id then raise exception 'same group' using errcode = '22023'; end if;
  if pl.status <> 'active' then raise exception 'player not active' using errcode = '22023'; end if;
  -- 0201: игрок «Платит за визит» (на день занятия) платит за гостевое посещение own_visit.fee (20), остальные visit.fee (15)
  insert into session_guests (session_id, player_id, amount, added_by)
    values (s, p,
            case when player_per_visit_day(p, tbilisi_day(ses.starts_at))
                 then own_visit_fee(club) else guest_visit_fee(club) end,
            current_user_id())
    on conflict (session_id, player_id) do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.session_guest_discount(s uuid, p uuid, due numeric, why text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g session_guests;
begin
  perform public.assert_my_club((select gx.club_id from public.sessions sx join public.groups gx on gx.id = sx.group_id where sx.id = s));  -- 0372: строка своего клуба
  if current_user_id() is null or not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if due is null or due < 0 or due > 100000 then raise exception 'bad amount' using errcode = '22023'; end if;
  if length(trim(coalesce(why, ''))) < 3 then raise exception 'discount needs reason' using errcode = '22023'; end if;
  select * into g from session_guests where session_id = s and player_id = p for update;
  if not found then raise exception 'guest not found' using errcode = 'P0002'; end if;
  if g.paid then raise exception 'visit paid' using errcode = '22023'; end if;
  if due > g.amount then raise exception 'bad amount' using errcode = '22023'; end if;
  if g.amount = due then return; end if;
  insert into fee_discount_log (kind, ref_id, player_id, old_amount, new_amount, reason, created_by)
    values ('visit', s, p, g.amount, due, trim(why), current_user_id());
  if due = 0 then
    update session_guests set paid = true, paid_amount = 0, method = null where session_id = s and player_id = p;
  else
    update session_guests set amount = due where session_id = s and player_id = p;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.session_guest_remove(s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g session_guests;
begin
  perform public.assert_my_club((select gx.club_id from public.sessions sx join public.groups gx on gx.id = sx.group_id where sx.id = s));  -- 0372: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into g from session_guests where session_id = s and player_id = p for update;
  if not found then return; end if;
  if g.paid then raise exception 'visit paid' using errcode = '22023'; end if;
  delete from session_guests where session_id = s and player_id = p;
end $function$;

CREATE OR REPLACE FUNCTION public.session_guest_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, amt numeric DEFAULT NULL::numeric, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g session_guests; orig service_payments; got numeric;
begin
  perform public.assert_my_club((select gx.club_id from public.sessions sx join public.groups gx on gx.id = sx.group_id where sx.id = s));  -- 0372: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(is_paid, false) then
    if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  select * into g from session_guests where session_id = s and player_id = p for update;
  if not found then raise exception 'guest not found' using errcode = 'P0002'; end if;
  if coalesce(is_paid, false) then
    if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    if g.paid then return; end if;
    perform service_method_ok(mth);
    got := coalesce(amt, g.amount);
    update session_guests set paid = true, paid_amount = got, method = trim(mth) where session_id = s and player_id = p;
    if got <> 0 then perform service_payment_add('visit', s, p, got, d, mth); end if;
  else
    if not g.paid then return; end if;
    orig := service_payment_original('visit', s, p);
    update session_guests set paid = false, paid_amount = null, method = null where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('visit', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.own_visit_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, amt numeric DEFAULT NULL::numeric, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare g own_visits; orig service_payments; got numeric; w owner_private.own_visit_waivers;
begin
  perform public.assert_my_club((select gx.club_id from public.sessions sx join public.groups gx on gx.id = sx.group_id where sx.id = s));  -- 0372: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(is_paid, false) then
    if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  select * into g from own_visits where session_id = s and player_id = p for update;
  if not found then raise exception 'visit not found' using errcode = 'P0002'; end if;
  if coalesce(is_paid, false) then
    if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    if g.paid then return; end if;
    perform service_method_ok(mth);
    got := coalesce(amt, g.amount);
    -- 0351 (#723): ноль при ненулевой сумме визита не оплата; закрыть без денег можно только own_visit_waive с основанием
    if got = 0 and g.amount > 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    update own_visits set paid = true, paid_amount = got, method = trim(mth) where session_id = s and player_id = p;
    if got <> 0 then perform service_payment_add('own_visit', s, p, got, d, mth); end if;
  else
    if not g.paid then return; end if;
    -- 0351 (#723): снятие закрытия без оплаты: денег не было, сторно в журнал не пишется
    -- service_waive_undo: preserve the prior payment contract for non-waived records.
    select * into w from owner_private.own_visit_waivers v where v.session_id = s and v.player_id = p;
    if found then
    if not exists (select from public.sessions ss join public.groups gr on gr.id = ss.group_id
                   join public.players pl on pl.id = p and pl.club_id = gr.club_id
                   where ss.id = s and gr.club_id = public.club_event_current_club()) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
      delete from owner_private.own_visit_waivers v where v.session_id = s and v.player_id = p;
      update own_visits set paid = false, paid_amount = null, method = null
       where session_id = s and player_id = p;
      perform owner_private.log_service_waiver(public.club_event_current_club(), 'own_visits', s, p, false, g.amount,
                                               w.reason, w.note, w.actor_id, w.waived_at);
      return;
    end if;
    orig := service_payment_original('own_visit', s, p);
    update own_visits set paid = false, paid_amount = null, method = null where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('own_visit', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.open_session(g uuid, d date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare slot time; sl_id uuid; sid uuid; ov schedule_day_changes;
begin
  perform public.assert_my_club(public.club_of_group(g));  -- 0372: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d > tbilisi_day(now()) then raise exception 'date in the future'; end if;
  select id, starts_at into sl_id, slot from weekly_schedule
   where group_id = g and weekday = extract(isodow from d)::int and kind = 'Групповая'
   order by starts_at, id limit 1;
  if slot is null then raise exception 'no training scheduled'; end if;
  -- тот же ключ и порядок, что в schedule_day_change_set/clear: открытие сессии и изменение дня идут друг за другом
  perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || d || '|' || sl_id, 0));
  select * into ov from schedule_day_changes where group_id = g and day = d and slot_id = sl_id;
  if ov.id is not null and ov.cancelled then raise exception 'training_cancelled'; end if;
  if ov.id is not null and ov.new_starts is not null then slot := ov.new_starts; end if;
  insert into sessions (group_id, starts_at, kind, source_key)
    values (g, (d + slot) at time zone 'Asia/Tbilisi', 'training', 'ATT|' || d)
    on conflict (group_id, source_key) do nothing;
  select id into sid from sessions where group_id = g and source_key = 'ATT|' || d;
  return sid;
end $function$;

CREATE OR REPLACE FUNCTION public.open_session_special(g uuid, d date, t time without time zone, cls text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare sid uuid; key text;
begin
  perform public.assert_my_club(public.club_of_group(g));  -- 0372: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if cls not in ('moved', 'unscheduled') then raise exception 'invalid class' using errcode = '22023'; end if;
  if d is null or t is null then raise exception 'date and time required' using errcode = '22023'; end if;
  if d > tbilisi_day(now()) then raise exception 'date in the future'; end if;
  if not exists (select 1 from groups where id = g) then raise exception 'group not found' using errcode = 'P0002'; end if;
  key := 'ATT|' || d || '|' || cls || '|' || to_char(t, 'HH24MI');
  insert into sessions (group_id, starts_at, kind, source_key, class)
    values (g, (d + t) at time zone 'Asia/Tbilisi', 'training', key, cls)
    on conflict (group_id, source_key) do nothing;
  select id into sid from sessions where group_id = g and source_key = key;
  return sid;
end $function$;

CREATE OR REPLACE FUNCTION public.booking_cancellation_assert(c uuid)
 RETURNS booking_cancellations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r booking_cancellations;
begin
  perform public.assert_my_club((select x.club_id from public.booking_cancellations x where x.id = c));  -- 0372: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from booking_cancellations where id = c for update;
  if not found then raise exception 'cancellation not found' using errcode = 'P0002'; end if;
  if r.status <> 'awaiting' then raise exception 'already decided' using errcode = '22023'; end if;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.fee_discounts(k text, ref uuid)
 RETURNS TABLE(player_id uuid, old_amount numeric, new_amount numeric, reason text, by_name text, at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(case k when 'match' then public.club_of_match(ref) when 'event' then public.club_of_tournament(ref) end);  -- 0372: строка своего клуба
  perform event_assert_admin();
  if k not in ('event', 'match') then raise exception 'bad kind' using errcode = '22023'; end if;
  return query
    select distinct on (l.player_id) l.player_id, l.old_amount, l.new_amount, l.reason, u.display_name, l.created_at
      from fee_discount_log l left join users u on u.id = l.created_by
     where l.kind = k and l.ref_id = ref
     order by l.player_id, l.created_at desc;
end $function$;

CREATE OR REPLACE FUNCTION public.debtors(m date)
 RETURNS TABLE(group_name text, player_id uuid, full_name text, tariff numeric, paid numeric, debt numeric, discount boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare cur date := date_trunc('month', tbilisi_day(now()))::date; mm date := date_trunc('month', m)::date; lim date;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.my_club() is null then raise exception 'forbidden' using errcode = '42501'; end if;  -- 0372: клуб администратора обязателен
  lim := debt_month_limit(club_event_current_club(), true);
  if mm < debt_start() or mm > lim then raise exception 'month out of range'; end if;
  return query
  select gr.name, pl.id, pl.full_name, t.tariff, coalesce(pm.amt, 0), greatest(t.tariff - coalesce(pm.amt, 0), 0), coalesce(s.discount, false)
  from players pl
  left join subscriptions s on s.player_id = pl.id and s.month = mm
  join groups gr on gr.id = coalesce(s.group_id, pl.group_id)
  cross join lateral (select tariff_for(pl.club_id, gr.id, mm) as tariff) t
  left join lateral (select sum(p.amount) amt from payments p where p.player_id = pl.id and p.pay_month = mm) pm on true
  where pl.status = 'active' and t.tariff is not null
    and pl.club_id = public.my_club()  -- 0372: только свой клуб
    and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
    and (mm >= cur or s.id is not null)
    and (coalesce(pm.amt, 0) > 0 or player_added_month(pl.id) is null or player_added_month(pl.id) <= mm)
    and coalesce(pm.amt, 0) < t.tariff
    and not coalesce(s.discount, false)
    and not coalesce(s.written_off, false)
    and not player_per_visit_month(pl.id, mm)
    and (coalesce(pm.amt, 0) > 0 or not player_paused_month(pl.id, mm))
  order by gr.name, pl.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.create_subscription_month(m date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mm date := date_trunc('month', m)::date; cur date := date_trunc('month', tbilisi_day(now()))::date; n int;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if mm < debt_start() or mm > (cur + interval '1 month')::date then raise exception 'month out of range' using errcode = '22023'; end if;
  if public.my_club() is null then raise exception 'forbidden' using errcode = '42501'; end if;  -- 0372: клуб администратора обязателен
  insert into subscriptions (player_id, group_id, month, amount_due)
  select pl.id, pl.group_id, mm, coalesce(tariff_for(pl.club_id, pl.group_id, mm), 0)
  from players pl join groups gr on gr.id = pl.group_id
  where pl.club_id = public.my_club()  -- 0372: только свой клуб
    and pl.status = 'active' and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
    and (player_added_month(pl.id) is null or player_added_month(pl.id) <= mm)
  on conflict (player_id, month) do nothing;
  get diagnostics n = row_count;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.subscription_month_missing(m date)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare mm date := date_trunc('month', m)::date; cur date := date_trunc('month', tbilisi_day(now()))::date; n int;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if mm < debt_start() or mm > (cur + interval '1 month')::date then raise exception 'month out of range' using errcode = '22023'; end if;
  if public.my_club() is null then raise exception 'forbidden' using errcode = '42501'; end if;  -- 0372: клуб администратора обязателен
  select count(*)::int into n
  from players pl join groups gr on gr.id = pl.group_id
  where pl.club_id = public.my_club()  -- 0372: только свой клуб
    and pl.status = 'active' and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
    and not player_per_visit_month(pl.id, mm)
    and not exists (select 1 from subscriptions s where s.player_id = pl.id and s.month = mm);
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.payment_info_save(d jsonb, r jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  labels text[] := array['Beneficiary’s Bank', 'Bank Code', 'Beneficiary’s IBAN', 'Name of Beneficiary'];
  x jsonb;
  y jsonb;
  i int;
  cid uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if jsonb_typeof(d) is distinct from 'array' or coalesce(jsonb_array_length(d), 0) <> 4 then raise exception 'bad details' using errcode = '22023'; end if;
  for i in 0..3 loop
    x := d -> i;
    if jsonb_typeof(x) is distinct from 'object' or x ->> 'label' is distinct from labels[i + 1]
       or jsonb_typeof(x -> 'value') is distinct from 'string' or btrim(x ->> 'value') = '' or length(x ->> 'value') > 200 then
      raise exception 'bad details' using errcode = '22023';
    end if;
  end loop;
  if jsonb_typeof(r) is distinct from 'array' or coalesce(jsonb_array_length(r), 0) not between 1 and 12 then raise exception 'bad rules' using errcode = '22023'; end if;
  for x in select * from jsonb_array_elements(r) loop
    if jsonb_typeof(x) is distinct from 'object' or jsonb_typeof(x -> 'title') is distinct from 'string' or btrim(x ->> 'title') = '' or length(x ->> 'title') > 200
       or jsonb_typeof(x -> 'items') is distinct from 'array' or coalesce(jsonb_array_length(x -> 'items'), 0) not between 1 and 20 then
      raise exception 'bad rules' using errcode = '22023';
    end if;
    for y in select * from jsonb_array_elements(x -> 'items') loop
      if jsonb_typeof(y) is distinct from 'string' or btrim(y #>> '{}') = '' or length(y #>> '{}') > 1000 then raise exception 'bad rules' using errcode = '22023'; end if;
    end loop;
  end loop;
  cid := public.my_club();  -- 0372: реквизиты клуба администратора, не первого клуба базы
  if cid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into payment_info (club_id, details, rules, updated_at, updated_by)
  values (cid, d, r, now(), current_user_id())
  on conflict (club_id) do update set details = excluded.details, rules = excluded.rules, updated_at = now(), updated_by = excluded.updated_by;
end $function$;

CREATE OR REPLACE FUNCTION public.cash_find_players(q text)
 RETURNS TABLE(id uuid, full_name text, group_id uuid, external_id text, birth_date date, status text, group_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare needle text := lower(trim(coalesce(q, '')));
begin
  if not is_admin() and not has_location_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(needle) < 2 then return; end if;
  return query
  select p.id, p.full_name, p.group_id, p.external_id, p.birth_date, p.status, g.name
    from players p left join groups g on g.id = p.group_id
   where p.club_id = public.my_club()  -- 0372: только свой клуб
     and position(needle in lower(p.full_name)) > 0
     and (is_admin() or is_location_admin(g.location))
   order by p.full_name
   limit 10;
end $function$;

CREATE OR REPLACE FUNCTION public.cash_report(p_from date, p_to date, p_location text DEFAULT NULL::text, p_staff uuid DEFAULT NULL::uuid, p_method text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare res jsonb;
begin
  if not is_admin() and not has_location_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'bad period' using errcode = '22023'; end if;

  with src as (
    select 'Абонемент' as kind, p.id, p.player_id, p.amount, p.paid_on, p.method, p.recorded_by, p.recorded_at, p.intake_branch as location
      from payments p join players pl on pl.id = p.player_id
     where pl.club_id = club_event_current_club()  -- 0372: и администратору только свой клуб
    union all
    select 'Сбор', c.id, c.player_id, c.amount, c.paid_on, c.method, c.recorded_by, c.recorded_at, cm.location
      from camp_payments c left join camps cm on cm.id = c.camp_id
     where cm.club_id = public.my_club()  -- 0372: только свой клуб (гость сбора без игрока тоже)
    union all
    select 'Взнос матча', m.id, m.player_id, m.amount, m.paid_on, m.method, m.recorded_by, m.recorded_at, null
      from match_payments m
     where exists (select 1 from matches mx where mx.id = m.match_id and mx.club_id = public.my_club())  -- 0372: только свой клуб
       and m.method is distinct from 'import' -- 0276 (#1025): техническая строка 0071 не деньги
    union all
    select 'Взнос события', t.id, t.player_id, t.amount, t.paid_on, t.method, t.recorded_by, t.recorded_at, null
      from tournament_payments t
     where exists (select 1 from tournaments tx where tx.id = t.tournament_id and tx.club_id = public.my_club())  -- 0372: только свой клуб
       and t.method is distinct from 'import' -- 0276 (#1025)
    union all
    select case sp.kind when 'equipment' then 'Экипировка' when 'individual' then 'Индивидуальное' when 'visit' then 'Доп. посещение' when 'own_visit' then 'Оплата за визит' when 'event' then 'Мероприятие' else 'Доп. занятие' end,
           sp.id, sp.player_id, sp.amount, sp.paid_on, sp.method, sp.recorded_by, sp.recorded_at,
           case sp.kind when 'equipment' then (select eo.location from equipment_orders eo where eo.id = sp.ref_id)
                        when 'extra' then (select es.place from extra_sessions es where es.id = sp.ref_id)
                        when 'visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id)
                        when 'own_visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id) end
      from service_payments sp
     where exists (select 1 from players px where px.id = sp.player_id and px.club_id = public.my_club())  -- 0372: только свой клуб
       and sp.op <> 'opening_balance' and (sp.kind <> 'event' or exists (select 1 from club_events ce where ce.id = sp.ref_id and ce.club_id = club_event_current_club())) -- 0188: остатки до начала учёта не деньги периода; 0210: платежи мероприятий только своего клуба
  ), rows_f as (
    select s.*, case when s.method in ('Наличные', 'Перевод') then s.method else 'не указан' end as method_key
      from src s
     where s.paid_on between p_from and p_to
       and (p_location is null or s.location = p_location)
       and (p_staff is null or s.recorded_by = p_staff)
       and (is_admin() or (s.recorded_by = current_user_id()
                           and s.location in (select la.location from location_admins la where la.user_id = current_user_id())))
  ), rows_m as (
    select * from rows_f where p_method is null or method_key = p_method
  )
  select jsonb_build_object(
    'total', coalesce((select sum(amount) from rows_m), 0),
    'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', method_key, 'sum', sm) order by method_key)
                             from (select method_key, sum(amount) sm from rows_m group by method_key) x), '[]'::jsonb),
    'by_staff', coalesce((select jsonb_agg(jsonb_build_object('staff_id', staff_id, 'name', staff_name, 'sum', sm) order by staff_name)
                            from (select r.recorded_by as staff_id, coalesce(u.display_name, 'не указан') as staff_name, sum(r.amount) sm
                                    from rows_m r left join users u on u.id = r.recorded_by
                                   group by r.recorded_by, u.display_name) x), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
                        'id', r.id, 'kind', r.kind, 'player', pl.full_name, 'amount', r.amount, 'paid_on', r.paid_on,
                        'method', r.method_key, 'staff', coalesce(u.display_name, 'не указан'), 'recorded_at', r.recorded_at,
                        'location', r.location)
                       order by r.paid_on, r.recorded_at nulls last, r.id)
                     from rows_m r join players pl on pl.id = r.player_id left join users u on u.id = r.recorded_by), '[]'::jsonb)
  ) into res;
  return res;
end $function$;

CREATE OR REPLACE FUNCTION public.cash_day_service(p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() and not has_location_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'method', x.method, 'what', x.what,
                                        'player_id', x.player_id, 'full_name', x.full_name, 'recorded_at', x.recorded_at,
                                        'detail', x.detail)
                     order by x.recorded_at nulls last, x.id)
      from (
        select sp.id, sp.amount, sp.method, sp.player_id, pl.full_name, sp.recorded_at,
               case sp.kind when 'equipment' then 'Экипировка' when 'individual' then 'Индивидуальное' when 'visit' then 'Доп. посещение' when 'own_visit' then 'Оплата за визит' when 'event' then 'Мероприятие' else 'Доп. занятие' end as what,
               case sp.kind when 'equipment' then (select eo.location from equipment_orders eo where eo.id = sp.ref_id)
                            when 'extra' then (select es.place from extra_sessions es where es.id = sp.ref_id)
                            when 'visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id)
                        when 'own_visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id) end as loc,
               case when sp.kind = 'event' then (select ce.name from club_events ce where ce.id = sp.ref_id) end as detail
          from service_payments sp join players pl on pl.id = sp.player_id
         where sp.paid_on = p_day and sp.op <> 'opening_balance' and (sp.kind <> 'event' or exists (select 1 from club_events ce where ce.id = sp.ref_id and ce.club_id = club_event_current_club())) -- 0188: остатки до начала учёта не деньги дня; 0210: платежи мероприятий только своего клуба
        union all
        select mp.id, mp.amount, mp.method, mp.player_id, pl.full_name, mp.recorded_at,
               'Взнос матча', null::text,
               concat_ws(' ', to_char(m.played_on, 'DD.MM'), nullif(m.opponent, ''))
          from match_payments mp join players pl on pl.id = mp.player_id join matches m on m.id = mp.match_id
         where mp.paid_on = p_day and mp.method is distinct from 'import' -- 0276 (#1025)
        union all
        select tp.id, tp.amount, tp.method, tp.player_id, pl.full_name, tp.recorded_at,
               'Взнос события', null::text, t.name
          from tournament_payments tp join players pl on pl.id = tp.player_id join tournaments t on t.id = tp.tournament_id
         where tp.paid_on = p_day and tp.method is distinct from 'import' -- 0276 (#1025)
      ) x
     where exists (select 1 from players px where px.id = x.player_id and px.club_id = public.my_club())  -- 0372: только свой клуб
       and (is_admin() or x.loc in (select la.location from location_admins la where la.user_id = current_user_id()))
  ), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.payment_intake_receipt(req uuid, pid uuid, amt numeric, d date, mth text, fm date, branch text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := public.current_user_id(); ex public.payments;
begin
  if me is null or req is null then return null; end if;
  select p.* into ex from public.payments p
    join public.players pl on pl.id = p.player_id
    where p.recorded_by = me and p.request_id = req and p.player_id = pid
      and pl.club_id = public.my_club()  -- 0372: только свой клуб
      and (public.is_admin() or (
        p.intake_branch is not null and public.is_location_admin(p.intake_branch)
        and pl.club_id = public.club_event_current_club()
      ));
  if not found then return null; end if;
  if ex.amount = amt and ex.paid_on = d and ex.for_month is not distinct from fm
     and ex.method is not distinct from mth and (branch is null or branch = ex.intake_branch) then
    return ex.id;
  end if;
  raise exception 'request id reused' using errcode = '22023';
end $function$;

reset check_function_bodies;
