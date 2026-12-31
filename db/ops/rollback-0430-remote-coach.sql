-- Откат 0430 (дистанционный тренер). Отказывает, если была хотя бы одна оплата: историю платежей не удаляем,
-- в этом случае достаточно выключить продажу («Домашние задания» → «Подписка»). Неоплаченные заявки удаляются вместе с данными детей.
-- Выполнять до отката 0398. Расписание напоминаний снять отдельно: select cron.unschedule('remote-remind');
begin;
do $$
begin
  if exists (select 1 from public.service_payments where kind = 'remote') then
    raise exception 'есть оплаты дистанционной подписки: откат отменён, выключите продажу в приложении' using errcode = '55000';
  end if;
end $$;

create or replace function pg_temp.swap_text(f regprocedure, a text, b text) returns void language plpgsql as $h$
declare d text := pg_get_functiondef(f);
begin
  if position(a in d) = 0 then return; end if; -- уже возвращено
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then
    raise exception '0430: в % не найдено ровно одно место для правки: %', f, a using errcode = '55000';
  end if;
  execute replace(d, a, b);
end $h$;

select pg_temp.swap_text('public.erase_parent(uuid)', $a$  perform public.remote_erase_parent(req.user_id);
  update users set display_name = null where id = req.user_id;$a$, $b$  update users set display_name = null where id = req.user_id;$b$);
select pg_temp.swap_text('public.erase_parent(uuid)', $a$from data_requests where id = r and status = 'open' for update;$a$, $b$from data_requests where id = r and status = 'open';$b$);
select pg_temp.swap_text('public.cash_day_service(date)', $a$when 'event' then 'Мероприятие' when 'remote' then 'Дистанционный тренер' else$a$, $b$when 'event' then 'Мероприятие' else$b$);
select pg_temp.swap_text('public.cash_report(date,date,text,uuid,text)', $a$when 'event' then 'Мероприятие' when 'remote' then 'Дистанционный тренер' else$a$, $b$when 'event' then 'Мероприятие' else$b$);
select pg_temp.swap_text('public.cash_find_players(text)', $a$p.status <> 'remote' and position(needle in lower(p.full_name)) > 0$a$, $b$position(needle in lower(p.full_name)) > 0$b$);
select pg_temp.swap_text('public.homework_unassign(uuid)', $a$or public.homework_can_review(a.player_id))$a$, $b$or public.is_coach_of_player(a.player_id))$b$);
select pg_temp.swap_text('public.homework_library()', $a$or public.homework_can_review(a.player_id))$a$, $b$or public.is_coach_of_player(a.player_id))$b$);
select pg_temp.swap_text('public.homework_assign(uuid,uuid[],uuid,date)', $a$  if public.remote_parent_of(fresh_player) is not null then
    perform public.remote_enqueue_family(fresh_player, 'homework_assigned', '📹 Домашнее задание: «' || k.title || '»' || coalesce(E'\nСрок: ' || to_char(p_due, 'DD.MM'), ''));
  end if;
  return n;
end$a$, $b$  return n;
end$b$);
select pg_temp.swap_text('public.homework_review(uuid,boolean,integer,text)', $a$perform public.remote_enqueue_family(s.player_id,$a$, $b$perform public.enqueue_to_guardians(s.player_id,$b$);
select pg_temp.swap_text('public.homework_review(uuid,boolean,integer,text)', $a$if public.homework_on_for(s.player_id) or public.remote_parent_of(s.player_id) is not null then$a$, $b$if public.homework_on_for(s.player_id) then$b$);
select pg_temp.swap_text('public.homework_review(uuid,boolean,integer,text)', $a$if p_accept and k.points > 0 and public.remote_parent_of(s.player_id) is null then$a$, $b$if p_accept and k.points > 0 then$b$);
select pg_temp.swap_text('public.homework_queue(integer)', $a$k.criteria, case when pl.status = 'remote' then 0 else k.points end as points, pl.status = 'remote' as remote, public.remote_due_at(s.player_id, s.created_at, s.submitted_at) as due_at, s.submitted_at,$a$, $b$k.criteria, k.points, s.submitted_at,$b$);
select pg_temp.swap_text('public.homework_submit_finish(uuid,boolean,bigint)', $a$  perform public.remote_notify_video(s.player_id, child, k.title);
  for coach in select cg.user_id from public.coach_groups$a$, $b$  for coach in select cg.user_id from public.coach_groups$b$);
select pg_temp.swap_text('public.homework_submit_finish(uuid,boolean,bigint)', $a$or (public.remote_parent_of(pid) is null and (not public.homework_on_for(pid)
     or not exists (select 1 from public.players pl where pl.id = pid and pl.status = 'active')))
     or not (coalesce(public.remote_parent_of(pid) = s.submitted_by, false) or exists ($a$, $b$or not public.homework_on_for(pid)
     or not exists (select 1 from public.players pl where pl.id = pid and pl.status = 'active')
     or not (exists ($b$);
select pg_temp.swap_text('public.homework_submit_begin(uuid,uuid,bigint,text)', $a$  if pl.status = 'remote' then perform public.remote_assert_can_send(p_player, p_task);
  elsif not public.homework_on_for(p_player) or pl.status <> 'active' then$a$, $b$  if not public.homework_on_for(p_player) or pl.status <> 'active' then$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$(select h.sent or (public.homework_is_open(k.id, p) and (pl.status <> 'remote' or (public.remote_period_at(p, now())).id is not null)) as visible)$a$, $b$(select h.sent or public.homework_is_open(k.id, p) as visible)$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$'difficulty', k.difficulty, 'points', case when pl.status = 'remote' then 0 else k.points end,$a$, $b$'difficulty', k.difficulty, 'points', k.points,$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$if fam and not public.homework_can_review(p) and not (case when pl.status = 'remote' then public.remote_was_paid(p) else public.homework_on_for(p) end) then$a$, $b$if fam and not public.homework_can_review(p) and not public.homework_on_for(p) then$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$jsonb_build_object('enabled', pl.status = 'remote' or public.homework_on_for(p), 'name', pl.full_name, 'active', pl.status in ('active', 'remote'), 'remote', public.remote_view(p),$a$, $b$jsonb_build_object('enabled', public.homework_on_for(p), 'name', pl.full_name, 'active', pl.status = 'active',$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$parent boolean := public.is_guardian_of(p) or public.remote_is_parent(p);$a$, $b$parent boolean := public.is_guardian_of(p);$b$);
select pg_temp.swap_text('public.homework_drop_lost_consents(uuid)', $a$and public.homework_access_withdrawn(c.parent_id, c.player_id) and public.remote_parent_of(c.player_id) is distinct from c.parent_id;$a$, $b$and public.homework_access_withdrawn(c.parent_id, c.player_id);$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$values (p, u, p_on, case when public.remote_is_parent(p) then 'remote-v1' else 'v1' end)$a$, $b$values (p, u, p_on, 'v1')$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$p_version is distinct from (case when public.remote_is_parent(p) then 'remote-v1' else 'v1' end) then$a$, $b$p_version is distinct from 'v1' then$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$  if not (public.is_guardian_of(p) or public.remote_is_parent(p)) then raise$a$, $b$  if not public.is_guardian_of(p) then raise$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$or not (public.is_guardian_of(p) or public.remote_is_parent(p)) then$a$, $b$or not public.is_guardian_of(p) then$b$);
select pg_temp.swap_text('public.homework_consent_ok(uuid)', $a$and c.granted and (public.parent_access_ok(c.parent_id, p) or public.remote_parent_of(p) = c.parent_id))$a$, $b$and c.granted and public.parent_access_ok(c.parent_id, p))$b$);
select pg_temp.swap_text('public.homework_can_review(uuid)', $a$or public.is_coach_of_player(p) or public.remote_is_coach(p))$a$, $b$or public.is_coach_of_player(p))$b$);
select pg_temp.swap_text('public.homework_is_family(uuid)', $a$select public.remote_is_parent(p) or public.is_guardian_of(p) or$a$, $b$select public.is_guardian_of(p) or$b$);

do $$
declare ids uuid[]; f regprocedure;
begin
  select coalesce(array_agg(player_id), '{}') into ids from public.remote_members;
  drop table public.remote_periods, public.remote_members, public.remote_settings cascade;
  delete from public.homework_assignments where player_id = any (ids);
  delete from public.players where id = any (ids) and status = 'remote';
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'remote\_%' loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop policy if exists players_remote_hidden on public.players;
do $$
declare d text;
begin
  select pg_get_constraintdef(oid) into strict d from pg_constraint where conrelid = 'public.players'::regclass and conname = 'players_status_check';
  alter table public.players drop constraint players_status_check;
  execute 'alter table public.players add constraint players_status_check ' || replace(d, ', ''remote''::text', '');
  select pg_get_constraintdef(oid) into strict d from pg_constraint where conrelid = 'public.service_payments'::regclass and conname = 'service_payments_kind_check';
  alter table public.service_payments drop constraint service_payments_kind_check;
  execute 'alter table public.service_payments add constraint service_payments_kind_check ' || replace(d, ', ''remote''::text', '');
end $$;
commit;
