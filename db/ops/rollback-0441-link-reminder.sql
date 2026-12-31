-- Откат 0441 (#1339). История напоминаний удаляется; уже поставленные в очередь сообщения уйдут. Экран без функций работает как раньше, без кнопок.
begin;
drop function if exists public.link_reminder_send(uuid, uuid);
drop function if exists public.link_reminder_list();
drop function if exists public.link_reminder_block(uuid, uuid);
drop function if exists public.link_reminder_text();
drop table if exists public.link_reminders;
commit;
