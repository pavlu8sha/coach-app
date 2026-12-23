-- Откат 0444 (#1356). Данные не затрагиваются; карточка «За месяц абонемента» работает как раньше, без разбивки по группам.
drop function if exists public.owner_income_subscription_groups(date);
