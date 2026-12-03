-- 0239 (Issue #602, находка 3 приёмки): у service_role не должно быть записи в camps и camp_applications.
-- Условия приёмки: docs/CAMP_SELF_SIGNUP_ACCEPTANCE.md (87-90). Supabase по умолчанию выдаёт service_role все права на новые таблицы;
-- 0161 (camp_applications) и 0191 (camps) отзывали права у public, anon, authenticated, но не у service_role. Сборы и заявки меняют
-- только функции (security definer), Edge Functions их не пишут, поэтому прямая запись service_role не нужна.
-- Только отзыв прав: данные не меняются, повторный запуск безопасен. Без begin/commit: три независимых отзыва, тест вызывает файл внутри своей транзакции. Откат: db/ops/rollback-0239-camp-service-role-privileges.sql.
revoke insert, update, delete, truncate, references, trigger on camps from service_role;
revoke insert, update, delete, truncate, references, trigger on camp_applications from service_role;
grant select on camps, camp_applications to service_role;
