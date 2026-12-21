-- 0367 #1236 этап 3б: функции матчей сверяют клуб матча (#843; docs/CLUB_ISOLATION_MATCHES_ACCEPTANCE.md, М1–М8).
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0363) и дополнены только проверкой клуба.

-- М1. Матч чужого клуба: 42501. Несуществующий матч — без ответа здесь (функции отвечают своим «not found»).
create or replace function public.match_assert_club(m uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.matches x where x.id = m)
     and public.club_of_match(m) is distinct from public.my_club() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;
revoke all on function public.match_assert_club(uuid) from public, anon;
grant execute on function public.match_assert_club(uuid) to authenticated, service_role;

-- М2.
CREATE OR REPLACE FUNCTION public.match_assert_fees(m uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  perform public.match_assert_club(m); -- 0367: клуб матча для администратора и тренера (#843)
  if is_admin() then return; end if;
  if not is_any_coach() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (
    select 1 from matches x left join tournaments t on t.id = x.tournament_id
     where x.id = m and (x.kind = 'friendly' or t.id is null or t.kind = 'cup')
  ) then raise exception 'forbidden' using errcode = '42501'; end if;
end $function$;

-- М3.
CREATE OR REPLACE FUNCTION public.match_discount(m uuid, pid uuid, due numeric, why text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare old_due numeric;
begin
  perform public.event_assert_admin();
  perform public.match_assert_club(m); -- 0367
  if due is null or due < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if length(trim(coalesce(why, ''))) < 3 then raise exception 'discount needs reason' using errcode = '22023'; end if;
  select amount into old_due from public.match_fees where match_id = m and player_id = pid for update;
  if not found then raise exception 'player not in match fees' using errcode = 'P0002'; end if;
  if old_due = due then return; end if;
  update public.match_fees set amount = due where match_id = m and player_id = pid;
  insert into public.fee_discount_log (kind, ref_id, player_id, old_amount, new_amount, reason, created_by)
    values ('match', m, pid, old_due, due, trim(why), public.current_user_id());
  perform public.match_fee_recalc(m, pid);
end $function$;

CREATE OR REPLACE FUNCTION public.match_fee_remove(m uuid, pid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform public.event_assert_admin();
  perform public.match_assert_club(m); -- 0367
  perform 1 from public.match_fees f where f.match_id = m and f.player_id = pid for update;
  if public.mp_paid(m, pid) > 0 or exists (select 1 from public.match_payments where match_id = m and player_id = pid) then
    raise exception 'fee already paid';
  end if;
  delete from public.match_fees where match_id = m and player_id = pid;
end $function$;

CREATE OR REPLACE FUNCTION public.match_cancel_payment(payid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare p public.match_payments;
begin
  perform public.event_assert_admin();
  select * into p from public.match_payments where id = payid;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  perform public.match_assert_club(p.match_id); -- 0367: клуб матча платежа
  perform 1 from public.match_fees f where f.match_id = p.match_id and f.player_id = p.player_id for update;
  if not found then raise exception 'not cancellable' using errcode = '22023'; end if;
  if p.amount <= 0 or p.cancels is not null or exists (select 1 from public.match_payments where cancels = payid) then
    raise exception 'not cancellable' using errcode = '22023';
  end if;
  insert into public.match_payments (match_id, player_id, amount, paid_on, comment, cancels)
    values (p.match_id, p.player_id, -p.amount, current_date, 'Отмена оплаты', payid);
  perform public.match_fee_recalc(p.match_id, p.player_id);
end $function$;

-- М4.
CREATE OR REPLACE FUNCTION public.match_rsvp_cancel(m uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare mt matches;
begin
  perform match_assert_club(m); -- 0367: чужой клуб — отказ до любых сведений о матче
  mt := rsvp_lock_match(m);
  -- 0227: отмену матча выполняет администратор (тренер клуба отменить не может)
  if not is_admin_of(club_of_match(m)) then raise exception 'only admin can cancel or reschedule' using errcode = '42501'; end if;
  if mt.lifecycle_status = 'draft' then raise exception 'draft is deleted, not cancelled' using errcode = '55000'; end if;
  if mt.lifecycle_status <> 'published' then raise exception 'match is already cancelled' using errcode = '55000'; end if;
  update matches set lifecycle_status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = current_user_id(),
    cancel_reason = nullif(trim(p_reason), '') where id = m;
  -- отменённый матч не должен висеть долгом: взносы без оплат снимаются, с оплатой остаются
  if mt.fee is not null then perform rsvp_fee_drop(m); end if;
  perform rsvp_log(mt, 'cancelled', jsonb_build_object('reason', nullif(trim(p_reason), ''), 'was_started', clock_timestamp() >= mt.starts_at));
end $function$;

CREATE OR REPLACE FUNCTION public.match_staff_set(m uuid, staff jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare el jsonb; c text; r text;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform match_assert_club(m); -- 0367
  if not exists (select 1 from matches where id = m) then raise exception 'not found' using errcode = 'P0002'; end if;
  if staff is null or jsonb_typeof(staff) <> 'array' then raise exception 'bad staff' using errcode = '22023'; end if;
  delete from match_staff where match_id = m;
  for el in select * from jsonb_array_elements(staff) loop
    c := nullif(trim(el->>'coach'), '');
    r := el->>'role';
    if c is null then raise exception 'fields required' using errcode = '22023'; end if;
    if r is null or r not in ('Тренер', 'Тренер на стажировке', 'Оператор') then raise exception 'bad role' using errcode = '22023'; end if;
    insert into match_staff (match_id, coach, role, reg) values (m, c, r, coalesce((el->>'reg')::boolean, true))
      on conflict (match_id, coach, role) do update set reg = excluded.reg;
  end loop;
end $function$;

-- М5.
CREATE OR REPLACE FUNCTION public.match_fees_sync_played(m uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare mt matches;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform match_assert_club(m); -- 0367
  select * into mt from matches where id = m for update;
  if mt.id is null then raise exception 'match not found'; end if;
  return match_fees_apply_played(mt.id);
end $function$;

-- М6.
CREATE OR REPLACE FUNCTION public.match_staff_list(p_from date, p_to date)
 RETURNS TABLE(match_id uuid, played_on date, team text, opponent text, goals_for integer, goals_against integer, staff jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_user_id() is null or not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'bad period' using errcode = '22023'; end if;
  if p_to - p_from > 400 then raise exception 'period too large' using errcode = '22023'; end if;
  return query
  select mt.id, mt.played_on, mt.team, mt.opponent, mt.goals_for, mt.goals_against,
    coalesce((select jsonb_agg(jsonb_build_object('coach', s.coach, 'role', s.role, 'reg', s.reg) order by s.role desc, s.coach)
              from match_staff s where s.match_id = mt.id), '[]'::jsonb)
  from matches mt
  where mt.played_on between p_from and p_to and mt.goals_for is not null
    and mt.club_id = my_club() -- 0367: только матчи своего клуба
  order by mt.played_on, mt.team;
end $function$;
