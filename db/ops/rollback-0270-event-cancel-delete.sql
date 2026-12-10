-- Откат 0270: убирает функции отмены/удаления и триггеры; возвращает статус к active/finished и прежние event_set_status и my_tournaments.
-- Выполнять только если нет отменённых событий (иначе сначала event_restore или ручное решение): проверка ниже остановит откат.
do $$ begin
  if exists (select 1 from public.tournaments where status = 'cancelled') then raise exception 'есть отменённые события: сначала верните их (event_restore)'; end if;
end $$;
drop trigger if exists tournament_fees_cancelled_guard on public.tournament_fees;
drop trigger if exists tournament_payments_cancelled_guard on public.tournament_payments;
drop trigger if exists matches_event_cancelled_guard on public.matches;
drop function if exists public.event_cancelled_guard();
drop function if exists public.event_cancel(uuid, text);
drop function if exists public.event_restore(uuid);
drop function if exists public.event_delete(uuid);
alter table public.tournaments drop constraint if exists tournaments_status_check;
alter table public.tournaments add constraint tournaments_status_check check (status in ('active', 'finished'));
alter table public.tournaments drop column if exists cancel_reason;
alter table public.tournaments drop column if exists cancelled_at;
create or replace function public.event_set_status(t uuid, s text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if s not in ('active', 'finished') then raise exception 'invalid status'; end if;
  update tournaments set status = s where id = t;
  if not found then raise exception 'event not found'; end if;
end $$;
drop function if exists public.event_list();
create function public.event_list()
returns table (id uuid, team text, kind text, name text, starts_on date, players int, games int, status text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform event_assert_staff();
  return query
    select t.id, t.team, t.kind, t.name, t.starts_on,
           (select count(*)::int from tournament_fees f where f.tournament_id = t.id),
           (select count(*)::int from matches m where m.tournament_id = t.id),
           t.status
      from tournaments t
     order by t.starts_on desc nulls last, t.name;
end $$;
revoke execute on function public.event_list() from public, anon;
grant execute on function public.event_list() to authenticated;
drop function if exists public.my_tournaments();
create function public.my_tournaments()
 returns table(id uuid, team text, kind text, name text, starts_on date, games integer)
 language sql stable security definer set search_path to 'public'
as $function$
  select t.id, t.team, t.kind, t.name, t.starts_on,
    (select count(*)::int from matches m where m.tournament_id = t.id)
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
