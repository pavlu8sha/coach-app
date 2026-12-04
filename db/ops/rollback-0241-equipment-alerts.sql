-- Откат 0241: убрать оповещения о заказах экипировки и экран «К пошиву».
-- ПЕРЕД откатом снять расписание сводки отдельной командой: select cron.unschedule('eq-digest');
-- Данные: заказы, строки и журнал событий остаются; отметки «передано в пошив» и история передач удаляются вместе с таблицей и колонкой.
-- Настройки club_settings 'equipment.digest' и 'equipment.notify_each' откатом не трогаются (без функций они ничего не делают).
-- Расширенный список видов событий equipment_order_events оставлен (журнал только добавляется, в нём могут быть события передач).
-- Все имена квалифицированы схемой public: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
drop trigger if exists equipment_orders_notify_each on public.equipment_orders;
drop trigger if exists equipment_lines_sewing_reset on public.equipment_order_lines;
drop function if exists public.eq_digest_run();
drop function if exists public.eq_sewing_summary();
drop function if exists public.eq_sewing_mark(uuid[], uuid);
drop function if exists public.eq_sewing_unmark(uuid);
drop function if exists public.eq_digest_enabled(uuid);
drop function if exists public.eq_notify_each_enabled(uuid);
drop function if exists public.eq_notify_each_order();
drop function if exists public.eq_sewing_lines_reset();
drop index if exists public.equipment_order_lines_sewing_idx;
alter table public.equipment_order_lines drop column if exists sewing_batch_id;
drop table if exists public.equipment_sewing_batches;
alter table public.equipment_orders drop column if exists digest_sent_at;
commit;
