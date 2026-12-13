-- Включение оповещений об изменении времени и отмене тренировки на день (0280). НЕ ЗАПУСКАТЬ без отдельного слова владельца:
-- после запуска «Изменить и оповестить» ставит сообщения в очередь, а tg-notify отправляет их родителям группы.
-- До запуска изменение сохраняется и видно в приложении, сообщения не отправляются. Выключить обратно: значение 'off'.
update club_settings set value = 'on' where key = 'schedule.notify';
insert into club_settings (club_id, key, value, scope)
select c.id, 'schedule.notify', 'on', '' from clubs c
 where not exists (select 1 from club_settings s where s.club_id = c.id and s.key = 'schedule.notify');
