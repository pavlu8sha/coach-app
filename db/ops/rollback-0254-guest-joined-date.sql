-- ОТКАТ 0254: player_added_day снова из 0251 (у игроков с external_id даты нет). Данные не меняются. Сначала db/ops/preflight.sql.
begin;
create or replace function player_added_day(pid uuid) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p.external_id is null then coalesce(p.joined_on, tbilisi_day(p.created_at)) end from players p where p.id = pid
$$;
revoke execute on function player_added_day(uuid) from public, anon, authenticated, service_role;
commit;
