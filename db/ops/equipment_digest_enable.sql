-- Включение ежедневной сводки о заказах экипировки (0241). НЕ ЗАПУСКАТЬ без отдельного слова владельца:
-- после запуска сводка начнёт ставить сообщения админам в очередь, а tg-notify отправит их в Telegram.
-- Заказы, накопившиеся за время, пока выключатель был выключен, войдут в первую сводку (заказы до миграции 0241 учтёнными уже помечены).
-- Выключить обратно: значение 'off'.
update club_settings set value = 'on' where key = 'equipment.digest' and scope = '';
insert into club_settings (club_id, key, value, scope)
select c.id, 'equipment.digest', 'on', '' from clubs c
 where not exists (select 1 from club_settings s where s.club_id = c.id and s.key = 'equipment.digest' and s.scope = '');
