-- Убирает доступ и хранилище #699. Записанные ручные адреса будут удалены;
-- журнал фактов подтверждения/отзыва не содержит адресов и сохраняется.
begin;
drop function if exists public.player_manual_telegram_contact(uuid,text,text,boolean);
drop trigger if exists player_manual_telegram_guardian_added on public.player_guardians;
drop function if exists public.player_manual_telegram_guardian_added();
drop table if exists public.player_manual_telegram;
drop function if exists public.player_manual_telegram_guardian_removed();
commit;
