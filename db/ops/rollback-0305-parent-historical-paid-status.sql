-- Rollback only the additional read projection. No financial data changes.
begin;
drop function if exists public.parent_dues_with_payment_status();
commit;
