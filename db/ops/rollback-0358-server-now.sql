-- Откат 0358 (#887): убирает server_now(). Данные не меняются.
-- Веб без функции считает «матч начался» по часам устройства, как до 0358 (lib/serverClock.ts).
begin;

drop function if exists public.server_now();

commit;
