-- ОТКАТ 0279: возвращает запрет повтора номера в команде и сезоне и прежнее определение команды (только U-группы).
-- Останавливается без изменений, если в базе уже есть повторы или номера у групп без U-команды: их сначала нужно развести или снять.
-- Сначала db/ops/preflight.sql. Вместе с откатом откатите веб-приложение.
begin;
do $$
begin
  if exists (select 1 from player_jersey_history where valid_to is null group by team, season_start, number having count(*) > 1) then
    raise exception 'откат остановлен: есть повторы номера в команде и сезоне, сначала разведите их';
  end if;
  if exists (select 1 from player_jersey_history where valid_to is null and team !~ '^U[0-9]+(-[A-Z]|/[A-Z])?$') then
    raise exception 'откат остановлен: есть номера у групп без U-команды, сначала снимите их';
  end if;
end $$;
create or replace function player_team(group_name text) returns text
language sql immutable as $$
  select case
    when v is null or v = '' then null
    when v ~ '^U13-[BC]$' then 'U13-B/C'
    when v ~ '^U13-A$' then 'U13-A'
    when v ~ '^U[0-9]+-[A-Z]$' then regexp_replace(v, '-[A-Z]$', '')
    when v ~ '^U[0-9]+$' then v
    else null
  end
  from (select upper(btrim(group_name)) as v) x
$$;
create unique index if not exists player_jersey_history_open_number on player_jersey_history (team, season_start, number) where valid_to is null;
create or replace function player_profiles_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_team text;
  v_season date;
begin
  new.first_name := nullif(btrim(new.first_name), '');
  new.last_name := nullif(btrim(new.last_name), '');
  new.primary_position := nullif(btrim(new.primary_position), '');
  new.updated_at := now();
  new.updated_by := current_user_id();

  if new.jersey_number is not null then
    v_team := player_team_of(new.player_id);
    if v_team is null then
      raise exception 'jersey number is available only for a team group' using errcode = '22023';
    end if;
    v_season := current_season_start(tbilisi_day(now()));
    new.jersey_team := v_team;
    new.jersey_season_start := v_season;
    if exists (
      select 1 from player_jersey_history h
      where h.team = v_team and h.season_start = v_season and h.number = new.jersey_number
        and h.valid_to is null and h.player_id <> new.player_id
    ) then
      raise exception 'jersey number % is already taken in % for season %', new.jersey_number, v_team, v_season
        using errcode = '23505';
    end if;
  else
    new.jersey_team := null;
    new.jersey_season_start := null;
  end if;
  return new;
end $$;
commit;
