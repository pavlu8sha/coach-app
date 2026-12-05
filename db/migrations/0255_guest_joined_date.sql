-- 0255: дата вступления у гостей и импортных игроков. Условия: docs/GUEST_JOINED_DATE_ACCEPTANCE.md.
-- player_added_day: у игрока без external_id как в 0251 (joined_on, иначе день created_at); у игрока с external_id (гость, импорт)
-- только joined_on: нет даты — нет ограничения, дат не придумываем. Остальные функции (долги, абонементы, состав) читают player_added_day и не меняются.
-- Тело взято из последнего определения 0251 (grep -lEi "function +(public\.)?player_added_day *\(" db/migrations/*.sql). Данные не меняет.
-- Откат: db/ops/rollback-0255-guest-joined-date.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

create or replace function player_added_day(pid uuid) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p.external_id is null then coalesce(p.joined_on, tbilisi_day(p.created_at)) else p.joined_on end from players p where p.id = pid
$$;
revoke execute on function player_added_day(uuid) from public, anon, authenticated, service_role;

commit;
