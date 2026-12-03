-- Откат 0239: возвращает service_role права по умолчанию Supabase на camps и camp_applications.
-- Запускает только владелец в SQL Editor; данные не затрагиваются.
begin;
grant insert, update, delete, truncate, references, trigger on camps to service_role;
grant insert, update, delete, truncate, references, trigger on camp_applications to service_role;
commit;
