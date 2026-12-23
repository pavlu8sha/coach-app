-- 0393 (#911): «Моя история» тренера: свои проведенные занятия и сыгранные матчи за месяц. Только чтение.
-- Условия: docs/acceptance/coach-history-911.md. Откат: db/ops/rollback-0393-coach-history.sql.
-- Нужны 0202 (club_event_current_club), 0295 (trainers), 0386 (log_name, trainer_name_norm).
begin;

do $$ begin
  if to_regprocedure('public.trainer_name_norm(text)') is null or to_regprocedure('public.club_event_current_club()') is null then
    raise exception '0393 requires 0202 and 0386' using errcode = '55000';
  end if;
end $$;

-- Автора определяет сессия: параметр только месяц. Права на журнал, матчи и группы не меняются.
create function public.coach_history(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  club uuid := public.club_event_current_club();
  d date := (now() at time zone 'Asia/Tbilisi')::date;
  m date := date_trunc('month', coalesce(p_month, d))::date;
  own text; linked boolean; res jsonb;
begin
  if club is null or not exists (select 1 from public.users where id = me and chosen_role is distinct from 'child')
     or exists (select 1 from public.child_links where user_id = me)
     or not exists (select 1 from public.coach_groups cg join public.groups g on g.id = cg.group_id where cg.user_id = me and g.club_id = club) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m > d then raise exception 'bad period' using errcode = '22023'; end if;

  select true, lower(t.log_name) into linked, own from public.trainers t where t.club_id = club and t.user_id = me and t.status = 'active';
  if own is null then
    return jsonb_build_object('day', d, 'month', m, 'state', case when linked then 'unnamed' else 'unlinked' end);
  end if;

  with t as (
    -- один факт на дату, группу и время: старый дубль строки журнала не удваивает счет
    select distinct on (l.held_on, l.group_label, l.starts_at) l.held_on, l.group_label, l.starts_at, l.kind, l.location
    from public.training_log l
    where l.club_id = club and l.held and l.held_on <= d and lower(public.trainer_name_norm(l.coach)) = own
    order by l.held_on, l.group_label, l.starts_at, l.id
  ), g as (
    select x.id, x.played_on, x.team, x.opponent, x.goals_for, x.goals_against,
      jsonb_agg(distinct s.role) as roles
    from public.match_staff s join public.matches x on x.id = s.match_id
    where x.club_id = club and x.played_on <= d and x.goals_for is not null and x.cancelled_at is null
      and x.lifecycle_status not in ('draft', 'cancelled') and lower(public.trainer_name_norm(s.coach)) = own
    group by x.id
  )
  select jsonb_build_object('day', d, 'month', m, 'state', 'ready',
    'first', least((select min(held_on) from t), (select min(played_on) from g)),
    'trainings', coalesce((select jsonb_agg(jsonb_build_object('day', held_on, 'time', to_char(starts_at, 'HH24:MI'), 'group', group_label,
        'kind', kind, 'location', location) order by held_on desc, starts_at desc nulls last, group_label)
      from t where held_on >= m and held_on < m + interval '1 month'), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('day', played_on, 'team', team, 'opponent', opponent,
        'ours', goals_for, 'theirs', goals_against,
        'roles', (select jsonb_agg(r order by array_position(array['Тренер', 'Тренер на стажировке', 'Оператор'], r)) from jsonb_array_elements_text(g.roles) r))
        order by played_on desc, id)
      from g where played_on >= m and played_on < m + interval '1 month'), '[]'::jsonb))
  into res;
  return res;
end $$;
revoke all on function public.coach_history(date) from public, anon, authenticated, service_role;
grant execute on function public.coach_history(date) to authenticated;
commit;
