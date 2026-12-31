-- Откат 0439: удаляет функции «Цены на период». Уже сохраненные цены и суммы абонементов остаются:
-- если они не нужны, до отката отмените периоды в приложении («Цены → Отменить цену на период»).
drop function if exists public.price_period_cancel(uuid[]);
drop function if exists public.price_period_set(uuid[], date, date, numeric);
drop function if exists public.price_period_preview(uuid[], date, date, numeric);
drop function if exists public.price_period_rows(uuid, uuid[], date, date);
drop function if exists public.price_period_check(uuid[], date, date, numeric);
