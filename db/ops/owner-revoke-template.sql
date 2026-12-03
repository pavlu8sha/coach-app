-- ШАБЛОН отзыва назначения владельца (#269, PR-A). Не выполняется автоматически.
-- Запускает только владелец БД (SQL Editor, роль postgres). Строка не удаляется: отзыв заполняет revoked_at и revoked_by (триггер запрещает остальное).
-- 1. Найти активные назначения.
select g.id, g.user_id, g.role, g.club_id, g.granted_at from owner_private.grants g where g.revoked_at is null order by g.granted_at;
-- 2. Отзыв (раскомментируйте и подставьте id назначения); доступ закрывается со следующего же вызова.
-- update owner_private.grants set revoked_at = now(), revoked_by = session_user where id = 'GRANT_UUID' and revoked_at is null;
-- 3. Проверка: назначение отозвано.
select g.id, g.revoked_at, g.revoked_by from owner_private.grants g where g.id = '00000000-0000-0000-0000-000000000000' /* подставить id */;
