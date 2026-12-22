-- Абонемент за январь 2027: 100 ₾ у групп Ortachala и Isani (решение Павла 22.12.2026). Красный парк и остальные группы не меняются.
-- Февраль и дальше возвращаются к прежней цене сами: цена января действует только в январе (valid_to = 2027-01-31).
-- Порядок: 1) выполнить блок «ПРЕДПРОСМОТР» (три запроса только на чтение) и проверить список групп;
--          2) выполнить блок «ПРИМЕНЕНИЕ» (один do-блок, повторный запуск безопасен);
--          3) выполнить блок «СВЕРКА».
-- Откат: delete from prices where kind = 'subscription' and valid_from = date '2027-01-01' and valid_to = date '2027-01-31' and amount = 100 and group_id in (...);
--        суммы уже созданных строк абонементов вернуть из вывода предпросмотра (колонка amount_due до применения).

-- ===== ПРЕДПРОСМОТР: какие группы попадут (проверьте список) =====
select g.id, g.name, g.location, tariff_for(g.club_id, g.id, date '2027-01-01') as tarif_yanvar_seychas, tariff_for(g.club_id, g.id, date '2027-02-01') as tarif_fevral,
       (select count(*) from players p where p.group_id = g.id and p.status = 'active') as igrokov
from groups g
where lower(coalesce(g.location, '')) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) like 'ortachala%' or lower(g.name) like 'isani%' or lower(g.name) like 'ортачала%' or lower(g.name) like 'исани%'
order by g.name;

-- Уже созданные строки абонементов января по этим группам: что обновится, что останется (есть платежи, скидка, закрытие или сумма не по тарифу)
select g.name, p.full_name, s.amount_due, s.discount, s.closed_kind,
       (select coalesce(sum(pm.amount), 0) from payments pm where pm.subscription_id = s.id) as vneseno,
       case when s.discount or s.closed_kind is not null or s.written_off then 'ostanetsya: skidka ili zakrytie'
            when exists (select 1 from payments pm where pm.subscription_id = s.id) then 'ostanetsya: est platezhi'
            when s.amount_due <> tariff_for(g.club_id, g.id, date '2027-01-01') then 'ostanetsya: summa ne po tarifu (ruchnaya)'
            else 'obnovitsya do 100' end as resultat
from subscriptions s join players p on p.id = s.player_id join groups g on g.id = s.group_id
where s.month = date '2027-01-01'
  and (lower(coalesce(g.location, '')) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) like 'ortachala%' or lower(g.name) like 'isani%' or lower(g.name) like 'ортачала%' or lower(g.name) like 'исани%')
order by g.name, p.full_name;

-- Уже есть цены января по этим группам (если строки есть, применение их не дублирует)
select g.name, pr.amount, pr.valid_from, pr.valid_to from prices pr join groups g on g.id = pr.group_id
where pr.kind = 'subscription' and pr.valid_from >= date '2026-12-01' order by g.name, pr.valid_from;

-- ===== ПРИМЕНЕНИЕ (один do-блок: сначала пересчёт строк по старому тарифу, затем цены; в SQL Editor без begin/commit) =====
do $$ declare rg record; n_prices int := 0; n_subs int := 0; begin update subscriptions s set amount_due = 100 from groups g where g.id = s.group_id and s.month = date '2027-01-01' and (lower(coalesce(g.location, '')) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) like 'ortachala%' or lower(g.name) like 'isani%' or lower(g.name) like 'ортачала%' or lower(g.name) like 'исани%') and not s.discount and s.closed_kind is null and not s.written_off and not exists (select 1 from payments pm where pm.subscription_id = s.id) and s.amount_due = tariff_for(g.club_id, g.id, date '2027-01-01'); get diagnostics n_subs = row_count; for rg in select gr.id, gr.club_id from groups gr where (lower(coalesce(gr.location, '')) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(gr.name) like 'ortachala%' or lower(gr.name) like 'isani%' or lower(gr.name) like 'ортачала%' or lower(gr.name) like 'исани%') loop if not exists (select 1 from prices where kind = 'subscription' and group_id = rg.id and valid_from = date '2027-01-01') then insert into prices (club_id, group_id, kind, amount, valid_from, valid_to) values (rg.club_id, rg.id, 'subscription', 100, date '2027-01-01', date '2027-01-31'); n_prices := n_prices + 1; end if; end loop; raise notice 'cen dobavleno: %, strok abonementov obnovleno: %', n_prices, n_subs; end $$;

-- ===== СВЕРКА: январь 100, февраль прежняя цена =====
select g.name, tariff_for(g.club_id, g.id, date '2027-01-01') as yanvar, tariff_for(g.club_id, g.id, date '2027-02-01') as fevral
from groups g
where lower(coalesce(g.location, '')) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) like 'ortachala%' or lower(g.name) like 'isani%' or lower(g.name) like 'ортачала%' or lower(g.name) like 'исани%'
order by g.name;
