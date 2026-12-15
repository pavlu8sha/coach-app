-- #1006: откат только нового read-only RPC; данные остаются без изменений.
drop function if exists public.parent_calendar_additions(uuid,date,date);
