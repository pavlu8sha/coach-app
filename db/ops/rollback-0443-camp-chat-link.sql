-- Откат 0443 (#989). Сохраненные ссылки на чаты удаляются; записи, суммы и документы сборов не меняются. Экран без функций работает как раньше, без кнопки чата.
begin;
drop function if exists public.camp_chat_set(uuid, text);
drop function if exists public.camp_chat_get(uuid);
drop table if exists public.camp_chats;
commit;
