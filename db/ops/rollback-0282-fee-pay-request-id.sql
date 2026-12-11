-- Откат 0282 (#877): убрать match_pay_req, event_pay_req, fee_pay_request_run и таблицу ключей fee_pay_requests.
-- Платежи не трогаются: все платежи записаны прежними match_pay / event_pay в match_payments / tournament_payments.
-- Перед откатом вернуть экраны «Взносы» и «Касса» на match_pay / event_pay (иначе оплата там перестанет работать). Применять вручную, только по слову Павла.
begin;
drop function if exists public.match_pay_req(uuid, uuid, uuid[], numeric, date, text, text);
drop function if exists public.event_pay_req(uuid, uuid, uuid[], numeric, date, text, text);
drop function if exists public.fee_pay_request_run(uuid, text, uuid, uuid[], numeric, date, text, text);
drop table if exists public.fee_pay_requests;
commit;
