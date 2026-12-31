-- 0436 (#1444): удаление и перепривязка перенесенного занятия из устаревшего окна отклоняются, а не применяются к новой версии.
-- Условия: docs/acceptance/session-moved-unscheduled-1020.md, П35-П38. Тесты: db/tests/rls_session_move_expected_test.sql,
-- db/tests/concurrency_session_move_expected.sh. Откат: db/ops/rollback-0436-session-move-expected.sql. Требует 0422.
--  * Новые варианты session_special_delete и session_move_relink принимают группу и ключ занятия (sessions.source_key: день, время,
--    исходный день), которые видел человек. Ключ сверяется под блокировкой дней и строки, до изменения и сообщения родителям.
--  * Прежние варианты 0422 не меняются: уже открытое старое приложение работает как раньше. Новые вызывают их после сверки,
--    поэтому правила отметок, журнал, рассылка и часовой пояс (0424) остаются в одном месте.
-- Данные не меняются. Порядок: сначала миграция, затем приложение. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

do $m$
begin
  if to_regprocedure('public.session_special_delete(uuid,boolean)') is null or to_regprocedure('public.session_move_relink(uuid,date,boolean)') is null then
    raise exception '0436: сначала примените 0422';
  end if;
end $m$;

-- Сверка версии занятия. Блокировки в том же порядке, что в 0422: дни по возрастанию, затем строка занятия.
create or replace function public.smv_expect(s uuid, g uuid, expected_key text, from_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare ses public.sessions; d date; sl public.weekly_schedule;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if g is null or expected_key is null then raise exception 'expected session required' using errcode = '22023'; end if;
  -- права по группе, которую назвал вызывающий: ответ о занятии чужой группы ничего не раскрывает
  perform public.assert_my_club(public.club_of_group(g));
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from public.sessions x where x.id = s and x.group_id = g;
  if ses.id is null then raise exception 'session changed' using errcode = '22023'; end if;
  for d in select distinct v.day from (values (ses.moved_from), (from_day)) v(day) where v.day is not null order by v.day loop
    sl := public.smv_slot(g, d);
    if sl.id is not null then perform pg_advisory_xact_lock(hashtextextended('sdc|' || g || '|' || d || '|' || sl.id, 0)); end if;
  end loop;
  perform 1 from public.sessions x where x.id = s and x.group_id = g and x.source_key = expected_key for update;
  if not found then raise exception 'session changed' using errcode = '22023'; end if;
end $$;
revoke execute on function public.smv_expect(uuid, uuid, text, date) from public, anon, authenticated, service_role;

create or replace function public.session_special_delete(s uuid, notify boolean, g uuid, expected_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.smv_expect(s, g, expected_key, null);
  return public.session_special_delete(s, notify);
end $$;
revoke execute on function public.session_special_delete(uuid, boolean, uuid, text) from public, anon, service_role;
grant execute on function public.session_special_delete(uuid, boolean, uuid, text) to authenticated;

create or replace function public.session_move_relink(s uuid, from_day date, notify boolean, g uuid, expected_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.smv_expect(s, g, expected_key, from_day);
  return public.session_move_relink(s, from_day, notify);
end $$;
revoke execute on function public.session_move_relink(uuid, date, boolean, uuid, text) from public, anon, service_role;
grant execute on function public.session_move_relink(uuid, date, boolean, uuid, text) to authenticated;

commit;
