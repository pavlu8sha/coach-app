-- «Требует внимания» (#1004): сколько уведомлений не дошло за последние 7 дней. Только чтение: таблица notifications
-- остается закрытой для клиента (0026), функция отдает администратору одно число по получателям его клуба.
-- Клуб получателя: users.club_id, родитель — через детей (player_guardians → players.club_id); при единственном клубе
-- в базе в счет идут и получатели без клуба (как club_event_current_club, 0202). Клуб администратора не определен — отказ.
-- Откат: db/ops/rollback-0336-attention-notify-failed.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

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

commit;
