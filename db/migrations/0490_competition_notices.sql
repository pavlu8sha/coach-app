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

-- О каком соревновании сообщение и что в нем: {"what": ..., "changed": [...]}. По ним перед отправкой текст собирается заново и сверяется. moved: после выдачи получатель переключал клуб
alter table public.notifications add column if not exists competition_id uuid, add column if not exists competition_notice jsonb;
comment on column public.notifications.competition_id is 'Соревнование, о котором сообщение (0490). Пусто у остальных видов.';
comment on column public.notifications.competition_notice is 'Повод сообщения о соревновании: what и changed (0490). Пусто у остальных видов.';
create index if not exists notifications_competition_idx on public.notifications (competition_id, user_id) where competition_id is not null and state = 'pending';

create or replace function public.competition_notify_enabled(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select lower(btrim(s.value)) in ('on', 'true', '1', 'да') from public.club_settings s where s.club_id = c and s.key = 'competitions.notify' and s.scope = ''), false)
$$;

-- Сообщение семье в том виде, в каком оно верно сейчас. what: invite, removed, update, cancel, restore. Из p_pids остаются дети, которых оно еще касается.
-- Нет строки: отправлять нечего (выключено в клубе, отписка, другой клуб, нет доступа к ребенку, повод отпал).
-- Получатель тот же, кто видит приглашение в приложении: родитель с доступом к ребенку, у которого сейчас выбран клуб соревнования.
create or replace function public.competition_notice_text(p_id uuid, p_user uuid, p_notice jsonb, p_pids uuid[]) returns table(body text, pids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare f record; what text := p_notice ->> 'what'; tz text; days text; facts text; answer text; names text; changed text; need text; need_n int; again boolean;
begin
  select * into f from public.competition_facts(p_id);
  if f.club_id is null or not public.competition_notify_enabled(f.club_id) then return; end if;
  if not exists (select 1 from public.users u where u.id = p_user and u.notifications_enabled
                  and (u.club_id = f.club_id or u.club_id is null and (select count(*) from public.clubs) = 1)) then return; end if;
  tz := public.club_tz_of(f.club_id);
  -- отмену прошедшего соревнования не рассылаем
  if not (case what when 'cancel' then f.state = 'cancelled' and f.ends_on >= (now() at time zone tz)::date when 'removed' then f.state in ('open', 'cancelled') else f.state = 'open' end) then return; end if;
  -- need: о ком ответа на нынешние условия еще нет; again: прежний ответ был, но условия с тех пор изменились
  select string_agg(p.full_name, ', ' order by p.full_name, p.id), array_agg(p.id order by p.full_name, p.id), string_agg(p.full_name, ', ' order by p.full_name, p.id) filter (where a.v in ('waiting', 'reconfirm')),
      count(*) filter (where a.v in ('waiting', 'reconfirm')), coalesce(bool_or(a.v = 'reconfirm'), false) into names, pids, need, need_n, again
    from public.competition_invites i join public.players p on p.id = i.player_id and p.status <> 'inactive'
    cross join lateral (select public.competition_answer_state(i, f.terms_version) as v) a
   where i.competition_id = p_id and i.player_id = any (p_pids) and i.status = case what when 'removed' then 'revoked' else 'active' end and public.parent_access_ok(p_user, p.id);
  if pids is null then return; end if;
  days := to_char(f.starts_on, 'DD.MM.YYYY') || case when f.ends_on > f.starts_on then ' - ' || to_char(f.ends_on, 'DD.MM.YYYY') else '' end
    || case when f.starts_time is not null then ', начало в ' || to_char(f.starts_time, 'HH24:MI') else '' end;
  facts := E'\nКогда: ' || days || coalesce(E'\nГде: ' || f.place, '')
    || E'\nСтоимость: ' || case when f.fee is null then 'уточняется' when f.fee = 0 then 'бесплатно' else public.debt_notice_money(f.fee, public.club_currency_sign(f.club_id)) end
    || coalesce(E'\nУсловия: ' || f.terms, '');
  answer := case when f.deadline <= clock_timestamp() then case when need_n = 0 then 'Ответ уже получен. ' else '' end || 'Срок ответа прошел, по вопросам обратитесь к администратору клуба.'
    else case when need_n = 0 then 'Ответ уже получен. Изменить его можно ' else case when again then 'Прежний ответ больше не действует. ' else '' end
        || case when need_n < cardinality(pids) then 'Нужен ответ: ' || need || '. ' else '' end || 'Ответьте ' end
      || 'до ' || to_char(f.deadline at time zone tz, 'DD.MM.YYYY HH24:MI') || ' в приложении: «Матчи», затем «Приглашения на соревнования».' end;
  changed := (select string_agg(c.v, ', ' order by c.n) from jsonb_array_elements_text(coalesce(p_notice -> 'changed', '[]')) with ordinality c(v, n));
  body := left(case what
    when 'invite' then 'Приглашение на соревнование: ' || f.name || E'\nКого приглашают: ' || names || facts || E'\n\n' || answer
    when 'update' then 'Изменились условия соревнования: ' || f.name || E'\nКто приглашен: ' || names || coalesce(E'\nИзменилось: ' || changed, '') || facts || E'\n\n' || answer
    when 'removed' then 'Приглашение на соревнование отозвано: ' || f.name || E'\nКого оно касалось: ' || names || E'\nКогда: ' || days || E'\nОтвечать больше не нужно.'
    when 'cancel' then 'Соревнование отменено: ' || f.name || E'\nКто был приглашен: ' || names || E'\nБыло назначено: ' || days || coalesce(E'\nПричина: ' || nullif(btrim(f.cancel_reason), ''), '')
    when 'restore' then 'Соревнование снова состоится: ' || f.name || E'\nКто приглашен: ' || names || facts || E'\n\nПроверьте свой ответ в приложении: «Матчи», затем «Приглашения на соревнования».'
  end, 4000);
  return next;
end $$;

create or replace function public.competition_notice_put(p_id uuid, p_user uuid, p_notice jsonb, p_pids uuid[]) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, kind, text, player_ids, competition_id, competition_notice)
    select p_user, case p_notice ->> 'what' when 'removed' then 'competition_removed' when 'cancel' then 'competition_cancel' when 'invite' then 'competition_invite' else 'competition_update' end,
      t.body, t.pids, p_id, p_notice from public.competition_notice_text(p_id, p_user, p_notice, p_pids) t
$$;

create or replace function public.competition_notice_actual(n public.notifications) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.competition_notice_text(n.competition_id, n.user_id, n.competition_notice, n.player_ids) t where t.body = n.text and t.pids @> n.player_ids)
$$;

-- Событие соревнования: каждой семье одно сообщение обо всех ее детях. Сначала снимаются ее прежние неотправленные сообщения, ставшие неверными,
-- в том числе уже выданные отправителю (перед отправкой он обязан продлить строку, снятая не продлевается); если часть детей они еще касаются, вместо них ставится верное.
create or replace function public.competition_notice(p_id uuid, p_what text, p_changed text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; n public.notifications; changed text[]; fresh uuid[];
begin
  if not public.competition_notify_enabled((select x.club_id from public.competitions x where x.id = p_id and x.status <> 'draft')) then return; end if;
  for r in
    select g.user_id, array_agg(g.player_id) as pids from public.competition_invites i join public.player_guardians g on g.player_id = i.player_id
     where i.competition_id = p_id and case p_what when 'invite' then i.status = 'active' and i.invited_at = now() when 'removed' then i.status = 'revoked' and i.revoked_at = now() else i.status = 'active' end
     group by g.user_id order by g.user_id
  loop
    changed := p_changed;
    for n in select * from public.notifications x where x.user_id = r.user_id and x.competition_id = p_id and x.state = 'pending' order by x.created_at, x.id for update loop
      if p_what = 'update' and n.competition_notice ->> 'what' = 'update' then
        -- два изменения подряд: одно сообщение, в нем все, что изменилось
        changed := changed || array(select jsonb_array_elements_text(coalesce(n.competition_notice -> 'changed', '[]')));
      elsif public.competition_notice_actual(n) then continue;
      else perform public.competition_notice_put(p_id, r.user_id, n.competition_notice, n.player_ids);
      end if;
      update public.notifications x set state = 'skipped', last_error = 'superseded' where x.id = n.id;
    end loop;
    -- о новых условиях уже скажет неотправленное приглашение
    fresh := case when p_what = 'update' then array(select unnest(x.player_ids) from public.notifications x
      where x.user_id = r.user_id and x.competition_id = p_id and x.state = 'pending' and x.competition_notice ->> 'what' in ('invite', 'restore')) else '{}' end;
    perform public.competition_notice_put(p_id, r.user_id, jsonb_strip_nulls(jsonb_build_object('what', p_what, 'changed',
      (select jsonb_agg(w.v order by w.n) from unnest(array['дата', 'время', 'место', 'стоимость', 'условия участия']) with ordinality w(v, n) where w.v = any (changed)))),
      array(select x from unnest(r.pids) x where x <> all (fresh)));
  end loop;
end $$;

create or replace function public.competition_notice_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare changed text[];
begin
  begin
    if new.action in ('invited', 'revoked') then
      -- строк журнала столько, сколько детей: рассылает строка первого из них
      if new.player_id = (select i.player_id from public.competition_invites i where i.competition_id = new.competition_id
          and case new.action when 'invited' then i.status = 'active' and i.invited_at = now() else i.status = 'revoked' and i.revoked_at = now() end order by i.player_id limit 1) then
        perform public.competition_notice(new.competition_id, case new.action when 'invited' then 'invite' else 'removed' end);
      end if;
    elsif new.action = 'cancelled' then
      perform public.competition_notice(new.competition_id, 'cancel');
    else
      -- название, вид и срок ответа ответы не сбрасывают, о них не пишем (как в 0478)
      changed := array(select w.name from (values ('starts_on', 'дата'), ('ends_on', 'дата'), ('starts_time', 'время'), ('place', 'место'), ('fee', 'стоимость'), ('terms', 'условия участия')) w(k, name)
        where new.details -> 'before' -> w.k is distinct from new.details -> 'after' -> w.k);
      if cardinality(changed) > 0 then perform public.competition_notice(new.competition_id, 'update', changed); end if;
    end if;
  exception when others then
    raise warning 'competition_notice_log: %', sqlerrm; -- сообщение не отменяет действие администратора
  end;
  return null;
end $$;

-- Последняя проверка: строку о соревновании выдают отправителю (claim_notifications) или продлевают прямо перед отправкой (renew_notifications).
-- Неверное сообщение не уходит; если часть детей оно еще касается, вместо него ставится верное. Остальные виды сообщений триггер не видит.
create or replace function public.competition_notice_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare renewal boolean := new.claim_token is not distinct from old.claim_token;
begin
  begin
    if new.state = 'pending' then
      -- после выдачи получатель переключал клуб: отправитель мог выбрать бота другого клуба. Новая выдача выберет бота заново
      if renewal and new.competition_notice ? 'moved' then return null; end if;
      new.competition_notice := new.competition_notice - 'moved';
      if public.competition_notice_actual(new) then return new; end if;
      if renewal then return null; end if; -- не продлена, значит не отправлена; строку закроет следующая выдача
      new.state := 'skipped'; new.last_error := 'superseded';
    end if;
    -- сюда же приходит строка, закрытая выдачей из-за доступа к одному из детей
    perform public.competition_notice_put(new.competition_id, new.user_id, new.competition_notice, new.player_ids);
  exception when others then
    raise warning 'competition_notice_gate: %', sqlerrm; -- очередь остальных сообщений не останавливается
    if new.state = 'pending' and renewal then return null; end if;
    new.state := 'skipped'; new.last_error := 'competition_check_error';
  end;
  return new;
end $$;
drop trigger if exists competition_notice_gate on public.notifications;
create trigger competition_notice_gate before update on public.notifications for each row
  when (new.competition_id is not null and old.state = 'pending' and (new.state = 'pending' and new.claimed_at is not null and new.claimed_at is distinct from old.claimed_at
    or new.state = 'skipped' and new.last_error = 'consent')) execute function public.competition_notice_gate();

-- Отправитель узнает бота получателя (notify_bots) после выдачи и до продления. Клуб за это время могли сменить и вернуть, поэтому смена клуба
-- помечает неотправленные сообщения: помеченное не продлевается, пометку снимает новая выдача. Уже продленное уходит через верного бота, его итог записывается как обычно.
-- Ошибку не глотаем: без пометки сообщение могло бы уйти через чужого бота, поэтому без нее не меняется и клуб.
create or replace function public.competition_notice_moved() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications n set competition_notice = n.competition_notice || '{"moved":true}' where n.user_id = new.id and n.competition_id is not null and n.state = 'pending';
  return null;
end $$;
drop trigger if exists competition_notice_moved on public.users;
create trigger competition_notice_moved after update on public.users for each row when (old.club_id is distinct from new.club_id) execute function public.competition_notice_moved();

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
     where n.state = 'pending' and exists (select 1 from public.competitions x where x.id = n.competition_id and x.club_id = c);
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

revoke all on function public.competition_notify_enabled(uuid), public.competition_notice(uuid, text, text[]), public.competition_notice_text(uuid, uuid, jsonb, uuid[]),
  public.competition_notice_put(uuid, uuid, jsonb, uuid[]), public.competition_notice_actual(public.notifications), public.competition_notice_gate(), public.competition_notice_moved(), public.competition_notice_log(), public.competition_notice_tournament(),
  public.competition_notify_off() from public, anon, authenticated, service_role;
commit;
