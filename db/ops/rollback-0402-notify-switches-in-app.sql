-- Откат 0402: список разрешённых ключей возвращается к телу 0395. Значения в club_settings остаются (уведомления продолжают работать).
create or replace function public.club_setting_history_key(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_key in (
    'stats.lowPct','stats.highPct','groups.order','payments.nextMonthDay','ind.capIndividual',
    'ind.capGoalkeepers','extra.cap','equip.fullPrice','equip.discNeedOwn','equip.discNeedAll',
    'equip.discPct','equip.discRound','matches.champFee','matches.guestFee','matches.durationMin',
    'camps.notifySignup','admin_menu','equipment.required_text','parent_debt_enabled','points_start',
    'brand.color','cash.notify'
  ), false);
$$;
revoke all on function public.club_setting_history_key(text) from public, anon, authenticated, service_role;
