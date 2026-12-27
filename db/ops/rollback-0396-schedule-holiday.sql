-- Откат 0396. Удаляет функции и колонку holiday. Уже поставленные отмены остаются как обычные отмены дня.
-- Если применена 0435, сначала db/ops/rollback-0435-schedule-holiday-manual-resume.sql: иначе изменение тренировки на день перестанет сохраняться.
drop function if exists schedule_holiday_preview(uuid[], date, date, text);
drop function if exists schedule_holiday_set(uuid[], date, date, text, boolean);
drop function if exists schedule_holiday_clear(uuid[], date, date, boolean);
drop function if exists sdc_holiday_slots(uuid[], date, date);
drop function if exists sdc_holiday_check(uuid[], date, date, boolean);
drop function if exists sdc_holiday_resume(uuid, date);
drop function if exists sdc_holiday_line(text, date, date, date);
drop function if exists sdc_holiday_head(text);
-- Если отмены тоже не нужны, до отката снимите каникулы в приложении («Снять каникулы»): после удаления колонки их придется возвращать по одному дню.
alter table schedule_day_changes drop column if exists holiday;
