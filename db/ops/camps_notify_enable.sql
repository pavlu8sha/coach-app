-- Включение всех уведомлений по сборам (Issue #470, этап 4, миграции 0167 и 0294). НЕ ЗАПУСКАТЬ без отдельного слова владельца:
-- после запуска новая запись родителем (camps.notifySignup), гостевая заявка, решение по заявке и отмена родителем
-- (camps.notify) начнут ставить сообщения в очередь, а tg-notify отправит их администраторам и владельцам заявок.
-- С миграциями 0169 и 0170 общий camps.notify разрешает сообщения о документах сбора и ручные рассылки родителям клуба.
-- Для включения только новых записей используйте переключатель в «Настройки клуба» → «Кэмпы» (camps.notifySignup).
-- Перед включением посмотрите число адресатов: db/ops/readonly-camp-broadcast-recipients.sql.
-- Выключить обратно: значение 'off' у обоих ключей.
update club_settings set value = 'on' where key in ('camps.notify', 'camps.notifySignup') and scope = '';
insert into club_settings (club_id, key, value, scope)
select c.id, k.key, 'on', '' from clubs c cross join (values ('camps.notify'), ('camps.notifySignup')) k(key)
 where not exists (select 1 from club_settings s where s.club_id = c.id and s.key = k.key and s.scope = '');
