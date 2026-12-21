-- Откат 0374: гости снова видят только стандартные фото из приложения. Данные фото не трогаем.
begin;
drop policy if exists club_photos_guest_read on public.club_photos;
revoke select on public.club_photos from anon;
commit;
