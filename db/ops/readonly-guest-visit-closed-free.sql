-- 0394: гостевые доп. посещения, закрытые без оплаты (paid = true, paid_amount = 0). Только чтение, ничего не меняет.
-- До 0394 родитель видит по каждой такой строке ложный долг на всю сумму визита; после 0394 строка видна родителю как «Закрыто без оплаты».
select g.player_id, p.full_name, pg.name as player_group, gr.name as visit_group,
       (s.starts_at at time zone 'Asia/Tbilisi')::date as visit_day, g.amount, g.paid_amount
from session_guests g
join sessions s on s.id = g.session_id
join groups gr on gr.id = s.group_id
join players p on p.id = g.player_id
left join groups pg on pg.id = p.group_id
where g.paid and g.paid_amount = 0 and g.amount > 0
order by visit_day, p.full_name;
