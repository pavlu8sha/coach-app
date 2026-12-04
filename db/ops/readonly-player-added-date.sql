-- Только чтение, ничего не меняет. 0248: ложные строки абонементов у игроков, добавленных в приложении, за месяцы ДО месяца добавления.
-- Дата добавления: день по Тбилиси players.created_at, только игроки без external_id (импорт исключён: у них created_at = дата импорта).
-- Запускать в SQL Editor целиком. Результаты: 1) сводка по игрокам, 2) строки, которые удалит player-added-date-cleanup.sql, 3) строки, которые НЕ удаляются (платёж, скидка, списание), 4) отметки до даты добавления (только информация, скрипт их не трогает).

-- 1. По игрокам: сколько строк абонементов раньше месяца добавления и сколько из них «чистые» (без платежей, скидки, списания)
select p.full_name, g.name as group_name, (p.created_at at time zone 'Asia/Tbilisi')::date as added_on,
       count(*) as subs_before_added,
       count(*) filter (where clean) as clean_to_delete,
       count(*) filter (where not clean) as kept
from (
  select s.id, s.player_id, s.month,
         not (coalesce(s.discount, false) or coalesce(s.written_off, false) or s.closed_kind is not null
              or exists (select 1 from payments pay where pay.player_id = s.player_id and pay.pay_month = s.month)
              or exists (select 1 from payments pay where pay.subscription_id = s.id)) as clean
  from subscriptions s
) x
join players p on p.id = x.player_id and p.external_id is null
left join groups g on g.id = p.group_id
where x.month < date_trunc('month', (p.created_at at time zone 'Asia/Tbilisi')::date)::date
group by p.id, p.full_name, g.name, p.created_at
order by added_on desc, p.full_name;

-- 2. Строки, которые удалит очистка (чистые)
select p.full_name, s.month, s.amount_due
from subscriptions s join players p on p.id = s.player_id and p.external_id is null
where s.month < date_trunc('month', (p.created_at at time zone 'Asia/Tbilisi')::date)::date
  and not (coalesce(s.discount, false) or coalesce(s.written_off, false) or s.closed_kind is not null)
  and not exists (select 1 from payments pay where pay.player_id = s.player_id and pay.pay_month = s.month)
  and not exists (select 1 from payments pay where pay.subscription_id = s.id)
order by p.full_name, s.month;

-- 3. Строки до даты добавления, которые остаются (есть платёж, скидка, списание или закрытие)
select p.full_name, s.month, s.amount_due, s.discount, s.written_off, s.closed_kind,
       (select coalesce(sum(pay.amount), 0) from payments pay where pay.player_id = s.player_id and pay.pay_month = s.month) as paid,
       exists (select 1 from payments pay where pay.subscription_id = s.id) as linked_payment
from subscriptions s join players p on p.id = s.player_id and p.external_id is null
where s.month < date_trunc('month', (p.created_at at time zone 'Asia/Tbilisi')::date)::date
  and (coalesce(s.discount, false) or coalesce(s.written_off, false) or s.closed_kind is not null
       or exists (select 1 from payments pay where pay.player_id = s.player_id and pay.pay_month = s.month)
       or exists (select 1 from payments pay where pay.subscription_id = s.id))
order by p.full_name, s.month;

-- 4. Отметки посещаемости до даты добавления (информация; не удаляются)
select p.full_name, (p.created_at at time zone 'Asia/Tbilisi')::date as added_on, count(*) as marks_before_added, min(tbilisi_day(se.starts_at)) as first_marked_day
from attendance a join sessions se on se.id = a.session_id
join players p on p.id = a.player_id and p.external_id is null
where tbilisi_day(se.starts_at) < (p.created_at at time zone 'Asia/Tbilisi')::date
group by p.id, p.full_name, p.created_at
order by added_on desc, p.full_name;
