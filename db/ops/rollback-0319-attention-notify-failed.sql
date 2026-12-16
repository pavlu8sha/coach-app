-- Откат 0319: убрать счетчик недошедших уведомлений для «Требует внимания». Таблицы и данные не меняются.
begin;
drop function if exists notifications_failed_recent();
commit;
