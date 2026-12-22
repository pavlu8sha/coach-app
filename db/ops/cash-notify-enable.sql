-- Включение уведомлений о передаче наличных (0395). НЕ ЗАПУСКАТЬ без отдельного слова владельца:
-- после запуска получателю приходит сообщение о новой передаче, отправителю о подтверждении или отклонении.
-- Выключить обратно: db/ops/cash-notify-disable.sql.
update club_settings set value = 'on' where key = 'cash.notify' and scope = '';
insert into club_settings (club_id, key, value, scope)
select c.id, 'cash.notify', 'on', '' from clubs c
 where not exists (select 1 from club_settings s where s.club_id = c.id and s.key = 'cash.notify' and s.scope = '');
