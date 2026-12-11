-- 0279: игровой номер: повторы допустимы, номер у любой группы кроме индивидуальных и вратарских.
-- Условия: docs/PLAYER_JERSEY_DUPLICATES_ACCEPTANCE.md (Н1-Н7). Решение Павла 11.12.2026 после предпросмотра переноса номеров из заказов экипировки.
-- Что меняется: player_team (для групп вне команд «командой» становится сама группа), снимается запрет повтора номера в команде и сезоне
-- (индекс player_jersey_history_open_number и проверка в player_profiles_before_write). Данные не трогаются, права не меняются.
-- Откат: db/ops/rollback-0279-player-jersey-duplicates.sql (останавливается, если уже есть повторы).
begin;

create or replace function player_team(group_name text) returns text
language sql immutable as $$
  select case
    when v is null or v = '' then null
    when v ~ '^U13-[BC]$' then 'U13-B/C'
    when v ~ '^U13-A$' then 'U13-A'
    when v ~ '^U[0-9]+-[A-Z]$' then regexp_replace(v, '-[A-Z]$', '')
    when v ~ '^U[0-9]+$' then v
    when g ~ '^[Ии]ндивидуальн' or g ~ '[Вв]ратарск' then null
    else v
  end
  from (select upper(btrim(group_name)) as v, btrim(group_name) as g) x
$$;

drop index if exists player_jersey_history_open_number;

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
  else
    new.jersey_team := null;
    new.jersey_season_start := null;
  end if;
  return new;
end $$;

commit;
