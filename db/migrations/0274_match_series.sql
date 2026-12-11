-- 0274: серия матчей турнира и одно уведомление (Issue #997, решение Павла 11.12).
-- Условия: docs/EVENT_MATCH_SERIES_ACCEPTANCE.md. Откат: db/ops/rollback-0274-match-series.sql.
-- Тела match_rsvp_create_draft / match_rsvp_seed / match_rsvp_publish не меняются, серия только вызывает их.
-- Меняется rsvp_matches_notify (тело 0137): при публикации серии признак app.rsvp_series = 'on' гасит одиночные приглашения,
-- а rsvp_notify_series отправляет родителю одно сообщение на все дни.

-- ============================== связь серии ==============================
-- Матчи, созданные одной серией, получают общий series_id: публикация одним сообщением возможна только для матчей одной серии,
-- независимые черновики турнира в неё не попадают (ревью #1053).
alter table matches add column if not exists series_id uuid;
create index if not exists matches_series_idx on matches (series_id) where series_id is not null;

-- ============================== рассылка серии ==============================
create or replace function rsvp_notify_series(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid; mt matches; r record; names text; pids uuid[]; btn jsonb; lines text; first_name text; tname text; team_ text; last_until timestamptz;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return; end if;
  for u in
    select distinct g.user_id
      from match_invitations i
      join player_guardians g on g.player_id = i.player_id and parent_access_ok(g.user_id, g.player_id)
     where i.match_id = any (p_ids) and i.status = 'invited'
     order by g.user_id
  loop
    names := ''; pids := '{}'; btn := '[]'::jsonb; lines := ''; team_ := null; tname := null; last_until := null;
    for mt in select * from matches where id = any (p_ids) and lifecycle_status = 'published' order by starts_at, id loop
      team_ := coalesce(team_, mt.team);
      if tname is null and mt.tournament_id is not null then select name into tname from tournaments where id = mt.tournament_id; end if;
      last_until := greatest(coalesce(last_until, '-infinity'), match_rsvp_answer_until(mt.starts_at));
      lines := lines || case when lines = '' then '' else E'\n' end || '• ' || rsvp_when(mt.starts_at) || ' · ' || coalesce(mt.opponent, 'соперник уточняется')
        || coalesce(' · ' || nullif(concat_ws(', ', mt.venue, mt.address), ''), '');
      for r in
        select i.id as inv, i.player_id as pid, p.full_name
          from match_invitations i
          join players p on p.id = i.player_id
          join player_guardians g on g.player_id = i.player_id and g.user_id = u and parent_access_ok(g.user_id, g.player_id)
         where i.match_id = mt.id and i.status = 'invited'
         order by p.full_name
      loop
        if position(r.full_name in names) = 0 then names := names || case when names = '' then '' else ', ' end || r.full_name; end if;
        if not (r.pid = any (pids)) then pids := pids || r.pid; end if;
        first_name := coalesce(nullif(split_part(r.full_name, ' ', 2), ''), r.full_name);
        btn := btn || jsonb_build_array(jsonb_build_array(
          jsonb_build_object('text', first_name || ' ' || to_char(mt.starts_at at time zone 'Asia/Tbilisi', 'DD.MM') || ': Будет', 'data', 'r:' || r.inv || ':y'),
          jsonb_build_object('text', first_name || ' ' || to_char(mt.starts_at at time zone 'Asia/Tbilisi', 'DD.MM') || ': Не будет', 'data', 'r:' || r.inv || ':n')));
      end loop;
    end loop;
    if names = '' then continue; end if;
    if exists (select 1 from users where id = u and notifications_enabled) then
      insert into notifications (user_id, kind, text, buttons, player_ids)
        values (u, 'rsvp_invite',
          '⚽ Приглашение на матчи' || coalesce(E'\n' || tname, '') || E'\n' || team_ || E'\n' || lines || E'\nИгрок: ' || names
          || E'\nОтветьте по каждому дню отдельно до ' || rsvp_when(last_until) || ' (кнопки ниже).',
          nullif(btn, '[]'::jsonb), pids);
    end if;
  end loop;
end $$;
revoke execute on function rsvp_notify_series(uuid[]) from public, anon, authenticated;

-- ============================== триггер: при серии одиночные приглашения молчат ==============================
create or replace function rsvp_matches_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.lifecycle_status = 'draft' and new.lifecycle_status = 'published' then
    if coalesce(current_setting('app.rsvp_series', true), 'off') <> 'on' then
      perform rsvp_notify_match(new.id, 'invite');
    end if;
  elsif old.lifecycle_status = 'published' and new.lifecycle_status = 'cancelled' then
    perform rsvp_notify_match(new.id, 'cancel');
  elsif new.lifecycle_status = 'published' and new.rescheduled_count > old.rescheduled_count then
    perform rsvp_notify_match(new.id, 'reschedule');
  end if;
  return null;
end $$;

-- ============================== создание серии ==============================
-- p_items: массив 2–5 объектов {starts_at, opponent, venue, address, notes}. Команда и клуб берутся из турнира, вид матча «game»,
-- состав каждого матча из заявки турнира. Ошибка в любом элементе отменяет всю серию.
create or replace function match_rsvp_create_series(p_club uuid, p_tournament uuid, p_items jsonb, p_fee numeric default null) returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare team_ text; e record; mid_ uuid; res uuid[] := '{}'; n int; sid_ uuid := gen_random_uuid();
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_club is null or not is_match_staff(p_club) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 2 and 5 then
    raise exception 'series size' using errcode = '22023';
  end if;
  select t.team into team_ from tournaments t where t.id = p_tournament and t.club_id = p_club;
  if team_ is null then raise exception 'tournament is not of this club' using errcode = '42501'; end if;
  for e in
    select x.elem from jsonb_array_elements(p_items) with ordinality as x(elem, ord)
     order by (case when jsonb_typeof(x.elem) = 'object' then nullif(x.elem->>'starts_at', '') end)::timestamptz nulls last, x.ord
  loop
    mid_ := match_rsvp_create_draft(p_club, 'game', team_, e.elem->>'opponent', nullif(e.elem->>'starts_at', '')::timestamptz,
                                    e.elem->>'venue', e.elem->>'address', e.elem->>'notes', p_tournament, p_fee);
    n := match_rsvp_seed(mid_);
    if n = 0 then raise exception 'event roster is empty' using errcode = '22023'; end if;
    update matches set series_id = sid_ where id = mid_;
    res := res || mid_;
  end loop;
  return res;
end $$;
revoke execute on function match_rsvp_create_series(uuid, uuid, jsonb, numeric) from public, anon;
grant execute on function match_rsvp_create_series(uuid, uuid, jsonb, numeric) to authenticated;

-- ============================== публикация серии ==============================
create or replace function match_rsvp_publish_series(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare ids_ uuid[]; id_ uuid; club_ uuid;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select array_agg(distinct x order by x) into ids_ from unnest(p_ids) x where x is not null;
  if ids_ is null or cardinality(ids_) not between 2 and 5 then raise exception 'series size' using errcode = '22023'; end if;
  select club_id into club_ from matches where id = ids_[1];
  if club_ is null or not is_match_staff(club_) then raise exception 'forbidden' using errcode = '42501'; end if;
  if (select count(*) from matches where id = any (ids_)) <> cardinality(ids_)
     or (select count(distinct club_id) from matches where id = any (ids_)) <> 1
     or (select count(distinct tournament_id) from matches where id = any (ids_)) <> 1
     or exists (select 1 from matches where id = any (ids_) and tournament_id is null) then
    raise exception 'series must be one event' using errcode = '22023';
  end if;
  if exists (select 1 from matches where id = any (ids_) and series_id is null)
     or (select count(distinct series_id) from matches where id = any (ids_)) <> 1 then
    raise exception 'not one series' using errcode = '22023'; -- только матчи, созданные одной серией
  end if;
  perform set_config('app.rsvp_series', 'on', true);
  for id_ in select m.id from matches m where m.id = any (ids_) order by m.starts_at, m.id loop
    perform match_rsvp_publish(id_);
  end loop;
  perform set_config('app.rsvp_series', 'off', true);
  perform rsvp_notify_series(ids_);
end $$;
revoke execute on function match_rsvp_publish_series(uuid[]) from public, anon;
grant execute on function match_rsvp_publish_series(uuid[]) to authenticated;
