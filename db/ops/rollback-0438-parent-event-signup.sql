-- Откат 0438: сначала прежнее приложение, затем этот скрипт. Записи, сделанные родителями, остаются обычными записями мероприятия.
-- Настройки «запись родителями» и «отмена до» удаляются вместе с колонками.
begin;
drop function if exists public.club_event_signup_set(uuid, boolean, timestamp without time zone);
drop function if exists public.parent_events();
drop function if exists public.parent_event_join(uuid, uuid);
drop function if exists public.parent_event_leave(uuid, uuid);
drop function if exists public.parent_event_block(public.club_events, text);
alter table public.club_events drop column if exists parent_signup, drop column if exists cancel_deadline;
commit;
