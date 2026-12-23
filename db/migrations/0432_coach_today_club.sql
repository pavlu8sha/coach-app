-- 0432 (#1445, #1365): блоки «Сегодня» с подтверждением клуба экрана и матчи до конца недели.
-- Условия: docs/acceptance/coach-cabinet-finish-911.md, К5–К14. Требует 0318 и 0422; их тела не меняются.
-- Только чтение. Откат: db/ops/rollback-0432-coach-today-club.sql.
begin;
create or replace function public.coach_today_club(p_club uuid, p_block text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  club uuid := public.club_event_current_club();
  base jsonb;
  d date;
  week_end date;
  items jsonb;
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_club is null then raise exception 'club required' using errcode = '22023'; end if;
  -- К5: сверка раньше прав тренера: в новом клубе человек может не быть тренером, экран все равно надо сбросить
  if club is distinct from p_club then raise exception 'club changed' using errcode = 'KS432'; end if;
  if p_block in ('day', 'pending') then return public.coach_today_schedule(p_block); end if;
  if p_block is null or p_block not in ('context', 'matches', 'club-matches') then
    raise exception 'invalid block' using errcode = '22023';
  end if;

  base := public.coach_today('match');  -- те же права тренера, день и признак назначений, что у остальных блоков
  if p_block = 'context' then return jsonb_build_object('day', base -> 'day', 'assigned', base -> 'assigned', 'items', '[]'::jsonb); end if;
  d := (now() at time zone 'Asia/Tbilisi')::date;
  week_end := d + 8 - extract(isodow from d)::int;  -- понедельник следующей недели, не включается

  select jsonb_agg(jsonb_build_object('team', m.team, 'opponent', m.opponent, 'venue', m.venue,
           'day', to_char(m.local_start, 'YYYY-MM-DD'), 'time', to_char(m.local_start, 'HH24:MI'))
           || case when m.own then jsonb_build_object('id', m.id) else '{}'::jsonb end
           order by m.starts_at, m.id)
    into items
  from (
    select x.id, x.team, x.opponent, x.venue, x.starts_at, x.starts_at at time zone 'Asia/Tbilisi' as local_start,
      exists (
        select from public.trainers t
        join public.trainer_groups a on a.trainer_id = t.id and a.club_id = t.club_id
        join public.coach_groups cg on cg.user_id = t.user_id and cg.group_id = a.group_id
        join public.groups g on g.id = a.group_id and g.club_id = club
        where t.club_id = club and t.user_id = me and t.status = 'active'
          and x.team in (g.name, regexp_replace(g.name, '-[A-Z]$', ''))
          and exists (select from public.trainer_groups n where n.trainer_id = t.id and n.club_id = club and n.group_id = a.group_id
                        and n.valid_from <= d and (n.valid_to is null or n.valid_to >= d))
          and (x.starts_at at time zone 'Asia/Tbilisi')::date between a.valid_from and coalesce(a.valid_to, 'infinity'::date)
      ) as own
    from public.matches x
    where x.club_id = club and x.lifecycle_status = 'published' and x.cancelled_at is null
      and not x.technical and x.goals_for is null and x.goals_against is null
      and x.starts_at >= now() and x.starts_at < (week_end::timestamp at time zone 'Asia/Tbilisi')
  ) m
  where m.own or p_block = 'club-matches';
  return jsonb_build_object('day', base -> 'day', 'assigned', base -> 'assigned', 'items', coalesce(items, '[]'::jsonb));
end $$;
revoke all on function public.coach_today_club(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.coach_today_club(uuid, text) to authenticated;
commit;
