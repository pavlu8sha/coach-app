-- #1008: заполнение groups.has_subscription после миграции 0349. Запускать вручную, после предпросмотра
-- db/ops/readonly-group-has-subscription-1008.sql. Меняет только пустой признак; заданный вручную не трогает.
-- Правила те же, что сейчас по названию, поэтому должники и абонементы не меняются:
--   «Индивидуальные / Вратарские» — абонемента нет; название не начинается с «индивидуальн» — абонемент есть;
--   остальные группы с названием на «индивидуальн» остаются пустыми: их решают вручную.
-- Откат: update public.groups set has_subscription = null where id in (<id из вывода>);
begin;
update public.groups set has_subscription = false
 where has_subscription is null and lower(btrim(name)) = 'индивидуальные / вратарские';
update public.groups set has_subscription = true
 where has_subscription is null and lower(btrim(name)) !~ '^индивидуальн';
select id, name, has_subscription from public.groups order by has_subscription nulls first, name;
commit;
