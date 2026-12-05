-- 0251: дата вступления игрока выбирается в форме (Issue #895, продолжение 0248). Условия: docs/PLAYER_JOINED_ON_ACCEPTANCE.md.
-- 1) players.joined_on date (необязательная); пусто = дата добавления по умолчанию (день created_at, как в 0248);
-- 2) player_added_day: joined_on, иначе день created_at; только для игроков без external_id (импорт без ограничения);
-- 3) player_save: необязательное поле joined_on в p_row (ключа нет — не меняем, пусто — сброс к умолчанию; границы 2020-01-01 .. сегодня + 366 дней, иначе 22023).
-- Данные не меняет: колонка пустая у всех, дат не придумываем. Тело player_save взято из 0209 (последнее определение:
-- grep -lEi "function +(public\.)?player_save *\(" db/migrations/*.sql); player_added_day из 0248. Откат: db/ops/rollback-0251-player-joined-on.sql.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

alter table players add column if not exists joined_on date;

create or replace function player_added_day(pid uuid) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p.external_id is null then coalesce(p.joined_on, tbilisi_day(p.created_at)) end from players p where p.id = pid
$$;
revoke execute on function player_added_day(uuid) from public, anon, authenticated, service_role;

create or replace function player_save(p_id uuid, p_club uuid, p_row jsonb, p_profile jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := p_id;
  v_old_group uuid;
  v_club uuid := p_club;
  v_new_group uuid := nullif(p_row ->> 'group_id', '')::uuid;
  v_has_joined boolean := p_row ? 'joined_on';
  v_joined date;
begin
  if not is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_has_joined then
    begin
      v_joined := nullif(p_row ->> 'joined_on', '')::date;
    exception when others then
      raise exception 'invalid joined_on' using errcode = '22023';
    end;
    if v_joined is not null and (v_joined < date '2020-01-01' or v_joined > tbilisi_day(now()) + 366) then
      raise exception 'invalid joined_on' using errcode = '22023';
    end if;
  end if;
  if v_id is null then
    if p_club is null then
      raise exception 'club required' using errcode = '22023';
    end if;
    if v_new_group is not null and not exists (select 1 from groups g where g.id = v_new_group and g.club_id = v_club) then
      raise exception 'group belongs to another club' using errcode = '42501';
    end if;
    insert into players (club_id, full_name, birth_date, group_id, status, joined_on)
    values (p_club, p_row ->> 'full_name', nullif(p_row ->> 'birth_date', '')::date, v_new_group, p_row ->> 'status', v_joined)
    returning id into v_id;
  else
    select group_id, club_id into v_old_group, v_club from players where id = v_id for update;
    if not found then
      raise exception 'player not found' using errcode = 'P0002';
    end if;
    -- Клубная изоляция: новая группа должна принадлежать клубу игрока (до любых изменений).
    if v_new_group is not null and not exists (select 1 from groups g where g.id = v_new_group and g.club_id = v_club) then
      raise exception 'group belongs to another club' using errcode = '42501';
    end if;
    update players
       set full_name = p_row ->> 'full_name',
           birth_date = nullif(p_row ->> 'birth_date', '')::date,
           group_id = v_new_group,
           status = p_row ->> 'status',
           joined_on = case when v_has_joined then v_joined else joined_on end
     where id = v_id;
  end if;

  insert into player_profiles (player_id, first_name, last_name, primary_position, jersey_number)
  values (v_id, nullif(p_profile ->> 'first_name', ''), nullif(p_profile ->> 'last_name', ''),
          nullif(p_profile ->> 'primary_position', ''), nullif(p_profile ->> 'jersey_number', '')::integer)
  on conflict (player_id) do update
     set first_name = excluded.first_name,
         last_name = excluded.last_name,
         primary_position = excluded.primary_position,
         jersey_number = excluded.jersey_number;

  -- Перевод в другую группу: группа и тариф месяца берутся из строки абонемента, поэтому меняем строку
  -- текущего месяца (прошлые месяцы не трогаем, #261).
  if p_id is not null and v_new_group is not null and v_new_group is distinct from v_old_group then
    update subscriptions set group_id = v_new_group
     where player_id = v_id and month = date_trunc('month', tbilisi_day(now()))::date;
  end if;
  return v_id;
end $$;
revoke execute on function player_save(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function player_save(uuid, uuid, jsonb, jsonb) to authenticated;

commit;
