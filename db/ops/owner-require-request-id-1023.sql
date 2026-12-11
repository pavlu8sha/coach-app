-- #1023, Р9: включить обязательный ключ операции для ручных расходов, начислений, выплат и прочих поступлений Owner.
-- Выполнять ТОЛЬКО после того, как миграция 0278 применена, а экран приложения с ключом выложен и открыт у владельца (проверить preflight: 0278_owner_request_id APPLIED).
-- Старые версии экрана (без p_request) после этого получат ошибку «request id required» на добавлении; правки и отмены не затрагиваются. Клуб один.
-- Запускать целиком в SQL Editor.
insert into club_settings (club_id, key, scope, value)
  select g.club_id, 'owner.require_request_id', '', 'on' from owner_private.grants g where g.role = 'owner' and g.revoked_at is null group by g.club_id
  on conflict (club_id, key, scope) do update set value = 'on', updated_at = now();
-- Проверка: должна вернуть строку со значением on.
select club_id, key, value from club_settings where key = 'owner.require_request_id';
-- Откат (вернуть переходный режим, ключ необязателен):
--   delete from club_settings where key = 'owner.require_request_id' and scope = '';
