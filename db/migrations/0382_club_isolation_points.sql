-- 0382 #1236 этап 3к: дата начала и правила баллов по клубам (docs/CLUB_ISOLATION_POINTS_ACCEPTANCE.md, Б1–Б6).
-- Тела функций взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0381), правки помечены «0382».
-- Откат: db/ops/rollback-0382-club-isolation-points.sql. Требует 0363 (my_club).
set check_function_bodies = off;

-- Б1. Дата начала баллов клуба c (настройка points_start этого клуба). Только для функций базы.
create or replace function public.points_start_of(c uuid)
returns date language sql stable security definer set search_path = ''
as $$
  select case when s.value ~ '^\d{4}-\d{2}-\d{2}$' then s.value::date end
    from public.club_settings s where s.club_id = c and s.key = 'points_start' and s.scope = '' limit 1
$$;
revoke all on function public.points_start_of(uuid) from public, anon, authenticated;
grant execute on function public.points_start_of(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.points_start()
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- 0382: дата клуба пользователя; без пользователя (ежедневные задачи) — единственного клуба базы, как раньше
  select public.points_start_of(coalesce(public.my_club(), (select c.id from public.clubs c where (select count(*) from public.clubs) = 1)))
$function$;

CREATE OR REPLACE FUNCTION public.points_rules_for(c uuid, d date)
 RETURNS points_rule_versions
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select * from points_rule_versions
   where club_id = c and effective_from <= d and (points_start_of(c) is null or d >= points_start_of(c))  -- 0382: дата клуба c
   order by effective_from desc limit 1
$function$;

CREATE OR REPLACE FUNCTION public.points_series_scan(p uuid)
 RETURNS TABLE(session_id uuid, group_id uuid, day date, status text, streak integer, run_start uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare club uuid; first_eff date; r record; cur int := 0; start_id uuid; prev_group uuid; have_prev boolean := false;
begin
  select pl.club_id into club from players pl where pl.id = p;
  if club is null then return; end if;
  select min(v.effective_from) into first_eff from points_rule_versions v where v.club_id = club;
  if first_eff is null then return; end if;
  first_eff := greatest(first_eff, coalesce(points_start_of(club), first_eff));  -- 0382: дата клуба игрока
  for r in
    select a.session_id as sid, s.group_id as gid, tbilisi_day(s.starts_at) as d, a.status as st
      from attendance a join sessions s on s.id = a.session_id
     where a.player_id = p and s.class = 'regular' and s.kind = 'training' and tbilisi_day(s.starts_at) >= first_eff
     order by s.starts_at, s.id
  loop
    if have_prev and r.gid is distinct from prev_group then cur := 0; start_id := null; end if;
    prev_group := r.gid;
    have_prev := true;
    if r.st = 'present' then
      cur := cur + 1;
      if cur = 1 then start_id := r.sid; end if;
    else
      cur := 0;
      start_id := null;
    end if;
    session_id := r.sid; group_id := r.gid; day := r.d; status := r.st; streak := cur; run_start := start_id;
    return next;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.group_rating(p_group uuid, p_season uuid DEFAULT NULL::uuid)
 RETURNS TABLE(group_id uuid, total_points bigint, players_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select g.id,
         coalesce(sum(e.points), 0)::bigint,
         count(distinct pl.id)::bigint
  from public.groups g
  join public.players pl on pl.group_id = g.id and pl.status = 'active'
  left join public.point_events e on e.player_id = pl.id and e.occurred_on >= coalesce(public.points_start_of(g.club_id), '-infinity'::date)  /* 0382: дата клуба группы */
  where g.id = p_group
    and (auth.uid() is not null)
  group by g.id
$function$;

CREATE OR REPLACE FUNCTION public.notify_bonus()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare child text;
begin
  if new.source_type = 'coach' and new.points > 0 and new.occurred_on >= coalesce(points_start_of(club_of_player(new.player_id)), '-infinity'::date)  /* 0382: дата клуба игрока */ then
    select full_name into child from players where id = new.player_id;
    perform enqueue_to_guardians(new.player_id, 'bonus', coalesce(child, 'Ребёнок') || ': +' || new.points || ' — ' || coalesce(new.explanation, 'баллы от тренера'));
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.points_consistency_run(fix boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare floor_day date; r record; before_id bigint; n int; drift jsonb := '[]'::jsonb; total int := 0; checked int := 0; exc jsonb := '[]'::jsonb;
        club uuid;
begin
  for r in
    select 'group_session' as st, id from sessions where kind = 'training'
    union select 'group_session', source_id from points_ledger where source_type = 'group_session'
    union select 'individual', id from individual_sessions
    union select 'individual', source_id from points_ledger where source_type in ('individual', 'goalkeeper')
    union select 'extra', id from extra_sessions
    union select 'extra', source_id from points_ledger where source_type = 'extra'
    union select 'match', id from matches
    union select 'match', source_id from points_ledger where source_type = 'match'
    union select 'series', id from players
    union select 'series', source_id from points_ledger where source_type = 'series_bonus'
    -- 0186: ручные баллы раньше даты старта (тестовый период) закрываются
    union select 'manual', source_id from points_ledger where source_type = 'manual' and status = 'active' and event_date < points_start_of(club_id)  -- 0382: дата клуба начисления
  loop
    checked := checked + 1;
    select coalesce(max(id), 0) into before_id from points_ledger_audit;
    begin
      case r.st
        when 'group_session' then perform points_reconcile_group_session(r.id);
        when 'individual' then perform points_reconcile_individual(r.id);
        when 'extra' then perform points_reconcile_extra(r.id);
        when 'match' then perform points_reconcile_match(r.id);
        when 'manual' then
          select l.club_id into club from points_ledger l where l.source_type = 'manual' and l.source_id = r.id limit 1;
          perform points_ledger_apply(club, 'manual', r.id, '[]'::jsonb, 'points_start');
        else perform points_reconcile_series(r.id);
      end case;
      select count(*) into n from points_ledger_audit where id > before_id;
      if not fix then raise exception 'points_consistency_dry_run' using errcode = 'P0001'; end if;
    exception when others then
      if sqlerrm <> 'points_consistency_dry_run' then raise; end if;
    end;
    if n > 0 then
      total := total + n;
      if jsonb_array_length(drift) < 100 then
        drift := drift || jsonb_build_array(jsonb_build_object('source_type', r.st, 'source_id', r.id, 'changes', n));
      end if;
    end if;
  end loop;

  -- Исключения: начисление не создано или неполное; события раньше начала подсчёта не показываем
  select greatest(coalesce(points_start(), date '-infinity'), coalesce(min(v.effective_from), date 'infinity')) into floor_day from points_rule_versions v;
  select coalesce(jsonb_agg(jsonb_build_object('kind', 'match_without_score', 'source_id', m.id, 'event_date', m.played_on)), '[]'::jsonb) into exc
    from matches m
   where m.played_on >= floor_day and (m.goals_for is null or m.goals_against is null) and exists (select 1 from match_players mp where mp.match_id = m.id and mp.played);
  -- 0223: модель оценки: сыгравшие без оценки и матч без лучшего игрока (старые записи и прямые правки в базе)
  exc := exc || coalesce((select jsonb_agg(jsonb_build_object('kind', 'match_without_ratings', 'source_id', m.id, 'event_date', m.played_on))
                            from matches m
                           where m.played_on >= floor_day and m.goals_for is not null and m.goals_against is not null and not m.technical
                             and coalesce((select v.params #>> '{match,model}' from points_rules_for(m.club_id, m.played_on) v), '') = 'rating'
                             and exists (select 1 from match_players mp where mp.match_id = m.id and mp.played and mp.performance_rating is null)), '[]'::jsonb);
  exc := exc || coalesce((select jsonb_agg(jsonb_build_object('kind', 'match_without_best', 'source_id', m.id, 'event_date', m.played_on))
                            from matches m
                           where m.played_on >= floor_day and m.goals_for is not null and m.goals_against is not null and not m.technical
                             and coalesce((select v.params #>> '{match,model}' from points_rules_for(m.club_id, m.played_on) v), '') = 'rating'
                             and exists (select 1 from match_players mp where mp.match_id = m.id and mp.played)
                             and not exists (select 1 from match_players mp where mp.match_id = m.id and mp.played and mp.best)), '[]'::jsonb);
  exc := exc || coalesce((select jsonb_agg(jsonb_build_object('kind', 'ledger_without_group', 'source_id', l.id, 'event_date', l.event_date, 'player_id', l.player_id))
                            from points_ledger l where l.status = 'active' and l.group_id is null and l.source_type <> 'series_bonus' and l.event_date >= floor_day), '[]'::jsonb);

  if fix and total > 0 then
    insert into audit_log (actor_id, action, entity, entity_id, before, after)
      values (current_user_id(), 'points_consistency_fix', 'points_ledger', null, null, jsonb_build_object('changes', total, 'checked', checked));
  end if;
  return jsonb_build_object('fix', fix, 'checked', checked, 'changes', total, 'drift', drift, 'exceptions', exc);
end $function$;

CREATE OR REPLACE FUNCTION public.set_points_start(d date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.my_club();  -- 0382: клуб администратора, не первый клуб базы
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if d is null then
    delete from club_settings where club_id = c and key = 'points_start' and scope = '';
  else
    insert into club_settings (club_id, key, value, scope, updated_at) values (c, 'points_start', to_char(d, 'YYYY-MM-DD'), '', current_date)
    on conflict (club_id, key, scope) do update set value = excluded.value, updated_at = excluded.updated_at;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.points_rules_save(eff date, p jsonb, note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid; ex points_rule_versions; vid uuid; prev points_rule_versions;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if eff is null then raise exception 'effective date required' using errcode = '22023'; end if;
  if eff < tbilisi_day(now()) then raise exception 'effective date in the past' using errcode = '22023'; end if;
  perform points_rules_validate(p);
  c := public.my_club();  -- 0382: клуб администратора, не первый клуб базы
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('points_rules:' || c::text));
  select * into ex from points_rule_versions where club_id = c and effective_from = eff;
  if ex.id is not null then
    if ex.params = p then return ex.id; end if;
    raise exception 'version for this date already exists' using errcode = '23505';
  end if;
  select * into prev from points_rules_for(c, eff);
  insert into points_rule_versions (club_id, effective_from, params, comment, created_by)
    values (c, eff, p, nullif(trim(note), ''), current_user_id()) returning id into vid;
  insert into audit_log (actor_id, action, entity, entity_id, before, after)
    values (current_user_id(), 'points_rules_save', 'points_rule_versions', vid,
            case when prev.id is null then null else jsonb_build_object('effective_from', prev.effective_from, 'params', prev.params) end,
            jsonb_build_object('effective_from', eff, 'params', p, 'comment', nullif(trim(note), '')));
  return vid;
end $function$;

CREATE OR REPLACE FUNCTION public.points_rules_list()
 RETURNS SETOF points_rule_versions
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select v.* from points_rule_versions v where v.club_id = public.my_club()  -- 0382: только свой клуб
    order by v.effective_from desc;
end $function$;

reset check_function_bodies;
