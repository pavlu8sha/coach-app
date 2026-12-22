-- Откат 0396. Отмены, уже поставленные каникулами, остаются как обычные отмены дня (holiday сбрасывается колонкой ниже не удаляется ради их сохранности).
drop function if exists schedule_holiday_preview(uuid[], date, date, text);
drop function if exists schedule_holiday_set(uuid[], date, date, text, boolean);
drop function if exists schedule_holiday_clear(uuid[], date, date, boolean);
drop function if exists sdc_holiday_slots(uuid[], date, date);
drop function if exists sdc_holiday_check(uuid[], date, date, boolean);
drop function if exists sdc_holiday_resume(uuid, date);
drop function if exists sdc_holiday_line(text, date, date, date);
drop function if exists sdc_holiday_head(text);
-- Чтобы снять сами отмены: update-запросов нет, снимайте их кнопкой «Сбросить» в «На один день» или удалите вручную строки с holiday = true до удаления колонки.
alter table schedule_day_changes drop column if exists holiday;
