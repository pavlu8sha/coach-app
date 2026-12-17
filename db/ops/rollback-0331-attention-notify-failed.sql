-- Откат 0331: убрать счетчик недошедших уведомлений для «Требует внимания». Таблицы и данные не меняются.
begin;
drop function if exists public.notifications_failed_recent();
commit;
