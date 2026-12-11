-- Откат 0274: убирает функции серии матчей и возвращает rsvp_matches_notify к телу 0137 (без признака серии).
-- Опубликованные матчи и ранее созданные серии остаются обычными матчами; уведомления в очереди не трогаются.
drop function if exists public.match_rsvp_publish_series(uuid[]);
drop function if exists public.match_rsvp_create_series(uuid, uuid, jsonb, numeric);
drop function if exists public.rsvp_notify_series(uuid[]);
drop index if exists public.matches_series_idx;
alter table public.matches drop column if exists series_id;
create or replace function public.rsvp_matches_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.lifecycle_status = 'draft' and new.lifecycle_status = 'published' then
    perform rsvp_notify_match(new.id, 'invite');
  elsif old.lifecycle_status = 'published' and new.lifecycle_status = 'cancelled' then
    perform rsvp_notify_match(new.id, 'cancel');
  elsif new.lifecycle_status = 'published' and new.rescheduled_count > old.rescheduled_count then
    perform rsvp_notify_match(new.id, 'reschedule');
  end if;
  return null;
end $$;
