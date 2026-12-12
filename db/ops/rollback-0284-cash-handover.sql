-- Откат 0284 (#719): стирает передачи, позиции и назначения ответственных. Перед откатом выгрузить таблицы owner_private.cash_*.
drop function if exists public.cash_handover_assign(text, uuid, uuid, text);
drop function if exists public.cash_handover_owner_overview(text);
drop function if exists public.cash_handover_decide(uuid, boolean, jsonb, text);
drop function if exists public.cash_handover_list(text);
drop function if exists public.cash_handover_cancel(uuid);
drop function if exists public.cash_handover_create(jsonb, text, uuid);
drop function if exists public.cash_handover_my_balance();
drop function if exists public.cash_handover_role();
drop function if exists owner_private.cash_handover_json(owner_private.cash_handovers);
drop function if exists owner_private.cash_is_owner();
drop function if exists owner_private.cash_admin_club();
drop function if exists owner_private.cash_state(uuid);
drop function if exists owner_private.cash_sources(uuid);
drop table if exists owner_private.cash_handover_items;
drop table if exists owner_private.cash_handovers;
drop table if exists owner_private.cash_holder_assignments;
drop function if exists owner_private.cash_history_guard();
