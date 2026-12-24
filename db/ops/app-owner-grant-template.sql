-- ШАБЛОН: право владельца приложения (0450, docs/APP_OWNER_ADMIN_ACCEPTANCE.md). Не выполняется автоматически.
-- Запускает только владелец БД (SQL Editor) после preflight: 0450_app_owner_admin = APPLIED.
-- 1. Найти свой аккаунт (подставить ник Telegram без @).
select u.id as user_id, u.display_name, u.telegram_username from public.users u where lower(u.telegram_username) = lower('NICK');
-- 2. Выдача: раскомментировать и подставить тот же ник. Повтор ничего не меняет.
-- insert into owner_private.grants (user_id, role, club_id, note) select u.id, 'super_admin', null, 'владелец приложения' from public.users u where lower(u.telegram_username) = lower('NICK') on conflict do nothing;
-- 3. Проверка: ровно одна строка.
select u.display_name, u.telegram_username, g.granted_at from owner_private.grants g join public.users u on u.id = g.user_id where g.role = 'super_admin' and g.revoked_at is null;
-- Отзыв: update owner_private.grants set revoked_at = now(), revoked_by = session_user where role = 'super_admin' and revoked_at is null;
