-- ШАБЛОН назначения владельца клуба (#269, PR-A). Не выполняется автоматически и не входит в миграции.
-- Запускает только владелец БД (SQL Editor, роль postgres) и только после отдельного решения владельца продукта.
-- Перед запуском: db/ops/preflight.sql даёт APPLIED для 0239_owner_foundation; подставьте реальные значения ниже.
-- Один do-блок без begin/commit, без пустых строк и комментариев внутри (SQL Editor режет иначе).
-- 1. Проверка: найти пользователя и клуб.
select u.id as user_id, u.display_name, u.telegram_id, u.club_id from public.users u where u.telegram_id = 0 /* подставить telegram_id */;
select c.id as club_id, c.name from public.clubs c;
-- 2. Назначение (после проверки пользователя и клуба); раскомментируйте и подставьте значения.
-- insert into owner_private.grants (user_id, role, club_id, note) values ('USER_UUID', 'owner', 'CLUB_UUID', 'решение владельца от ГГГГ-ММ-ДД');
-- 3. Проверка результата: активные назначения (запись также попадает в public.audit_log, entity = 'owner_grant').
select g.id, g.user_id, g.role, g.club_id, g.granted_at, g.granted_by from owner_private.grants g where g.revoked_at is null order by g.granted_at;
