-- 0384 #1236 этап 3м: сообщения администраторам только своего клуба (docs/CLUB_ISOLATION_NOTIFY_ACCEPTANCE.md, У1–У3).
-- Тела функций взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0383), изменены только получатели.
-- Откат: db/ops/rollback-0384-club-isolation-notify.sql.
set check_function_bodies = off;

-- У1, У2. Администраторы клуба c: свои и, пока клуб в базе один, без клуба. Клуб неизвестен и клубов несколько — никому.
-- skip — автор действия; without_location — не отправлять администраторам площадок (сборы).
create or replace function public.enqueue_to_club_admins(c uuid, k text, t text, skip uuid default null, without_location boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare recipient uuid; single_club boolean;
begin
  select count(*) = 1 into single_club from public.clubs;
  for recipient in
    select u.id from public.users u where u.is_admin and u.id is distinct from skip
      and (single_club or u.club_id = c)
      and (not without_location or not exists (select 1 from public.location_admins la where la.user_id = u.id))
  loop
    perform public.enqueue_notification(recipient, k, t);
  end loop;
end $$;
revoke execute on function public.enqueue_to_club_admins(uuid,text,text,uuid,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.notify_link_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare child text; grp text; c uuid;  -- 0384: клуб ребёнка
begin
  select pl.full_name, g.name, pl.club_id into child, grp, c from players pl left join groups g on g.id = pl.group_id where pl.id = new.player_id;
  if (tg_op = 'INSERT' and new.status = 'pending') or (tg_op = 'UPDATE' and old.status = 'rejected' and new.status = 'pending') then
    -- не чаще одного уведомления администратору по паре родитель–ребёнок в час
    if not exists (select 1 from link_notify_log l where l.user_id = new.user_id and l.player_id = new.player_id and l.notified_at > now() - interval '1 hour') then
      insert into link_notify_log (user_id, player_id, notified_at) values (new.user_id, new.player_id, now())
        on conflict (user_id, player_id) do update set notified_at = excluded.notified_at;
      if tg_op = 'INSERT' then
        perform public.enqueue_to_club_admins(c, 'link_request', 'Новый запрос на привязку ребёнка: ' || coalesce(child, '—') || coalesce(' (' || grp || ')', '') || E'.\nОткройте приложение, вкладка «Запросы».');
      else
        perform public.enqueue_to_club_admins(c, 'link_request', 'Повторный запрос на привязку ребёнка: ' || coalesce(child, '—') || E'.\nОткройте приложение, вкладка «Запросы».');
      end if;
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'approved' then
    perform enqueue_notification(new.user_id, 'link_decided', 'Запрос подтверждён: ' || coalesce(child, 'ребёнок') || E' привязан.\nОткройте приложение, чтобы увидеть баллы, расписание и оплату.');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'rejected' then
    perform enqueue_notification(new.user_id, 'link_decided', 'Запрос на привязку ребёнка (' || coalesce(child, '—') || E') отклонён.\nВопросы — администратору клуба.');
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.notify_data_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
      declare who text; c uuid;  -- 0384: клуб пользователя, без него клуб ребёнка
      begin
        if tg_op = 'INSERT' then
          select coalesce(u.display_name, 'без имени'),
                 coalesce(u.club_id, (select p.club_id from player_guardians pg join players p on p.id = pg.player_id where pg.user_id = u.id order by p.club_id limit 1))
            into who, c from users u where u.id = new.user_id;
          perform public.enqueue_to_club_admins(c, 'data_request', 'Запрос на удаление данных от ' || who || E'.\nОткройте приложение, вкладка «Запросы».');
        elsif old.status = 'open' and new.status = 'done' then
          perform enqueue_notification(new.user_id, 'data_request_done', 'Ваш запрос на удаление данных выполнен.');
        elsif old.status = 'open' and new.status = 'rejected' then
          perform enqueue_notification(new.user_id, 'data_request_done', 'Ваш запрос на удаление данных отклонён' || coalesce(': ' || new.note, '') || E'.\nВопросы — администратору клуба.');
        end if;
        return null;
      end $function$;

CREATE OR REPLACE FUNCTION public.booking_cancel(k text, s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare st timestamp; was_paid boolean; marked boolean; hrs numeric; now_local timestamp := now() at time zone 'Asia/Tbilisi'; c uuid; amt numeric; lbl text; nm text; lbl2 text;
begin
  if current_user_id() is null or not is_guardian_of(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if k in ('individual', 'goalkeeper') then
    select ses.starts_at, ses.club_id, b.paid, b.attended is not null, case when b.paid then b.amount else 0 end, ses.topic
      into st, c, was_paid, marked, amt, lbl
      from individual_sessions ses join individual_bookings b on b.session_id = ses.id and b.player_id = p
     where ses.id = s and ses.goalkeepers = (k = 'goalkeeper') for update of b;
  elsif k = 'extra' then
    -- 0351 (#723): закрытая без оплаты запись не «оплачена»: в историю отмен со статусом cancelled и суммой 0
    select e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'), e.club_id, b.paid and waived.player_id is null, b.attended is not null, case when b.paid and waived.player_id is null then coalesce(b.paid_amount, e.amount) else 0 end, e.place
      into st, c, was_paid, marked, amt, lbl
      from extra_sessions e join extra_bookings b on b.session_id = e.id and b.player_id = p
      left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id
     where e.id = s for update of b;
  else
    raise exception 'bad kind' using errcode = '22023';
  end if;
  if st is null then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if marked then raise exception 'attendance marked' using errcode = '22023'; end if;
  if st <= now_local then raise exception 'session already started' using errcode = '22023'; end if;
  hrs := coalesce(nullif(regexp_replace(coalesce((select value from club_settings where club_id = c and key = 'booking.cancelHours'), ''), '[^0-9.]', '', 'g'), '')::numeric, 0);
  if hrs > 0 and st - now_local < make_interval(secs => (hrs * 3600)::double precision) then raise exception 'too late' using errcode = '22023'; end if;
  insert into booking_cancellations (club_id, kind, session_id, player_id, starts_at, label, amount, status, cancelled_by)
    values (c, k, s, p, st, lbl, coalesce(amt, 0), case when was_paid then 'awaiting' else 'cancelled' end, current_user_id());
  if k = 'extra' then
    delete from owner_private.extra_waivers w where w.session_id = s and w.player_id = p;
    delete from extra_bookings where session_id = s and player_id = p;
  else delete from individual_bookings where session_id = s and player_id = p; end if;
  -- админу: только после успешной отмены (при ошибке выше до этого места не доходим, а транзакция откатывается целиком)
  if booking_notify_enabled(c) then
    select full_name into nm from players where id = p;
    -- какое занятие отменили: вид, дата и время (для дополнительной без времени так и пишем, время не придумываем)
    lbl2 := booking_session_label(k, s)
            || case when k = 'extra' and exists (select 1 from extra_sessions e where e.id = s and e.starts_time is null) then ', время не задано' else '' end;
    perform public.enqueue_to_club_admins(c, 'booking', 'Отмена записи на занятие: ' || coalesce(nm, '—') || ', ' || lbl2 || '. Откройте приложение: Ещё → Индивидуальные.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.booking_signup(k text, s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ses individual_sessions; ex extra_sessions; now_local timestamp := now() at time zone 'Asia/Tbilisi'; nm text; cap int; st text;
begin
  if current_user_id() is null or not is_guardian_of(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  select full_name, status into nm, st from players where id = p;
  if st is distinct from 'active' then raise exception 'player not active' using errcode = '22023'; end if;
  if k in ('individual', 'goalkeeper') then
    select * into ses from individual_sessions where id = s and goalkeepers = (k = 'goalkeeper');
    if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
    if ses.starts_at < now_local then raise exception 'session in the past' using errcode = '22023'; end if;
    perform ind_book(s, p);
  elsif k = 'extra' then
    select * into ex from extra_sessions where id = s for update;
    if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
    if ex.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
    if ex.starts_on < now_local::date then raise exception 'session in the past' using errcode = '22023'; end if;
    if ex.starts_time is not null and ex.starts_on + ex.starts_time <= now_local then raise exception 'session in the past' using errcode = '22023'; end if;
    if exists (select 1 from extra_bookings where session_id = s and player_id = p) then raise exception 'already booked' using errcode = '23505'; end if;
    if not extra_eligible(s, p) then raise exception 'not eligible' using errcode = '22023'; end if;
    cap := extra_session_cap(s);
    if cap is not null and (select count(*) from extra_bookings where session_id = s) >= cap then raise exception 'session full' using errcode = '22023'; end if;
    insert into extra_bookings (session_id, player_id) values (s, p);
  else
    raise exception 'bad kind' using errcode = '22023';
  end if;
  perform booking_family_notice((select club_id from players where id = p), null, 'booking_confirm', null, array[p], 'Запись подтверждена: ', ' — ' || booking_session_label(k, s) || '.');
  perform public.enqueue_to_club_admins((select club_id from players where id = p), 'booking', 'Запись на занятие: ' || nm || '. Откройте приложение: Ещё → Индивидуальные.');
end $function$;

CREATE OR REPLACE FUNCTION public.camp_notify_application()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c camps;
begin
  begin
    select * into c from camps where id = new.camp_id;
    if not camp_notify_enabled(c.club_id) then return null; end if;
    if tg_op = 'INSERT' and new.status = 'new' then
      if (select count(*) from camp_applications where camp_id = new.camp_id and created_at > now() - interval '1 hour') > 20 then return null; end if;
      perform public.enqueue_to_club_admins(c.club_id, 'camp_application', 'Новая гостевая заявка на сбор «' || c.name || E'».\nОткройте приложение, раздел «Сборы», заявки.', null, true);
    elsif tg_op = 'UPDATE' and old.status = 'new' and new.status in ('approved', 'rejected') then
      perform enqueue_notification(new.owner_user_id, 'camp_application_decision',
        'Заявка на сбор «' || c.name || '» (' || new.child_name || ') ' || case when new.status = 'approved' then 'подтверждена' else 'отклонена' end || '.'
        || coalesce(E'\nКомментарий: ' || new.decision_note, '')
        || case when new.status = 'approved' then E'\nЗапись и оплата видны в приложении.' else '' end);
    end if;
  exception when others then
    raise warning 'camp_notify_application: %', sqlerrm;
  end;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.camp_notify_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.camps; child text; who text; signup boolean;
begin
  if new.note not in ('parent', 'parent-cancel') then return null; end if;
  begin
    select * into c from public.camps where id = new.camp_id;
    signup := new.note = 'parent' and new.to_status = 'registered' and new.from_status is distinct from 'registered';
    if signup then
      if not public.camp_signup_notify_enabled(c.club_id) then return null; end if;
    elsif new.note = 'parent-cancel' and new.to_status = 'cancelled' then
      if not public.camp_notify_enabled(c.club_id) then return null; end if;
    else
      return null;
    end if;
    if (select count(*) from public.camp_participant_events e where e.participant_id = new.participant_id and e.note = new.note
          and e.to_status = new.to_status and e.from_status is distinct from e.to_status and e.at > new.at - interval '1 day') > 3 then
      return null;
    end if;
    select public.camp_notify_name(coalesce(pl.full_name, cp.guest_name)) into child
      from public.camp_participants cp left join public.players pl on pl.id = cp.player_id where cp.id = new.participant_id;
    select public.camp_notify_name(display_name) into who from public.users where id = new.actor_id;
    if signup then
      perform public.camp_enqueue_signup_admins(c.club_id, 'Новая запись на сбор «' || c.name || '»: ' || coalesce(child, '—') || E'.\nЗаписал родитель: ' || coalesce(who, '—')
        || E'.\nОткройте приложение, раздел «Сборы».', new.actor_id);
    elsif new.note = 'parent-cancel' and new.to_status = 'cancelled' then
      perform public.enqueue_to_club_admins(c.club_id, 'camp_cancel', 'Отмена записи на сбор «' || c.name || '»: ' || coalesce(child, '—') || E'.\nОтменил: ' || coalesce(who, '—')
        || ', ' || to_char(new.at at time zone 'Asia/Tbilisi', 'DD.MM.YYYY HH24:MI')
        || E'.\nВнесено: ' || trim(to_char(coalesce(new.paid, 0), 'FM999999990.00')) || ' ₾'
        || case when coalesce(new.paid, 0) > 0 then E'.\nНужно определить возврат по условиям отмены.' else E'.\nПлатежей нет, возврат не требуется.' end, new.actor_id, true);
    end if;
  exception when others then
    raise warning 'camp_notify_event: %', sqlerrm;
  end;
  return null;
end $function$;

reset check_function_bodies;
