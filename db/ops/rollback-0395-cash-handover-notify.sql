-- Откат 0395: убирает триггеры и функции уведомлений о передаче наличных. Настройка club_settings 'cash.notify' остаётся (безвредна).
drop trigger if exists cash_handover_notify_ins on owner_private.cash_handovers;
drop trigger if exists cash_handover_notify_upd on owner_private.cash_handovers;
drop function if exists owner_private.cash_notify_event();
drop function if exists owner_private.cash_notify_amt(numeric);
drop function if exists owner_private.cash_notify_enabled(uuid);
create or replace function public.club_setting_history_key(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_key in (
    'stats.lowPct','stats.highPct','groups.order','payments.nextMonthDay','ind.capIndividual',
    'ind.capGoalkeepers','extra.cap','equip.fullPrice','equip.discNeedOwn','equip.discNeedAll',
    'equip.discPct','equip.discRound','matches.champFee','matches.guestFee','matches.durationMin',
    'camps.notifySignup','admin_menu','equipment.required_text','parent_debt_enabled','points_start',
    'brand.color'
  ), false);
$$;
revoke all on function public.club_setting_history_key(text) from public, anon, authenticated, service_role;
