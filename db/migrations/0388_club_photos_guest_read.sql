-- #828: гости без входа видят фото клуба, которые заменил администратор («Ещё → Фото клуба»).
-- Решение Павла 21.12.2026: общие фото клуба показывать гостям можно. Фото игроков сюда не входят:
-- в club_photos лежат только слоты клуба (сборы, экипировка), детей и персональных данных там нет.
-- Клубов в базе может быть несколько (0381), а страницы без входа есть только у Kickstart (бот kicksapp),
-- поэтому гость читает фото только этого клуба: фото других клубов не видны и не подменяют его фото.
-- Только чтение для роли anon; запись по-прежнему только администратор через club_photo_set/club_photo_clear.
-- Откат: db/ops/rollback-0388-club-photos-guest-read.sql.
begin;
do $guard$
begin
  if to_regprocedure('public.club_profile_by_bot(text)') is null or not exists (
    select from pg_catalog.pg_attribute where attrelid = to_regclass('public.club_photos') and attname = 'club_id' and not attisdropped) then
    raise exception '0388 requires 0361 and 0381' using errcode = '55000';
  end if;
end $guard$;

create or replace function public.club_photos_guest_ok(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_profile p where p.club_id = c and lower(p.bot_username) = 'kicksapp');
$$;
revoke all on function public.club_photos_guest_ok(uuid) from public, anon, authenticated, service_role;
grant execute on function public.club_photos_guest_ok(uuid) to anon;

drop policy if exists club_photos_guest_read on public.club_photos;
create policy club_photos_guest_read on public.club_photos for select to anon using (public.club_photos_guest_ok(club_id));
-- На Supabase у anon по умолчанию есть все права на таблицы; оставляем только чтение.
revoke all on public.club_photos from anon;
grant select on public.club_photos to anon;
commit;
