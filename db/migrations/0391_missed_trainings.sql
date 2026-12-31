-- 0391: «Давно не были», игроки с тремя и более пропусками групповых тренировок подряд. Условия: docs/MISSED_TRAININGS_ACCEPTANCE.md.
-- Только чтение: attendance, sessions, training_absences (0390). Таблиц и записи данных нет, существующие функции не пересоздаются.
-- Нужна 0390. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0391-missed-trainings.sql.
begin;

create or replace function public.missed_trainings_list()
returns table (player_id uuid, full_name text, group_name text, missed int, last_present date, away_until date, parents jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; today date := public.tbilisi_day(now());
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  club := public.club_event_current_club();
  if not public.is_admin() or club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with held as ( -- занятия, где был хотя бы один игрок
    select s.id, s.starts_at from public.sessions s
    where s.kind = 'training' and s.starts_at <= now()
      and exists (select 1 from public.attendance h where h.session_id = s.id and h.status = 'present')
  ), marks as (
    select a.player_id as pid, held.starts_at as at, a.status = 'present' as was
    from public.attendance a join held on held.id = a.session_id
    join public.players p on p.id = a.player_id and p.status = 'active' and p.club_id = club
  ), last_was as (
    select m.pid, max(m.at) filter (where m.was) as at from marks m group by m.pid
  ), streak as (
    select l.pid, l.at, count(*)::int as n
    from last_was l join marks m on m.pid = l.pid and not m.was and (l.at is null or m.at > l.at)
    group by l.pid, l.at having count(*) >= 3
  )
  select p.id, p.full_name, g.name, k.n, public.tbilisi_day(k.at), public.training_absence_until(p.id, w.day),
    coalesce((select jsonb_agg(jsonb_build_object('name', u.display_name, 'username', u.telegram_username) order by u.telegram_username is null, u.display_name, u.id)
              from public.player_guardians pg join public.users u on u.id = pg.user_id
              where pg.player_id = p.id and public.parent_access_ok(pg.user_id, pg.player_id)), '[]'::jsonb)
  from streak k
  join public.players p on p.id = k.pid
  left join public.groups g on g.id = p.group_id
  left join lateral ( -- первый день предупреждения не позже ближайшей тренировки
    select min(a.day) as day from public.training_absences a
    where a.player_id = p.id and a.day >= today
      and a.day <= coalesce((select min(today + i) from generate_series(0, 7) i where public.training_day_start(p.group_id, today + i) is not null
                               and (i > 0 or public.training_day_start(p.group_id, today) > (now() at time zone 'Asia/Tbilisi')::time)), today + 7)
  ) w on true
  order by k.n desc, p.full_name, p.id;
end $$;

revoke execute on function public.missed_trainings_list() from public, anon, service_role;
grant execute on function public.missed_trainings_list() to authenticated;

commit;
