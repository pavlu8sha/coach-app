-- Откат 0461 (журнал уведомлений). Сначала вернуть веб без журнала. Очередь не меняется, счетчик 0336 возвращается к прежнему телу.
-- Колонка notifications.club_id остается: после переходов людей между клубами ее не восстановить.
drop function if exists public.notification_journal_detail(uuid), public.notification_journal_page(date, date, text, text, uuid, boolean, text, jsonb, integer);
create or replace function public.notifications_failed_recent()
returns integer
language plpgsql stable security definer set search_path = '' as $$
declare c uuid; single boolean;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  single := (select count(*) from public.clubs) = 1;
  return (
    select count(*)::int
      from public.notifications n
      join public.users u on u.id = n.user_id
     where n.state = 'failed'
       and n.created_at >= now() - interval '7 days'
       and (u.club_id = c
            or exists (select 1 from public.player_guardians pg join public.players p on p.id = pg.player_id
                        where pg.user_id = u.id and p.club_id = c)
            or (single and u.club_id is null))
  );
end $$;
revoke execute on function public.notifications_failed_recent() from public, anon;
grant execute on function public.notifications_failed_recent() to authenticated;
drop trigger if exists notifications_set_club on public.notifications;
drop function if exists public.notifications_set_club(), public.notification_club_rows(uuid, timestamptz, timestamptz), public.notification_club_of(uuid, uuid[]),
  public.notification_journal_clean(text), public.notification_journal_reason(text);
