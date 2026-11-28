-- Откат 0234: удаляет функцию. Уже созданные ею взносы и matches.fee остаются; лишние взносы убираются кнопкой «Убрать» у игрока (если оплат нет).
drop function if exists public.match_fee_set_started(uuid, numeric);
