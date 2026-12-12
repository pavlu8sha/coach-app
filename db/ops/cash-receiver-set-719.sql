-- #719: назначить получателя наличных (Дима). Только он подтверждает и отклоняет передачи и назначает ответственных. Клуб один.
-- Выполнять после применения 0284 (preflight: 0284_cash_handover APPLIED). Другие Owner прав на передачи не получают.
-- 1. Впишите telegram_id Димы вместо 0 в обоих запросах. Он должен быть активным Owner (owner_private.grants).
-- 2. Сначала предпросмотр (ничего не меняет): должна вернуться одна строка с именем Димы и club_id.
select u.id, u.display_name, g.club_id, g.role, g.revoked_at
  from users u join owner_private.grants g on g.user_id = u.id and g.role = 'owner' and g.revoked_at is null
 where u.telegram_id = 0;
-- 3. Назначение (одна команда, замена прежнего получателя тоже здесь):
insert into owner_private.cash_receivers (club_id, user_id, note)
  select g.club_id, u.id, 'назначил Павел' from users u join owner_private.grants g on g.user_id = u.id and g.role = 'owner' and g.revoked_at is null
   where u.telegram_id = 0
  on conflict (club_id) do update set user_id = excluded.user_id, set_at = now(), note = 'заменён Павлом';
-- 4. Проверка: одна строка, имя Димы.
select r.club_id, u.display_name, r.set_at from owner_private.cash_receivers r join users u on u.id = r.user_id;
-- Откат (никто не сможет подтверждать, пока не назначен снова): delete from owner_private.cash_receivers;
