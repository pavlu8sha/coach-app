-- 0383 #1236 этап 3л: «Проверка баллов» и оплата доп. тренировки только своего клуба
-- (docs/CLUB_ISOLATION_POINTS_CHECK_ACCEPTANCE.md, Л1–Л3).
-- Тела функций взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0382), правки помечены «0383».
-- Откат: db/ops/rollback-0383-club-isolation-points-check.sql. Требует 0363 (my_club) и 0376 (assert_my_club).
set check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.points_consistency_run(fix boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare floor_day date; r record; before_id bigint; n int; drift jsonb := '[]'::jsonb; total int := 0; checked int := 0; exc jsonb := '[]'::jsonb;
        club uuid; c uuid := public.my_club();  -- 0383: с пользователем только его клуб, без пользователя (служба) все клубы
begin
  for r in
    select 'group_session' as st, s.id from sessions s join groups g on g.id = s.group_id where s.kind = 'training' and (c is null or g.club_id = c)
    union select 'group_session', source_id from points_ledger where source_type = 'group_session' and (c is null or club_id = c)
    union select 'individual', id from individual_sessions where (c is null or club_id = c)
    union select 'individual', source_id from points_ledger where source_type in ('individual', 'goalkeeper') and (c is null or club_id = c)
    union select 'extra', id from extra_sessions where (c is null or club_id = c)
    union select 'extra', source_id from points_ledger where source_type = 'extra' and (c is null or club_id = c)
    union select 'match', id from matches where (c is null or club_id = c)
    union select 'match', source_id from points_ledger where source_type = 'match' and (c is null or club_id = c)
    union select 'series', id from players where (c is null or club_id = c)
    union select 'series', source_id from points_ledger where source_type = 'series_bonus' and (c is null or club_id = c)
    -- 0186: ручные баллы раньше даты старта (тестовый период) закрываются
    union select 'manual', source_id from points_ledger where source_type = 'manual' and status = 'active' and (c is null or club_id = c) and event_date < points_start_of(club_id)  -- 0375: дата клуба начисления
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
   where m.played_on >= floor_day and (c is null or m.club_id = c) and (m.goals_for is null or m.goals_against is null) and exists (select 1 from match_players mp where mp.match_id = m.id and mp.played);
  -- 0223: модель оценки: сыгравшие без оценки и матч без лучшего игрока (старые записи и прямые правки в базе)
  exc := exc || coalesce((select jsonb_agg(jsonb_build_object('kind', 'match_without_ratings', 'source_id', m.id, 'event_date', m.played_on))
                            from matches m
                           where m.played_on >= floor_day and (c is null or m.club_id = c) and m.goals_for is not null and m.goals_against is not null and not m.technical
                             and coalesce((select v.params #>> '{match,model}' from points_rules_for(m.club_id, m.played_on) v), '') = 'rating'
                             and exists (select 1 from match_players mp where mp.match_id = m.id and mp.played and mp.performance_rating is null)), '[]'::jsonb);
  exc := exc || coalesce((select jsonb_agg(jsonb_build_object('kind', 'match_without_best', 'source_id', m.id, 'event_date', m.played_on))
                            from matches m
                           where m.played_on >= floor_day and (c is null or m.club_id = c) and m.goals_for is not null and m.goals_against is not null and not m.technical
                             and coalesce((select v.params #>> '{match,model}' from points_rules_for(m.club_id, m.played_on) v), '') = 'rating'
                             and exists (select 1 from match_players mp where mp.match_id = m.id and mp.played)
                             and not exists (select 1 from match_players mp where mp.match_id = m.id and mp.played and mp.best)), '[]'::jsonb);
  exc := exc || coalesce((select jsonb_agg(jsonb_build_object('kind', 'ledger_without_group', 'source_id', l.id, 'event_date', l.event_date, 'player_id', l.player_id))
                            from points_ledger l where l.status = 'active' and l.group_id is null and (c is null or l.club_id = c) and l.source_type <> 'series_bonus' and l.event_date >= floor_day), '[]'::jsonb);

  if fix and total > 0 then
    insert into audit_log (actor_id, action, entity, entity_id, before, after)
      values (current_user_id(), 'points_consistency_fix', 'points_ledger', null, null, jsonb_build_object('changes', total, 'checked', checked));
  end if;
  return jsonb_build_object('fix', fix, 'checked', checked, 'changes', total, 'drift', drift, 'exceptions', exc);
end $function$;

CREATE OR REPLACE FUNCTION public.points_consistency(fix boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.my_club() is null then raise exception 'forbidden' using errcode = '42501'; end if;  -- 0383: проверка только своего клуба
  return points_consistency_run(fix);
end $function$;

CREATE OR REPLACE FUNCTION public.extra_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, amt numeric DEFAULT NULL::numeric, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ses extra_sessions; b extra_bookings; orig service_payments; got numeric; w owner_private.extra_waivers;
begin
  if not (is_admin() or has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s;
  perform public.assert_my_club(ses.club_id);  -- 0383: доп. тренировка своего клуба
  select * into b from extra_bookings where session_id = s and player_id = p for update;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if not is_admin() and not is_location_admin(ses.place) then raise exception 'forbidden' using errcode = '42501'; end if;
  if is_paid then
    if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    if b.paid then return; end if;
    perform service_method_ok(mth);
    got := coalesce(amt, ses.amount);
    -- 0351 (#723): ноль при ненулевой цене не оплата; закрыть без денег можно только extra_waive с основанием
    if got = 0 and ses.amount > 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    update extra_bookings set paid = true, paid_amount = got, method = trim(mth) where session_id = s and player_id = p;
    if got <> 0 then perform service_payment_add('extra', s, p, got, d, mth); end if;
  else
    if not b.paid then return; end if;
    -- 0351 (#723): снятие закрытия без оплаты: денег не было, сторно в журнал не пишется
    -- service_waive_undo: preserve the prior payment contract for non-waived records.
    select * into w from owner_private.extra_waivers v where v.session_id = s and v.player_id = p;
    if found then
    if ses.club_id is null or ses.club_id is distinct from public.club_event_current_club()
       or not exists (select from public.players pl where pl.id = p and pl.club_id = ses.club_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
      delete from owner_private.extra_waivers v where v.session_id = s and v.player_id = p;
      update extra_bookings set paid = false, paid_amount = null, method = null
       where session_id = s and player_id = p;
      perform owner_private.log_service_waiver(ses.club_id, 'extra_bookings', s, p, false, ses.amount,
                                               w.reason, w.note, w.actor_id, w.waived_at);
      return;
    end if;
    orig := service_payment_original('extra', s, p);
    update extra_bookings set paid = false, paid_amount = null, method = null where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('extra', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

reset check_function_bodies;
