-- Откат 0388: гости снова не читают замены фото клуба, видят стандартные фото. Данные не удаляются.
begin;
drop policy if exists club_photos_guest_read on public.club_photos;
revoke all on public.club_photos from anon;
drop function if exists public.club_photos_guest_ok(uuid);
commit;
