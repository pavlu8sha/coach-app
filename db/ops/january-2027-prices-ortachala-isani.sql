-- Абонемент за январь 2027: 100 ₾ у групп Ortachala и Isani клуба Kickstart (решение Павла 22.12.2026). Красный парк и другие клубы не меняются.
-- Февраль и дальше возвращаются к прежней цене сами: цена января действует только в январе (valid_to = 2027-01-31).
-- Нужна примененная миграция 0361 (по club_profile.bot_username находится клуб Kickstart). Без нее запросы остановятся с ошибкой и ничего не изменят.
-- Порядок: 1) ПРЕДПРОСМОТР, три запроса только на чтение, проверить группы и список оплативших; 2) ПРИМЕНЕНИЕ, один do-блок, повторный запуск безопасен; 3) СВЕРКА.
-- ВАЖНО. Долг в «Должниках» и у родителей считается как цена группы минус внесенное за месяц, а не по сумме в строке абонемента.
--   Поэтому после применения долг за январь уменьшится у ВСЕХ игроков этих групп: внесено 65, долг станет 35; внесено 165, долга нет, 65 ₾ сверх цены.
--   Строки абонементов с оплатой скрипт не меняет, что делать с переплатой, решает Павел (колонка sverh_ceny).
-- Платеж за январь определяется как в debtors: payments.player_id и payments.pay_month (subscription_id при записи оплаты не заполняется).
-- Откат: delete from prices where kind = 'subscription' and valid_from = date '2027-01-01' and valid_to = date '2027-01-31' and amount = 100 and group_id in (группы из предпросмотра);
--   суммы строк абонементов вернуть по колонке amount_due из предпросмотра, сохраненного до применения.

-- ===== ПРЕДПРОСМОТР 1: какие группы попадут =====
select g.id, g.name, g.location, tariff_for(g.club_id, g.id, date '2027-01-01') as cena_yanvar_seychas, tariff_for(g.club_id, g.id, date '2027-02-01') as cena_fevral,
       (select count(*) from players p where p.group_id = g.id and p.status = 'active') as igrokov
from groups g
where (g.club_id = (select cp.club_id from club_profile cp where lower(cp.bot_username) = 'kicksapp') and (lower(btrim(coalesce(g.location, ''))) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) ~ '^(ortachala|isani|ортачала|исани)'))
order by g.name;

-- ===== ПРЕДПРОСМОТР 2: игроки, у которых за январь уже есть оплата или строка абонемента =====
select g.name as gruppa, p.full_name, s.amount_due, coalesce(pay.vneseno, 0) as vneseno,
       greatest(t.tarif - coalesce(pay.vneseno, 0), 0) as dolg_seychas, greatest(100 - coalesce(pay.vneseno, 0), 0) as dolg_posle, greatest(coalesce(pay.vneseno, 0) - 100, 0) as sverh_ceny,
       case when s.id is null then 'stroki abonementa net: menyaetsya tolko cena'
            when s.discount or s.written_off or s.closed_kind is not null then 'stroka ostaetsya: skidka ili zakrytie'
            when coalesce(pay.vneseno, 0) <> 0 then 'stroka ostaetsya: est oplata'
            when s.amount_due = 100 then 'uzhe 100'
            when s.amount_due <> t.tarif then 'stroka ostaetsya: summa ne po cene (ruchnaya)'
            else 'stroka obnovitsya do 100' end as resultat
from players p
left join subscriptions s on s.player_id = p.id and s.month = date '2027-01-01'
join groups g on g.id = coalesce(s.group_id, p.group_id)
cross join lateral (select tariff_for(g.club_id, g.id, date '2027-01-01') as tarif) t
left join lateral (select sum(pm.amount) as vneseno from payments pm where pm.player_id = p.id and pm.pay_month = date '2027-01-01') pay on true
where (g.club_id = (select cp.club_id from club_profile cp where lower(cp.bot_username) = 'kicksapp') and (lower(btrim(coalesce(g.location, ''))) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) ~ '^(ortachala|isani|ортачала|исани)'))
  and (s.id is not null or coalesce(pay.vneseno, 0) <> 0)
order by g.name, p.full_name;

-- ===== ПРЕДПРОСМОТР 3: свои цены этих групп с декабря (если цена с января уже есть, применение ее не меняет и не дублирует) =====
select g.name, pr.amount, pr.valid_from, pr.valid_to from prices pr join groups g on g.id = pr.group_id
where (g.club_id = (select cp.club_id from club_profile cp where lower(cp.bot_username) = 'kicksapp') and (lower(btrim(coalesce(g.location, ''))) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) ~ '^(ortachala|isani|ортачала|исани)')) and pr.kind = 'subscription' and pr.valid_from >= date '2026-12-01' order by g.name, pr.valid_from;

-- ===== ПРИМЕНЕНИЕ (один do-блок: сначала строки абонементов по старой цене, затем цена; в SQL Editor без begin/commit) =====
do $$ declare rg record; n_prices int := 0; n_subs int := 0; begin if (select count(*) from club_profile where lower(bot_username) = 'kicksapp') <> 1 then raise exception 'клуб Kickstart (club_profile.bot_username = kicksapp) не найден: ничего не изменено'; end if; update subscriptions s set amount_due = 100 from groups g, players p where p.id = s.player_id and g.id = coalesce(s.group_id, p.group_id) and s.month = date '2027-01-01' and (g.club_id = (select cp.club_id from club_profile cp where lower(cp.bot_username) = 'kicksapp') and (lower(btrim(coalesce(g.location, ''))) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) ~ '^(ortachala|isani|ортачала|исани)')) and not s.discount and not s.written_off and s.closed_kind is null and coalesce((select sum(pm.amount) from payments pm where pm.player_id = s.player_id and pm.pay_month = date '2027-01-01'), 0) = 0 and s.amount_due <> 100 and s.amount_due = tariff_for(g.club_id, g.id, date '2027-01-01'); get diagnostics n_subs = row_count; for rg in select gr.id, gr.club_id from groups gr where (gr.club_id = (select cp.club_id from club_profile cp where lower(cp.bot_username) = 'kicksapp') and (lower(btrim(coalesce(gr.location, ''))) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(gr.name) ~ '^(ortachala|isani|ортачала|исани)')) loop if not exists (select 1 from prices where kind = 'subscription' and group_id = rg.id and valid_from = date '2027-01-01') then insert into prices (club_id, group_id, kind, amount, valid_from, valid_to) values (rg.club_id, rg.id, 'subscription', 100, date '2027-01-01', date '2027-01-31'); n_prices := n_prices + 1; end if; end loop; raise notice 'cen dobavleno: %, strok abonementov obnovleno: %', n_prices, n_subs; end $$;

-- ===== СВЕРКА: январь 100, февраль прежняя цена; после нее повторить ПРЕДПРОСМОТР 2 =====
select g.name, tariff_for(g.club_id, g.id, date '2027-01-01') as yanvar, tariff_for(g.club_id, g.id, date '2027-02-01') as fevral
from groups g
where (g.club_id = (select cp.club_id from club_profile cp where lower(cp.bot_username) = 'kicksapp') and (lower(btrim(coalesce(g.location, ''))) in ('ortachala', 'ортачала', 'ორთაჭალა', 'isani', 'исани', 'ისანი') or lower(g.name) ~ '^(ortachala|isani|ортачала|исани)'))
order by g.name;
