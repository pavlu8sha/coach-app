-- Откат 0440. Пропуски каникул остаются и продолжают действовать; если они не нужны, до отката снимите каникулы в приложении.
-- После удаления колонки их уже не отличить от занятий, удаленных вручную.
drop function if exists public.ind_holiday_clear(date, date);
drop function if exists public.ind_holiday_set(date, date, text, boolean);
drop function if exists public.ind_holiday_preview(date, date);
drop function if exists public.ind_holiday_rows(uuid, date, date);
drop function if exists public.ind_holiday_check(date, date);
alter table public.individual_skips drop column if exists holiday;
