-- Откат 0359 (#1236 этап 1а): удаляет паспорт клуба (таблицу и функции чтения и сохранения).
-- Перед откатом выложить веб без паспорта клуба: новый веб после отката не падает, но не показывает
-- название, канал, чат администратора, контакт рассрочки и филиалы (условие Э4 docs/CLUB_PASSPORT_ACCEPTANCE.md).
-- Правки паспорта, сделанные после применения 0359, теряются; история правок остаётся в audit_log (entity = 'club_profile').
-- Повторное применение 0359 при одном клубе снова заполняет значения Kickstart.
begin;
drop function if exists public.club_profile_save(uuid, jsonb);
drop function if exists public.club_profile();
drop table if exists public.club_profile;
commit;
