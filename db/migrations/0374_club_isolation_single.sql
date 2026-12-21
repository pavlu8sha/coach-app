-- 0374 #1236 этап 3и: клуб у существующих пользователей, поиск ребёнка для привязки, фото клуба по клубам
-- (docs/CLUB_ISOLATION_SINGLE_CLUB_ACCEPTANCE.md, Е1–Е4).
-- Тела функций взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0373), правки помечены «0374:».
-- Откат: db/ops/rollback-0374-club-isolation-single.sql. Требует 0363 (my_club, ограничивающие политики club_isolation).
set check_function_bodies = off;

-- Е1. Пока клуб в базе один, существующим пользователям без клуба ставится этот клуб (триггер 0363 ставит его только новым).
-- При нескольких клубах ничего не меняется: клуб задаёт вход через бота (этап 2). Повторный вызов ничего не меняет.
create or replace function public.users_fill_single_club()
returns integer language plpgsql security definer set search_path = ''
as $$
declare c uuid; n int := 0;
begin
  if (select count(*) from public.clubs) <> 1 then return 0; end if;
  select x.id into c from public.clubs x;
  update public.users u set club_id = c where u.club_id is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.users_fill_single_club() from public, anon, authenticated;
grant execute on function public.users_fill_single_club() to service_role;
select public.users_fill_single_club();

-- Е3. Фото клуба принадлежат клубу. Существующие фото — первому клубу базы (в проде клуб один, Kickstart).
alter table public.club_photos add column if not exists club_id uuid references public.clubs(id) on delete cascade;
update public.club_photos set club_id = (select c.id from public.clubs c order by c.id limit 1) where club_id is null;
alter table public.club_photos alter column club_id set not null;
alter table public.club_photos drop constraint if exists club_photos_pkey;
alter table public.club_photos add constraint club_photos_pkey primary key (club_id, key);
drop policy if exists club_isolation on public.club_photos;
-- Политика как в 0363; на неполной базе без my_club() (проверка preflight без 0363) пропускается.
do $m0374$
begin
  if to_regprocedure('public.my_club()') is not null then
    execute $p$create policy club_isolation on public.club_photos as restrictive for all to authenticated
      using (club_id = public.my_club()) with check (club_id = public.my_club())$p$;
  end if;
end $m0374$;

CREATE OR REPLACE FUNCTION public.club_photo_set(k text, d text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if k is null or k !~ '^[a-z0-9-]{2,40}$' then raise exception 'bad key' using errcode = '22023'; end if;
  if d is null or d not like 'data:image/jpeg;base64,%' then raise exception 'bad image' using errcode = '22023'; end if;
  if length(d) > 900000 then raise exception 'image too large' using errcode = '22023'; end if;
  c := public.my_club();  -- 0374: фото клуба администратора
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into club_photos (club_id, key, data, updated_by) values (c, k, d, current_user_id())
    on conflict (club_id, key) do update set data = excluded.data, updated_at = now(), updated_by = excluded.updated_by;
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
  delete from club_photos where club_id = public.my_club() and key = k;  -- 0374: только фото своего клуба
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
  my_club := public.my_club();  -- 0374: клуб пользователя, не первый клуб базы
  if my_club is null then return; end if;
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


reset check_function_bodies;
