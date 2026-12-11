-- Откат split-full-name-2026.sql: очищает имя и фамилию только у игроков, у которых они равны результату правил (то есть записаны скриптом, а не вручную),
-- и возвращает full_name трём игрокам из списка ov. Дополнительно требуется строка истории имени без автора (запись из SQL Editor) не раньше v_since: заполненное вручную в приложении или раньше не трогается. Выполнять одним запуском (do-блок без begin/commit).
do $$
declare
  club uuid; n_club int; n int; v_since timestamptz := '2026-12-11 12:30+00';
  ov jsonb := '{"Daniel van Rhoon":["van Rhoon","Daniel"],"Imanuel Charles McLure":["Charles McLure","Imanuel"],"Makhmad Ogly Reval":["Ogly Reval","Makhmad"]}';
begin
  select count(*) into n_club from clubs;
  if n_club <> 1 then raise exception 'ожидался ровно один клуб, найдено %', n_club; end if;
  select id into club from clubs;
  drop table if exists pg_temp._rb;
  drop table if exists pg_temp._rb2;
  create temp table _rb on commit drop as
  select p.id, o.key as orig_full
  from players p join player_profiles pr on pr.player_id = p.id
  join lateral jsonb_each(ov) o on pr.last_name = o.value ->> 0 and pr.first_name = o.value ->> 1 and p.full_name = (o.value ->> 0) || ' ' || (o.value ->> 1)
  where p.club_id = club
  and exists (select 1 from player_profile_history h where h.player_id = p.id and h.field = 'first_name' and h.changed_by is null and h.changed_at >= v_since and h.new_value = pr.first_name);
  create temp table _rb2 on commit drop as
  select p.id from players p join player_profiles pr on pr.player_id = p.id
  cross join lateral (select regexp_split_to_array(btrim(p.full_name), '\s+') as w) x
  where p.club_id = club and not exists (select 1 from _rb b where b.id = p.id)
  and exists (select 1 from player_profile_history h where h.player_id = p.id and h.field = 'first_name' and h.changed_by is null and h.changed_at >= v_since and h.new_value = pr.first_name)
    and ((array_length(x.w, 1) = 2 and pr.last_name = x.w[1] and pr.first_name = x.w[2]) or (array_length(x.w, 1) = 1 and pr.last_name is null and pr.first_name = x.w[1]));
  update player_profiles set first_name = null, last_name = null where player_id in (select id from _rb union select id from _rb2);
  update players p set full_name = b.orig_full from _rb b where p.id = b.id;
  get diagnostics n = row_count;
  if n <> (select count(*) from _rb) then raise exception 'full_name возвращён у % из % игроков', n, (select count(*) from _rb); end if;
end $$;
