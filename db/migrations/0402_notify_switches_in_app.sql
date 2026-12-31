-- 0402: все уведомления клуба включаются переключателем в приложении (Еще → Настройки клуба → Уведомления), без SQL-скриптов.
-- Правило Павла 22.12.2026. Условия: docs/acceptance/notify-switches-2026-12-22.md (Н1-Н7).
-- Меняется только список ключей, которые принимает club_setting_write: добавлены camps.notify, booking.notify, schedule.notify,
-- equipment.digest, equipment.notify_each, equipment.notify_parent. Значения в club_settings миграция не трогает: что включено, остаётся включённым.
-- Тело из 0395 (там уже есть brand.color и cash.notify). Применять после 0395. Откат: db/ops/rollback-0402-notify-switches-in-app.sql.
create or replace function public.club_setting_history_key(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_key in (
    'stats.lowPct','stats.highPct','groups.order','payments.nextMonthDay','ind.capIndividual',
    'ind.capGoalkeepers','extra.cap','equip.fullPrice','equip.discNeedOwn','equip.discNeedAll',
    'equip.discPct','equip.discRound','matches.champFee','matches.guestFee','matches.durationMin',
    'camps.notifySignup','admin_menu','equipment.required_text','parent_debt_enabled','points_start',
    'brand.color','cash.notify',
    'camps.notify','booking.notify','schedule.notify','equipment.digest','equipment.notify_each','equipment.notify_parent'
  ), false);
$$;
revoke all on function public.club_setting_history_key(text) from public, anon, authenticated, service_role;
