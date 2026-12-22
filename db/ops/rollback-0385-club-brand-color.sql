-- Откат 0385: цвета клубов удаляются, приложение возвращается к стандартной теме. Журнал изменений остаётся.
begin;
drop function if exists public.club_brand_color();
-- Сначала ограничение, потом данные: после delete отложенные триггеры не дают менять таблицу.
alter table public.club_settings drop constraint if exists club_settings_brand_color;
delete from public.club_settings where key = 'brand.color';
create or replace function public.club_setting_history_key(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_key in (
    'stats.lowPct','stats.highPct','groups.order','payments.nextMonthDay','ind.capIndividual',
    'ind.capGoalkeepers','extra.cap','equip.fullPrice','equip.discNeedOwn','equip.discNeedAll',
    'equip.discPct','equip.discRound','matches.champFee','matches.guestFee','matches.durationMin',
    'camps.notifySignup','admin_menu','equipment.required_text','parent_debt_enabled','points_start'
  ), false);
$$;
commit;
