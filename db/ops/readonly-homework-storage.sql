-- Только чтение. Запускается в Supabase SQL Editor после применения 0398 и до «Показывать семьям».
-- Проверяет, что хранилище видео домашних заданий закрыто: оно не публичное и ни одна политика хранилища его не открывает.
-- Ожидаемо: bucket_private = true, а второй запрос не возвращает строк (любая строка: политика, которую надо разобрать).
select id, not public as bucket_private, file_size_limit, allowed_mime_types from storage.buckets where id = 'homework';

select policyname, cmd, roles, qual, with_check
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and (coalesce(qual, '') || coalesce(with_check, '') not like '%bucket_id%' or coalesce(qual, '') || coalesce(with_check, '') like '%homework%');
