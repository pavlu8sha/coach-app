-- Откат 0374 (#1236 этап 3и): фото клуба снова одним набором на базу, прежние тела функций.
-- Выполнять только по решению Павла. Заполненный клуб у пользователей (Е1) не снимается: это данные, а не код.
-- Если у разных клубов есть фото с одинаковым ключом, откат остановится на первичном ключе: сначала удалить лишние фото.
drop policy if exists club_isolation on public.club_photos;
alter table public.club_photos drop constraint if exists club_photos_pkey;
alter table public.club_photos add constraint club_photos_pkey primary key (key);
alter table public.club_photos drop column if exists club_id;
drop function if exists public.users_fill_single_club();

CREATE OR REPLACE FUNCTION public.club_photo_set(k text, d text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if k is null or k !~ '^[a-z0-9-]{2,40}$' then raise exception 'bad key' using errcode = '22023'; end if;
  if d is null or d not like 'data:image/jpeg;base64,%' then raise exception 'bad image' using errcode = '22023'; end if;
  if length(d) > 900000 then raise exception 'image too large' using errcode = '22023'; end if;
  insert into club_photos (key, data, updated_by) values (k, d, current_user_id())
    on conflict (key) do update set data = excluded.data, updated_at = now(), updated_by = excluded.updated_by;
end $function$

;

CREATE OR REPLACE FUNCTION public.club_photo_clear(k text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from club_photos where key = k;
end $function$

;

CREATE OR REPLACE FUNCTION public.search_players_for_link(q text)
 RETURNS TABLE(player_id uuid, full_name text, group_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t text := trim(coalesce(q, ''));
  my_club uuid;
  words text[];
  w text;
  raw_pats text[] := '{}';
  norm_pats text[] := '{}';  -- пусто (null) для слова, у которого нормализованная форма короче 3 символов
  n text;
  anchor boolean := false;
  i int;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if char_length(t) < 3 then return; end if;
  words := (string_to_array(regexp_replace(t, '\s+', ' ', 'g'), ' '))[1:4];
  foreach w in array words loop
    if char_length(w) >= 3 then anchor := true; end if;
    raw_pats := raw_pats || ('%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%');
    n := link_search_norm(w);
    norm_pats := norm_pats || case when char_length(n) >= 3
      then ('%' || replace(replace(replace(n, '\', '\\'), '%', '\%'), '_', '\_') || '%') else '' end;
  end loop;
  if not anchor then return; end if;
  if not rate_limit_hit('link_search:' || current_user_id()::text, 30, 600) then
    raise exception 'search limit reached' using errcode = '54000';
  end if;
  select coalesce(u.club_id, (select c.id from clubs c order by c.id limit 1)) into my_club from users u where u.id = current_user_id();
  return query
    select p.id, p.full_name, g.name
    from players p left join groups g on g.id = p.group_id
    where p.status = 'active'
      and p.club_id = my_club
      and not exists (
        select 1 from generate_series(1, array_length(raw_pats, 1)) k
        where not (p.full_name ilike raw_pats[k]
                   or (norm_pats[k] <> '' and link_search_norm(p.full_name) like norm_pats[k]))
      )
      and not exists (select 1 from player_guardians pg where pg.player_id = p.id and pg.user_id = current_user_id()
                       and (consent_new_model_for(pg.user_id, pg.player_id) or parent_access_ok(pg.user_id, pg.player_id)))
      and not exists (select 1 from link_requests r where r.player_id = p.id and r.user_id = current_user_id())
    order by p.full_name
    limit 5;
end $function$

;

