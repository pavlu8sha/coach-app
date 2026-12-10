-- 0270: отмена и удаление события (чемпионат, фестиваль, кубок). Условия приёмки: docs/EVENT_CANCEL_DELETE_ACCEPTANCE.md.
-- Статус cancelled (причина и время), event_cancel / event_restore / event_delete только для администратора.
-- На отменённом событии нельзя добавлять состав, игры и принимать платежи (триггеры, чтобы не пересоздавать тела event_pay, event_roster_add, event_add_game).
-- event_set_status: тело из 0103 + запрет менять отменённое событие. my_tournaments: тело из 0173 + статус (последние определения найдены grep -lEi "function +(public\.)?имя *\(").
-- Откат: db/ops/rollback-0270-event-cancel-delete.sql.

alter table public.tournaments drop constraint if exists tournaments_status_check;
alter table public.tournaments add constraint tournaments_status_check check (status in ('active', 'finished', 'cancelled'));
alter table public.tournaments add column if not exists cancel_reason text;
alter table public.tournaments add column if not exists cancelled_at timestamptz;

create or replace function public.event_set_status(t uuid, s text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare cur text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if s not in ('active', 'finished') then raise exception 'invalid status'; end if;
  select status into cur from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if cur = 'cancelled' then raise exception 'event cancelled'; end if;
  update public.tournaments set status = s where id = t;
end $$;
revoke execute on function public.event_set_status(uuid, text) from public, anon;
grant execute on function public.event_set_status(uuid, text) to authenticated;

create or replace function public.event_cancel(t uuid, reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare cur text; r text := nullif(trim(coalesce(reason, '')), '');
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if r is null then raise exception 'reason required'; end if;
  if char_length(r) > 200 then raise exception 'reason too long'; end if;
  select status into cur from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if cur = 'cancelled' then raise exception 'already cancelled'; end if;
  update public.tournaments set status = 'cancelled', cancel_reason = r, cancelled_at = now() where id = t;
end $$;
revoke execute on function public.event_cancel(uuid, text) from public, anon;
grant execute on function public.event_cancel(uuid, text) to authenticated;

create or replace function public.event_restore(t uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare cur text;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select status into cur from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if cur <> 'cancelled' then raise exception 'not cancelled'; end if;
  update public.tournaments set status = 'active', cancel_reason = null, cancelled_at = null where id = t;
end $$;
revoke execute on function public.event_restore(uuid) from public, anon;
grant execute on function public.event_restore(uuid) to authenticated;

-- Удаление: только событие без игр, без платежей (включая отменённые) и без взносов с отметкой «оплачен»; неоплаченный состав удаляется вместе с событием.
create or replace function public.event_delete(t uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.tournaments where id = t for update;
  if not found then raise exception 'event not found'; end if;
  if exists (select 1 from public.matches where tournament_id = t)
     or exists (select 1 from public.tournament_payments where tournament_id = t)
     or exists (select 1 from public.tournament_fees where tournament_id = t and paid) then
    raise exception 'event not empty';
  end if;
  delete from public.tournaments where id = t;
end $$;
revoke execute on function public.event_delete(uuid) from public, anon;
grant execute on function public.event_delete(uuid) to authenticated;

-- Запреты на отменённом событии
create or replace function public.event_cancelled_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare tid uuid; st text;
begin
  if tg_table_name = 'tournament_payments' then
    if new.amount <= 0 then return new; end if;
  end if;
  tid := new.tournament_id;
  if tid is not null then
    -- FOR KEY SHARE конфликтует с FOR UPDATE из event_cancel/event_delete/event_set_status: запись и отмена сериализуются,
    -- запись не может оказаться в событии, отменённом параллельной транзакцией (ревью #1041, P1)
    select status into st from public.tournaments where id = tid for key share;
    if st = 'cancelled' then raise exception 'event cancelled'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.event_cancelled_guard() from public, anon, authenticated;
drop trigger if exists tournament_fees_cancelled_guard on public.tournament_fees;
create trigger tournament_fees_cancelled_guard before insert on public.tournament_fees for each row execute function public.event_cancelled_guard();
drop trigger if exists tournament_payments_cancelled_guard on public.tournament_payments;
create trigger tournament_payments_cancelled_guard before insert on public.tournament_payments for each row execute function public.event_cancelled_guard();
drop trigger if exists matches_event_cancelled_guard on public.matches;
create trigger matches_event_cancelled_guard before insert or update of tournament_id on public.matches for each row execute function public.event_cancelled_guard();

-- event_list: тело из 0103 + причина отмены (последнее определение: grep -lEi "function +(public\.)?event_list *\(" даёт 0103)
drop function if exists public.event_list();
create function public.event_list()
returns table (id uuid, team text, kind text, name text, starts_on date, players int, games int, status text, cancel_reason text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform event_assert_staff();
  return query
    select t.id, t.team, t.kind, t.name, t.starts_on,
           (select count(*)::int from tournament_fees f where f.tournament_id = t.id),
           (select count(*)::int from matches m where m.tournament_id = t.id),
           t.status, t.cancel_reason
      from tournaments t
     order by t.starts_on desc nulls last, t.name;
end $$;
revoke execute on function public.event_list() from public, anon;
grant execute on function public.event_list() to authenticated;

drop function if exists public.my_tournaments();
create function public.my_tournaments()
 returns table(id uuid, team text, kind text, name text, starts_on date, games integer, status text, cancel_reason text)
 language sql stable security definer set search_path to 'public'
as $function$
  select t.id, t.team, t.kind, t.name, t.starts_on,
    (select count(*)::int from matches m where m.tournament_id = t.id),
    t.status, t.cancel_reason
  from tournaments t
  where exists (
    select 1
    from tournament_fees f
    join player_guardians pg on pg.player_id = f.player_id
    where f.tournament_id = t.id
      and pg.user_id = auth.uid()
      and parent_access_ok(pg.user_id, pg.player_id)
  )
  order by t.starts_on desc nulls last, t.name;
$function$;
revoke execute on function public.my_tournaments() from public, anon;
grant execute on function public.my_tournaments() to authenticated;
