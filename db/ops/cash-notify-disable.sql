-- Выключение уведомлений о передаче наличных (0395). Уже стоящие в очереди сообщения уйдут.
update club_settings set value = 'off' where key = 'cash.notify' and scope = '';
