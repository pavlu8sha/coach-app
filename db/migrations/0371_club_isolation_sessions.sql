-- 0371 #1236 этап 3е: индивидуальные и дополнительные тренировки сверяют клуб (docs/CLUB_ISOLATION_SESSIONS_ACCEPTANCE.md, Д1–Д7).
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0370) и дополнены только
-- проверкой клуба (строки «0371:» через assert_my_club из 0369), фильтром списков и клубом новых занятий.
-- Откат: db/ops/rollback-0371-club-isolation-sessions.sql. Требует 0369 (assert_my_club).

CREATE OR REPLACE FUNCTION public.ind_add_player(s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_ind_session(s));
  perform public.assert_my_club(public.club_of_player(p));  -- 0371: строка своего клуба
  perform ind_assert_admin();
  perform ind_book(s, p);
  perform booking_family_notice((select club_id from players where id = p), null, 'booking_confirm', null, array[p], 'Запись подтверждена: ', ' — ' || booking_session_label('individual', s) || '.');
end $function$;

CREATE OR REPLACE FUNCTION public.ind_remove_player(s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_ind_session(s));  -- 0371: строка своего клуба
  perform ind_assert_admin();
  if exists (select 1 from individual_bookings where session_id = s and player_id = p and paid) then raise exception 'booking is paid' using errcode = '22023'; end if;
  delete from individual_bookings where session_id = s and player_id = p;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.ind_delete_session(s uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses individual_sessions; lbl text; pls uuid[];
begin
  perform public.assert_my_club(public.club_of_ind_session(s));  -- 0371: строка своего клуба
  perform ind_assert_admin();
  select * into ses from individual_sessions where id = s;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if exists (select 1 from individual_bookings where session_id = s and paid) then raise exception 'session has payments' using errcode = '22023'; end if;
  lbl := booking_session_label('individual', s);
  pls := array(select player_id from individual_bookings where session_id = s);
  if ses.auto then insert into individual_skips (club_id, external_id) values (ses.club_id, ses.external_id) on conflict do nothing; end if;
  delete from individual_sessions where id = s;
  perform booking_family_notice(ses.club_id, null, 'booking_cancelled', null, pls, 'Занятие отменено: ' || lbl || '. Записан(ы): ', '.');
end $function$;

CREATE OR REPLACE FUNCTION public.ind_set_attended(s uuid, p uuid, was boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st timestamp;
begin
  perform public.assert_my_club(public.club_of_ind_session(s));  -- 0371: строка своего клуба
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select starts_at into st from individual_sessions where id = s;
  if st is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  if not is_admin() and st > (now() at time zone 'Asia/Tbilisi') then raise exception 'date in the future' using errcode = '22023'; end if;
  update individual_bookings set attended = was where session_id = s and player_id = p;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.ind_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b individual_bookings; orig service_payments;
begin
  perform public.assert_my_club(public.club_of_ind_session(s));  -- 0371: строка своего клуба
  perform ind_assert_admin();
  select * into b from individual_bookings where session_id = s and player_id = p for update;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if coalesce(is_paid, false) then
    if b.paid then return; end if;
    perform service_method_ok(mth);
    update individual_bookings set paid = true where session_id = s and player_id = p;
    if b.amount <> 0 then perform service_payment_add('individual', s, p, b.amount, d, mth); end if;
  else
    if not b.paid then return; end if;
    orig := service_payment_original('individual', s, p);
    update individual_bookings set paid = false where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('individual', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.ind_edit_session(s uuid, d date, t time without time zone, theme text, gk boolean DEFAULT NULL::boolean, t_end time without time zone DEFAULT NULL::time without time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses individual_sessions; ext text; new_gk boolean; cap int; n int; old_label text; pls uuid[];
begin
  perform public.assert_my_club(public.club_of_ind_session(s));  -- 0371: строка своего клуба
  perform ind_assert_admin();
  if t_end is not null and t_end <= t then raise exception 'end before start' using errcode = '22023'; end if;
  select * into ses from individual_sessions where id = s;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  new_gk := coalesce(gk, ses.goalkeepers);
  if exists (select 1 from individual_bookings where session_id = s and paid) and (d + t) <> ses.starts_at then raise exception 'session has payments' using errcode = '22023'; end if;
  if new_gk <> ses.goalkeepers then
    cap := coalesce(ses.capacity, ind_cap(ses.club_id, new_gk));
    select count(*) into n from individual_bookings where session_id = s;
    if cap is not null and n > cap then raise exception 'session full' using errcode = '22023'; end if;
  end if;
  ext := 'IND-' || to_char(d, 'YYYY-MM-DD') || '-' || to_char(t, 'HH24MI') || case when new_gk then '-GK' else '' end;
  if ext <> ses.external_id and exists (select 1 from individual_sessions where club_id = ses.club_id and external_id = ext) then raise exception 'session exists' using errcode = '23505'; end if;
  old_label := booking_session_label('individual', s);
  update individual_sessions set ends_at = case when t_end is not null then d + t_end end, starts_at = (d + t), external_id = ext, topic = nullif(trim(theme), ''), goalkeepers = new_gk where id = s;
  if ses.auto and ext <> ses.external_id then insert into individual_skips (club_id, external_id) values (ses.club_id, ses.external_id) on conflict do nothing; end if;
  if (d + t) <> ses.starts_at or new_gk <> ses.goalkeepers or (case when t_end is not null then d + t_end end) is distinct from ses.ends_at then
    pls := array(select player_id from individual_bookings where session_id = s);
    perform booking_family_notice(ses.club_id, null, 'booking_changed', null, pls, 'Занятие изменено: было ' || old_label || ', теперь ' || booking_session_label('individual', s) || '. Запись сохранена; если новое время не подходит, отмените её в приложении. Записан(ы): ', '.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.ind_set_regular(p uuid, gk boolean, on_ boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid;
begin
  perform public.assert_my_club(public.club_of_player(p));  -- 0371: строка своего клуба
  perform ind_assert_admin();
  select club_id into c from players where id = p;
  if c is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if on_ then insert into individual_regulars (club_id, player_id, goalkeepers) values (c, p, coalesce(gk, false)) on conflict do nothing;
  else delete from individual_regulars where club_id = c and player_id = p and goalkeepers = coalesce(gk, false); end if;
end $function$;

CREATE OR REPLACE FUNCTION public.ind_slot_member_set(tpl uuid, p uuid, mth date, on_ boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t individual_templates; m date := date_trunc('month', mth)::date; local_now timestamp := now() at time zone 'Asia/Tbilisi'; s record; labels text[] := '{}';
begin
  perform public.assert_my_club(public.club_of_ind_template(tpl));
  perform public.assert_my_club(public.club_of_player(p));  -- 0371: строка своего клуба
  perform ind_assert_admin();
  select * into t from individual_templates where id = tpl;
  if not found then raise exception 'template not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from players where id = p and club_id = t.club_id) then raise exception 'player not in club' using errcode = '22023'; end if;
  if coalesce(on_, false) and not exists (select 1 from players where id = p and status = 'active') then raise exception 'player not active' using errcode = '22023'; end if;
  if coalesce(on_, false) then
    insert into individual_slot_members (template_id, player_id, month) values (tpl, p, m) on conflict do nothing;
  else
    delete from individual_slot_members where template_id = tpl and player_id = p and month = m;
  end if;
  for s in select id from individual_sessions
            where club_id = t.club_id and goalkeepers = t.goalkeepers and extract(isodow from starts_at)::int = t.isodow
              and starts_at::time = t.start_time and date_trunc('month', starts_at)::date = m and starts_at > local_now loop
    if coalesce(on_, false) then
      begin perform ind_book(s.id, p); labels := labels || booking_session_label('individual', s.id); exception when others then null; end; -- уже записан или нет мест
    else
      delete from individual_bookings where session_id = s.id and player_id = p and not paid;
    end if;
  end loop;
  if coalesce(cardinality(labels), 0) > 0 then
    perform booking_family_notice(t.club_id, null, 'booking_auto', null, array[p], 'Постоянная запись: ', ' записан(а) на: ' || array_to_string(labels, '; ') || '. Отменить запись можно в приложении до начала тренировки.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_edit_session(s uuid, d date, amt numeric, plc text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses extra_sessions; old_label text;
begin
  perform public.assert_my_club(public.club_of_extra_session(s));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  if amt is null or amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if d is null then raise exception 'date required' using errcode = '22023'; end if;
  if amt <> ses.amount and exists (select 1 from extra_bookings where session_id = s and paid) then raise exception 'session has payments' using errcode = '22023'; end if;
  old_label := booking_session_label('extra', s);
  update extra_sessions set starts_on = d, amount = amt, place = nullif(trim(plc), '') where id = s;
  if d <> ses.starts_on or amt <> ses.amount or nullif(trim(plc), '') is distinct from ses.place then
    perform extra_log(s, 'edited', jsonb_build_object('before', jsonb_build_object('starts_on', ses.starts_on, 'amount', ses.amount, 'place', ses.place),
                                                      'after', jsonb_build_object('starts_on', d, 'amount', amt, 'place', nullif(trim(plc), ''))));
  end if;
  if d <> ses.starts_on or nullif(trim(plc), '') is distinct from ses.place then
    perform booking_family_notice(ses.club_id, null, 'booking_changed', null, array(select player_id from extra_bookings where session_id = s),
      'Тренировка изменена: было ' || old_label || ', теперь ' || booking_session_label('extra', s) || '. Запись сохранена; если новые условия не подходят, отмените её в приложении. Записан(ы): ', '.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_delete_session(s uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_extra_session(s));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from extra_bookings where session_id = s and paid) then raise exception 'session has payments' using errcode = '22023'; end if;
  delete from extra_sessions where id = s;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_add_player(s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid; pc uuid; cap int; canc timestamptz;
begin
  perform public.assert_my_club(public.club_of_extra_session(s));
  perform public.assert_my_club(public.club_of_player(p));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select club_id, cancelled_at into c, canc from extra_sessions where id = s for update;
  if c is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  if canc is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  select club_id into pc from players where id = p;
  if pc is null or pc <> c then raise exception 'player not in club' using errcode = '22023'; end if;
  if exists (select 1 from extra_bookings where session_id = s and player_id = p) then raise exception 'already booked' using errcode = '23505'; end if;
  cap := extra_session_cap(s);
  if cap is not null and (select count(*) from extra_bookings where session_id = s) >= cap then raise exception 'session full' using errcode = '22023'; end if;
  insert into extra_bookings (session_id, player_id) values (s, p);
  perform booking_family_notice(c, null, 'booking_confirm', null, array[p], 'Запись подтверждена: ', ' — ' || booking_session_label('extra', s) || '.');
end $function$;

CREATE OR REPLACE FUNCTION public.extra_remove_player(s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_extra_session(s));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from extra_bookings where session_id = s and player_id = p and paid) then raise exception 'booking is paid' using errcode = '22023'; end if;
  delete from extra_bookings where session_id = s and player_id = p;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_set_attended(s uuid, p uuid, was boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date; canc timestamptz;
begin
  perform public.assert_my_club(public.club_of_extra_session(s));  -- 0371: строка своего клуба
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select starts_on, cancelled_at into d, canc from extra_sessions where id = s;
  if d is null then raise exception 'session not found' using errcode = 'P0002'; end if;
  if canc is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  if not is_admin() and d > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'date in the future' using errcode = '22023'; end if;
  update extra_bookings set attended = was where session_id = s and player_id = p;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_set_time(s uuid, t_start time without time zone, t_end time without time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses extra_sessions; old_label text;
begin
  perform public.assert_my_club(public.club_of_extra_session(s));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  if t_end is not null and t_start is null then raise exception 'start required' using errcode = '22023'; end if;
  if t_start is not null and t_end is not null and t_end <= t_start then raise exception 'end before start' using errcode = '22023'; end if;
  old_label := booking_session_label('extra', s);
  update extra_sessions set starts_time = t_start, ends_time = t_end where id = s;
  if t_start is distinct from ses.starts_time or t_end is distinct from ses.ends_time then
    perform extra_log(s, 'time_set', jsonb_build_object('before', jsonb_build_object('starts_time', ses.starts_time, 'ends_time', ses.ends_time),
                                                       'after', jsonb_build_object('starts_time', t_start, 'ends_time', t_end)));
    perform booking_family_notice(ses.club_id, null, 'booking_changed', null, array(select player_id from extra_bookings where session_id = s),
      'Тренировка изменена: было ' || old_label || ', теперь ' || booking_session_label('extra', s) || '. Запись сохранена; если новое время не подходит, отмените её в приложении. Записан(ы): ', '.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_set_capacity(s uuid, cap integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses extra_sessions; n int; eff int;
begin
  perform public.assert_my_club(public.club_of_extra_session(s));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  if cap is not null and (cap < 1 or cap > 100) then raise exception 'bad capacity' using errcode = '22023'; end if;
  update extra_sessions set capacity = cap where id = s;
  perform extra_log(s, 'capacity_set', jsonb_build_object('before', ses.capacity, 'after', cap));
  eff := coalesce(cap, extra_cap(ses.club_id));
  select count(*)::int into n from extra_bookings where session_id = s;
  return case when eff is not null and n > eff then n - eff else 0 end;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_target_group(s uuid, g uuid, on_ boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses extra_sessions; n int := 0; newp uuid[];
begin
  perform public.assert_my_club(public.club_of_extra_session(s));
  perform public.assert_my_club(public.club_of_group(g));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  if not exists (select 1 from groups where id = g and club_id = ses.club_id) then raise exception 'group not found' using errcode = 'P0002'; end if;
  if coalesce(on_, false) then
    newp := array(select pl.id from players pl where pl.group_id = g and pl.status = 'active'
                    and not exists (select 1 from extra_session_groups x where x.session_id = s and x.group_id = pl.group_id)
                    and not exists (select 1 from extra_session_players x where x.session_id = s and x.player_id = pl.id));
    insert into extra_session_groups (session_id, group_id, added_by) values (s, g, current_user_id()) on conflict do nothing;
    update extra_sessions set targeted = true where id = s;
    perform extra_log(s, 'target_group_added', jsonb_build_object('group_id', g));
    perform booking_family_notice(ses.club_id, 'extra', 'booking_extra_invite', s, newp, 'Дополнительная тренировка: ' || booking_session_label('extra', s) || '. Приглашены: ', '. Запись: «Расписание» → «Запись на занятия».');
  else
    delete from extra_session_groups where session_id = s and group_id = g;
    select count(*)::int into n from extra_bookings b where b.session_id = s and not extra_eligible(s, b.player_id)
       and exists (select 1 from players pl where pl.id = b.player_id and pl.group_id = g);
    perform extra_log(s, 'target_group_removed', jsonb_build_object('group_id', g, 'bookings_without_access', n));
  end if;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_target_player(s uuid, p uuid, on_ boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses extra_sessions; n int := 0; was_target boolean;
begin
  perform public.assert_my_club(public.club_of_extra_session(s));
  perform public.assert_my_club(public.club_of_player(p));  -- 0371: строка своего клуба
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  if not exists (select 1 from players where id = p and club_id = ses.club_id) then raise exception 'player not in club' using errcode = '22023'; end if;
  if coalesce(on_, false) then
    was_target := exists (select 1 from extra_session_players x where x.session_id = s and x.player_id = p)
               or exists (select 1 from extra_session_groups x join players pl on pl.group_id = x.group_id where x.session_id = s and pl.id = p);
    insert into extra_session_players (session_id, player_id, added_by) values (s, p, current_user_id()) on conflict do nothing;
    update extra_sessions set targeted = true where id = s;
    perform extra_log(s, 'target_player_added', jsonb_build_object('player_id', p));
    if not was_target then
      perform booking_family_notice(ses.club_id, 'extra', 'booking_extra_invite', s, array[p], 'Дополнительная тренировка: ' || booking_session_label('extra', s) || '. Приглашены: ', '. Запись: «Расписание» → «Запись на занятия».');
    end if;
  else
    delete from extra_session_players where session_id = s and player_id = p;
    select count(*)::int into n from extra_bookings b where b.session_id = s and b.player_id = p and not extra_eligible(s, p);
    perform extra_log(s, 'target_player_removed', jsonb_build_object('player_id', p, 'bookings_without_access', n));
  end if;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_ineligible(s uuid)
 RETURNS TABLE(player_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_extra_session(s));  -- 0371: строка своего клуба
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select b.player_id from extra_bookings b where b.session_id = s and not extra_eligible(s, b.player_id);
end $function$;

CREATE OR REPLACE FUNCTION public.ind_create_session(d date, t time without time zone, gk boolean, theme text, t_end time without time zone DEFAULT NULL::time without time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid; sid uuid; ext text;
begin
  perform ind_assert_admin();
  if d is null or t is null then raise exception 'date required' using errcode = '22023'; end if;
  if t_end is not null and t_end <= t then raise exception 'end before start' using errcode = '22023'; end if;
  c := public.my_club();  -- 0371: занятие в клубе администратора, не в первом клубе базы
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  ext := 'IND-' || to_char(d, 'YYYY-MM-DD') || '-' || to_char(t, 'HH24MI') || case when gk then '-GK' else '' end;
  if exists (select 1 from individual_sessions where club_id = c and external_id = ext) then raise exception 'session exists' using errcode = '23505'; end if;
  insert into individual_sessions (club_id, external_id, starts_at, ends_at, topic, goalkeepers)
  values (c, ext, (d + t), case when t_end is not null then d + t_end end, nullif(trim(theme), ''), coalesce(gk, false)) returning id into sid;
  return sid;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_create_session(d date, amt numeric, plc text, grps uuid[] DEFAULT NULL::uuid[], pls uuid[] DEFAULT NULL::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid; sid uuid; g uuid; pl uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if d is null then raise exception 'date required' using errcode = '22023'; end if;
  if amt is null or amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  c := public.my_club();  -- 0371: занятие в клубе администратора, не в первом клубе базы
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into extra_sessions (club_id, starts_on, amount, place, targeted)
    values (c, d, amt, nullif(trim(plc), ''), coalesce(cardinality(grps), 0) + coalesce(cardinality(pls), 0) > 0) returning id into sid;
  foreach g in array coalesce(grps, '{}') loop
    if not exists (select 1 from groups where id = g and club_id = c) then raise exception 'group not found' using errcode = 'P0002'; end if;
    insert into extra_session_groups (session_id, group_id, added_by) values (sid, g, current_user_id()) on conflict do nothing;
  end loop;
  foreach pl in array coalesce(pls, '{}') loop
    if not exists (select 1 from players where id = pl and club_id = c) then raise exception 'player not in club' using errcode = '22023'; end if;
    insert into extra_session_players (session_id, player_id, added_by) values (sid, pl, current_user_id()) on conflict do nothing;
  end loop;
  perform booking_family_notice(c, 'extra', 'booking_extra_invite', sid, array(select r.player_id from extra_recipients(sid) r), 'Дополнительная тренировка: ' || booking_session_label('extra', sid) || '. Приглашены: ', '. Запись: «Расписание» → «Запись на занятия».');
  perform extra_log(sid, 'created', jsonb_build_object('starts_on', d, 'amount', amt, 'place', nullif(trim(plc), ''), 'groups', coalesce(grps, '{}'), 'players', coalesce(pls, '{}')));
  return sid;
end $function$;

CREATE OR REPLACE FUNCTION public.ind_roster_list(d_from date, d_to date)
 RETURNS TABLE(session_id uuid, starts_at timestamp without time zone, topic text, goalkeepers boolean, player_id uuid, full_name text, attended boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d_from is null or d_to is null or d_to < d_from then raise exception 'bad period' using errcode = '22023'; end if;
  if d_to - d_from > 120 then raise exception 'period too large' using errcode = '22023'; end if;
  return query
  select s.id, s.starts_at, s.topic, s.goalkeepers, b.player_id, p.full_name, b.attended
  from individual_sessions s
  left join individual_bookings b on b.session_id = s.id
  left join players p on p.id = b.player_id
  where s.club_id = public.my_club()  -- 0371: только свой клуб
    and s.starts_at >= d_from::timestamp and s.starts_at < (d_to + 1)::timestamp
  order by s.starts_at desc, p.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_roster_list(d_from date, d_to date)
 RETURNS TABLE(session_id uuid, starts_on date, place text, player_id uuid, full_name text, attended boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d_from is null or d_to is null or d_to < d_from then raise exception 'bad period' using errcode = '22023'; end if;
  if d_to - d_from > 120 then raise exception 'period too large' using errcode = '22023'; end if;
  return query
  select s.id, s.starts_on, s.place, b.player_id, p.full_name, b.attended
  from extra_sessions s
  left join extra_bookings b on b.session_id = s.id
  left join players p on p.id = b.player_id
  where s.club_id = public.my_club()  -- 0371: только свой клуб
    and s.starts_on between d_from and d_to and s.cancelled_at is null
  order by s.starts_on desc, p.full_name;
end $function$;

CREATE OR REPLACE FUNCTION public.ind_regulars_overflow(mth date)
 RETURNS TABLE(template_id uuid, regulars integer, cap integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m date := date_trunc('month', mth)::date;
begin
  perform ind_assert_admin();
  return query
    select t.id, count(sm.player_id)::int, ind_cap(t.club_id, t.goalkeepers)
      from individual_templates t
      join individual_slot_members sm on sm.template_id = t.id and sm.month = m
      join players p on p.id = sm.player_id and p.status = 'active'
     where t.active and t.club_id = public.my_club()  -- 0371: только свой клуб
     group by t.id, t.club_id, t.goalkeepers
    having ind_cap(t.club_id, t.goalkeepers) is not null and count(sm.player_id) > ind_cap(t.club_id, t.goalkeepers);
end $function$;
