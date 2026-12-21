-- #723: прежние записи «оплачено 0» при ненулевой цене (доп. тренировки и визиты за плату). Только чтение, ничего не меняет.
-- Такие записи выглядят оплаченными, но родителю показывают полный долг. Миграция 0351 их не меняет: решение по каждой за владельцем
-- (снять отметку и принять оплату, или снять отметку и закрыть без оплаты с основанием в приложении).
-- Работает и до 0351, и после (поле waived_reason читается через to_jsonb, его может не быть). Пустой результат: таких записей нет.
select 'extra' as kind, s.starts_on as on_date, coalesce(s.place, '') as place, p.full_name, s.amount as due, b.paid_amount, b.method,
       b.session_id, b.player_id
  from extra_bookings b
  join extra_sessions s on s.id = b.session_id
  join players p on p.id = b.player_id
 where b.paid and coalesce(b.paid_amount, s.amount) = 0 and s.amount > 0
   and to_jsonb(b) ->> 'waived_reason' is null
union all
select 'own_visit', (s.starts_at at time zone 'Asia/Tbilisi')::date, coalesce(g.name, ''), p.full_name, v.amount, v.paid_amount, v.method,
       v.session_id, v.player_id
  from own_visits v
  join sessions s on s.id = v.session_id
  left join groups g on g.id = s.group_id
  join players p on p.id = v.player_id
 where v.paid and coalesce(v.paid_amount, v.amount) = 0 and v.amount > 0
   and to_jsonb(v) ->> 'waived_reason' is null
order by 2, 4;
