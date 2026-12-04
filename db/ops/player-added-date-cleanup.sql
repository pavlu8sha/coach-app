-- 0248: удаляет ЛОЖНЫЕ строки абонементов игроков, добавленных в приложении, за месяцы до месяца добавления.
-- Сначала выполнить db/ops/readonly-player-added-date.sql и проверить список (результат 2). Выполняет Павел.
-- Удаляются только чистые строки: нет платежей за этот месяц, нет скидки, списания и закрытия. Платежи, отметки, история и игроки из импорта не затрагиваются.
-- По умолчанию заканчивается ROLLBACK (просмотр): число удалённых строк видно, но данные не меняются. Чтобы применить, заменить последнюю строку rollback на commit.
-- Применять после миграции 0248 (иначе кнопка «Создать абонементы на месяц» создаст такие строки снова).
begin;
create temp table _del on commit drop as
select s.id, s.player_id, s.month
from subscriptions s join players p on p.id = s.player_id and p.external_id is null
where s.month < date_trunc('month', (p.created_at at time zone 'Asia/Tbilisi')::date)::date
  and not (coalesce(s.discount, false) or coalesce(s.written_off, false) or s.closed_kind is not null)
  and not exists (select 1 from payments pay where pay.player_id = s.player_id and pay.pay_month = s.month)
  and not exists (select 1 from payments pay where pay.subscription_id = s.id);
select count(*) as rows_to_delete, count(distinct player_id) as players from _del;
delete from subscriptions where id in (select id from _del);
select count(*) as left_before_added from subscriptions s join players p on p.id = s.player_id and p.external_id is null
where s.month < date_trunc('month', (p.created_at at time zone 'Asia/Tbilisi')::date)::date
  and not (coalesce(s.discount, false) or coalesce(s.written_off, false) or s.closed_kind is not null)
  and not exists (select 1 from payments pay where pay.player_id = s.player_id and pay.pay_month = s.month)
  and not exists (select 1 from payments pay where pay.subscription_id = s.id);
rollback;
