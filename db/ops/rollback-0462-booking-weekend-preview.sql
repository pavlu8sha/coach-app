-- Откат 0462 (предпросмотр мест на выходных). Сначала вернуть веб без предпросмотра. Данные не меняются.
drop function if exists public.booking_weekend_preview(uuid);
