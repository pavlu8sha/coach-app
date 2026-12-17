-- #556: only removes the read-only preview; no operational data is changed.
begin;
drop function if exists public.booking_weekend_preview();
commit;
