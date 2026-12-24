-- Откат 0442 (#1322). Отмены взносов матча и события продолжают записывать способ и работают на пустом search_path: это исправление, откатывать его не нужно.
-- Уже исправленные способы и записи журнала остаются. Правка абонементов (0410) работает как раньше.
begin;
drop function if exists public.payment_method_change(text, uuid, text, text);
drop function if exists public.payment_method_source(text, uuid);
drop trigger if exists camp_payments_reversal_method on public.camp_payments;
drop trigger if exists match_payments_reversal_method on public.match_payments;
drop trigger if exists tournament_payments_reversal_method on public.tournament_payments;
drop trigger if exists service_payments_reversal_method on public.service_payments;
drop function if exists public.payment_reversal_method_guard();
drop trigger if exists camp_payments_history_audit on public.camp_payments;
create or replace trigger camp_payments_immutable before update or delete on public.camp_payments for each row execute function public.camp_history_guard();
drop function if exists public.camp_payments_history_guard();
commit;
