-- 0490 (#987): сообщения семьям о приглашениях на соревнования: приглашение, изменение условий, отзыв, отмена и возврат отмененного турнира.
-- До включения переключателя «Приглашения на соревнования» в «Настройках клуба» ничего не отправляется (ключ competitions.notify).
-- Функции 0478 не пересоздаются: сообщения ставят отложенные триггеры на журнал соревнований и на статус турнира. Ошибка в них действие администратора не отменяет.
-- docs/acceptance/competition-notices-0490.md. Требует 0402 и 0478. Повтор безопасен. Откат: db/ops/rollback-0490-competition-notices.sql.
begin;
set local lock_timeout = '5s';

-- Ключ настройки: список дополняем в действующем теле, его расширяют и другие миграции
do $m$
declare f regprocedure := to_regprocedure('public.club_setting_history_key(text)'); def text; anchor constant text := '''equipment.notify_parent''';
begin
  if to_regclass('public.competition_log') is null then raise exception '0490: сначала примените 0478' using errcode = '55000'; end if;
  if f is null or position(anchor in pg_get_functiondef(f)) = 0 then raise exception '0490: сначала примените 0402' using errcode = '55000'; end if;
  def := pg_get_functiondef(f);
  if position('''competitions.notify''' in def) = 0 then execute replace(def, anchor, anchor || ',''competitions.notify'''); end if;
end $m$;

-- О каком соревновании сообщение: по нему снимаются устаревшие неотправленные
alter table public.notifications add column if not exists competition_id uuid;
comment on column public.notifications.competition_id is 'Соревнование, о котором сообщение (0490). Пусто у остальных видов.';

create or replace function public.competition_notify_enabled(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select lower(btrim(s.value)) in ('on', 'true', '1', 'да') from public.club_settings s where s.club_id = c and s.key = 'competitions.notify' and s.scope = ''), false)
$$;

-- p_what: invite, removed, update, cancel, restore. p_player: чья строка журнала (invite, removed).
-- Одной семье одно сообщение обо всех ее детях: при приглашении и отзыве строк журнала столько, сколько детей, пишет строка первого из них.
create or replace function public.competition_notice(p_id uuid, p_what text, p_player uuid default null, p_changed text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare f record; r record; tz text; days text; facts text; answer text; t text;
begin
  select * into f from public.competition_facts(p_id);
  if f.club_id is null or f.status = 'draft' or not public.competition_notify_enabled(f.club_id) then return; end if;
  tz := public.club_tz_of(f.club_id);
  -- отмену и возврат отмены прошедшего соревнования не рассылаем
  if p_what = 'cancel' and (f.state <> 'cancelled' or f.ends_on < (now() at time zone tz)::date) or p_what <> 'cancel' and f.state <> 'open' then return; end if;
  days := to_char(f.starts_on, 'DD.MM.YYYY') || case when f.ends_on > f.starts_on then ' - ' || to_char(f.ends_on, 'DD.MM.YYYY') else '' end
    || case when f.starts_time is not null then ', начало в ' || to_char(f.starts_time, 'HH24:MI') else '' end;
  facts := E'\nКогда: ' || days || coalesce(E'\nГде: ' || f.place, '')
    || E'\nСтоимость: ' || case when f.fee is null then 'уточняется' when f.fee = 0 then 'бесплатно' else public.debt_notice_money(f.fee, public.club_currency_sign(f.club_id)) end
    || coalesce(E'\nУсловия: ' || f.terms, '');
  answer := case when f.deadline <= clock_timestamp() then 'Срок ответа прошел, по вопросам обратитесь к администратору клуба.'
    else 'до ' || to_char(f.deadline at time zone tz, 'DD.MM.YYYY HH24:MI') || ' в приложении: «Матчи», затем «Приглашения на соревнования».' end;
  for r in
    select k.user_id, string_agg(k.full_name, ', ' order by k.full_name, k.pid) as names, array_agg(k.pid order by k.full_name, k.pid) as pids
      from (select g.user_id, p.id as pid, p.full_name
              from public.competition_invites i join public.players p on p.id = i.player_id and p.status <> 'inactive' join public.player_guardians g on g.player_id = p.id
             where i.competition_id = p_id and public.parent_access_ok(g.user_id, p.id)
               and case p_what when 'invite' then i.status = 'active' and i.invited_at = now() when 'removed' then i.status = 'revoked' and i.revoked_at = now() else i.status = 'active' end) k
     group by k.user_id
    having p_player is null or p_player = (array_agg(k.pid order by k.pid))[1]
  loop
    t := case p_what
      when 'invite' then 'Приглашение на соревнование: ' || f.name || E'\nКого приглашают: ' || r.names || facts || E'\n\n' || case when f.deadline > clock_timestamp() then 'Ответьте ' else '' end || answer
      when 'update' then 'Изменились условия соревнования: ' || f.name || E'\nКто приглашен: ' || r.names || coalesce(E'\nИзменилось: ' || array_to_string(p_changed, ', '), '') || facts || E'\n\n'
        || case when f.deadline > clock_timestamp() then 'Прежний ответ больше не действует. Ответьте ' else '' end || answer
      when 'removed' then 'Приглашение на соревнование отозвано: ' || f.name || E'\nКого оно касалось: ' || r.names || E'\nКогда: ' || days || E'\nОтвечать больше не нужно.'
      when 'cancel' then 'Соревнование отменено: ' || f.name || E'\nКто был приглашен: ' || r.names || E'\nБыло назначено: ' || days || coalesce(E'\nПричина: ' || nullif(btrim(f.cancel_reason), ''), '')
      when 'restore' then 'Соревнование снова состоится: ' || f.name || E'\nКто приглашен: ' || r.names || facts || E'\n\nПроверьте свой ответ в приложении: «Матчи», затем «Приглашения на соревнования».'
    end;
    -- отозвали или отменили до отправки: прежние сообщения об этих детях уже неверны (выданные отправителю не отзываем)
    if p_what in ('removed', 'cancel') then
      update public.notifications n set state = 'skipped', last_error = 'superseded'
       where n.user_id = r.user_id and n.competition_id = p_id and n.player_ids <@ r.pids and n.state = 'pending' and (n.claimed_at is null or n.claimed_at < now() - interval '2 minutes');
    end if;
    insert into public.notifications (user_id, kind, text, player_ids, competition_id)
      select r.user_id, case p_what when 'removed' then 'competition_removed' when 'cancel' then 'competition_cancel' when 'invite' then 'competition_invite' else 'competition_update' end, left(t, 4000), r.pids, p_id
       where exists (select 1 from public.users u where u.id = r.user_id and u.notifications_enabled);
  end loop;
end $$;

create or replace function public.competition_notice_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare changed text[];
begin
  begin
    if new.action in ('invited', 'revoked') then
      perform public.competition_notice(new.competition_id, case new.action when 'invited' then 'invite' else 'removed' end, new.player_id);
    elsif new.action = 'cancelled' then
      perform public.competition_notice(new.competition_id, 'cancel');
    else
      -- название, вид и срок ответа ответы не сбрасывают, о них не пишем (как в 0478)
      changed := array(select w.name from (values (1, 'starts_on', 'дата'), (1, 'ends_on', 'дата'), (2, 'starts_time', 'время'), (3, 'place', 'место'), (4, 'fee', 'стоимость'), (5, 'terms', 'условия участия')) w(n, k, name)
        where new.details -> 'before' -> w.k is distinct from new.details -> 'after' -> w.k group by w.n, w.name order by w.n);
      if cardinality(changed) > 0 then perform public.competition_notice(new.competition_id, 'update', null, changed); end if;
    end if;
  exception when others then
    raise warning 'competition_notice_log: %', sqlerrm; -- сообщение не отменяет действие администратора
  end;
  return null;
end $$;

-- Турнир отменяют и возвращают в «Матчах», в журнале соревнований строки об этом нет
create or replace function public.competition_notice_tournament() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  begin
    for c in select x.id from public.competitions x where x.tournament_id = new.id and x.status = 'published' order by x.id loop
      perform public.competition_notice(c, case when new.status = 'cancelled' then 'cancel' else 'restore' end);
    end loop;
  exception when others then
    raise warning 'competition_notice_tournament: %', sqlerrm;
  end;
  return null;
end $$;

-- Выключили: неотправленные сообщения о соревнованиях не уходят и не возвращаются при включении (как 0437)
create or replace function public.competition_notify_off() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c uuid := case when tg_op = 'DELETE' then old.club_id else new.club_id end;
begin
  if not public.competition_notify_enabled(c) then
    update public.notifications n set state = 'skipped', last_error = 'competitions_off'
     where n.state = 'pending' and (n.claimed_at is null or n.claimed_at < now() - interval '2 minutes')
       and exists (select 1 from public.competitions x where x.id = n.competition_id and x.club_id = c);
  end if;
  return null;
end $$;
drop trigger if exists competition_notify_off_set on public.club_settings;
create trigger competition_notify_off_set after insert or update on public.club_settings
  for each row when (new.key = 'competitions.notify') execute function public.competition_notify_off();
drop trigger if exists competition_notify_off_del on public.club_settings;
create trigger competition_notify_off_del after delete on public.club_settings
  for each row when (old.key = 'competitions.notify') execute function public.competition_notify_off();

-- Отложены до конца операции: к этому времени записаны все дети и новые условия
drop trigger if exists competition_notice_log on public.competition_log;
create constraint trigger competition_notice_log after insert on public.competition_log deferrable initially deferred
  for each row when (new.action in ('invited', 'revoked', 'updated', 'cancelled')) execute function public.competition_notice_log();
drop trigger if exists competition_notice_tournament on public.tournaments;
create constraint trigger competition_notice_tournament after update on public.tournaments deferrable initially deferred
  for each row when (old.status is distinct from new.status and 'cancelled' in (old.status, new.status)) execute function public.competition_notice_tournament();

revoke all on function public.competition_notify_enabled(uuid), public.competition_notice(uuid, text, uuid, text[]), public.competition_notice_log(), public.competition_notice_tournament(),
  public.competition_notify_off() from public, anon, authenticated, service_role;
commit;
