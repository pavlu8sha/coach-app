-- 0385 (#1236, цвет клуба): свой цвет приложения у каждого клуба. Условия: docs/CLUB_THEME_ACCEPTANCE.md (Ц11, Ц13–Ц15).
-- Хранение: club_settings, ключ brand.color, общий scope. Записи нет — стандартная тема (Kickstart ничего не получает и не меняет).
-- Запись существующей club_setting_write (0321): только администратор своего клуба, клуб из сессии, журнал изменений.
-- Чтение club_brand_color(): тренеры, родители и дети таблицу club_settings не читают, им отдаётся только цвет своего клуба.
-- Откат: db/ops/rollback-0385-club-brand-color.sql.
begin;

alter table public.club_settings drop constraint if exists club_settings_brand_color;
alter table public.club_settings add constraint club_settings_brand_color
  check (key <> 'brand.color' or (scope = '' and value is not null and value ~ '^#[0-9a-f]{6}$'));

-- Тело из 0321 (других определений нет), добавлен brand.color.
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

create or replace function public.club_brand_color() returns text
language sql stable security definer set search_path = '' as $$
  select s.value from public.club_settings s
  where s.club_id = public.club_event_current_club() and s.key = 'brand.color' and s.scope = '';
$$;
revoke all on function public.club_brand_color() from public, anon, service_role;
grant execute on function public.club_brand_color() to authenticated;

commit;
