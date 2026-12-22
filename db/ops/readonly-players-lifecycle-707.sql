-- Только чтение, ничего не меняет. #707: игроки без группы и бывшие игроки для ручной классификации Павлом.
-- Запускать в SQL Editor целиком. Статусы не меняются: решение по каждой строке принимает владелец.
-- Колонки: подпись в приложении после 0340, источник записи, история групп, последняя отметка, последний платёж, родители, последняя строка журнала.
begin transaction read only;

select p.full_name,
       p.external_id,
       p.status,
       case p.status when 'active' then 'Активный' when 'paused' then 'Пауза' else 'Бывший' end as label_after_0340,
       case when p.external_id like 'GUEST-%' then 'импорт доп. тренировок 29.10 (ушедшие)'
            when p.external_id is not null then 'импорт реестра'
            else 'добавлен в приложении' end as source,
       g.name as group_now,
       (select string_agg(coalesce(hg.name, 'без группы') || ' с ' || to_char(h.valid_from, 'DD.MM.YYYY')
                          || coalesce(' по ' || to_char(h.valid_to, 'DD.MM.YYYY'), ''), '; ' order by h.valid_from)
          from player_group_history h left join groups hg on hg.id = h.group_id where h.player_id = p.id) as group_history,
       (select max((s.starts_at at time zone 'Asia/Tbilisi')::date) from attendance a join sessions s on s.id = a.session_id
         where a.player_id = p.id and a.status = 'present') as last_present,
       (select max(pm.paid_on) from payments pm where pm.player_id = p.id) as last_payment,
       (select count(*) from player_guardians pg where pg.player_id = p.id and pg.consent_revoked_at is null) as parents,
       (select l.on_date || ' ' || l.status || coalesce(' · ' || l.comment, '') from player_status_log l
         where l.player_id = p.id order by l.on_date desc, l.created_at desc limit 1) as last_status_log,
       p.ends_on
  from players p
  left join groups g on g.id = p.group_id
 where p.group_id is null or p.status <> 'active'
 order by (p.group_id is null) desc, p.status, p.full_name;

rollback;
