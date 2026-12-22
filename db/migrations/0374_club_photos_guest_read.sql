-- #828: гости без входа видят фото клуба, которые заменил администратор («Ещё → Фото клуба»).
-- Решение Павла 21.12.2026: общие фото клуба показывать гостям можно. Фото игроков сюда не входят:
-- в club_photos лежат только слоты клуба (сборы, экипировка), детей и персональных данных там нет.
-- Только чтение для роли anon; запись по-прежнему только администратор через club_photo_set/club_photo_clear.
begin;
do $guard$
begin
  if to_regclass('public.club_photos') is null then
    raise exception '0374 requires club_photos (0046)' using errcode = '55000';
  end if;
end $guard$;

drop policy if exists club_photos_guest_read on public.club_photos;
create policy club_photos_guest_read on public.club_photos for select to anon using (true);
-- На Supabase у anon по умолчанию есть все права на таблицы; оставляем только чтение.
revoke all on public.club_photos from anon;
grant select on public.club_photos to anon;
commit;
