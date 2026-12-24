-- Только чтение. Запускается в Supabase SQL Editor после применения 0398 и до «Показывать семьям».
-- Проверяет, что хранилище видео домашних заданий закрыто: оно не публичное и ни одна политика хранилища его не открывает.
-- Ожидаемо: bucket_private = true, а второй запрос не возвращает строк (любая строка: политика, которую надо разобрать).
select id, not public as bucket_private, file_size_limit, allowed_mime_types from storage.buckets where id = 'homework';

select policyname, cmd, roles, qual, with_check
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and (coalesce(qual, '') || coalesce(with_check, '') not like '%bucket_id%' or coalesce(qual, '') || coalesce(with_check, '') like '%homework%');

-- Сколько занято по разделам хранилища и сколько ещё можно занять видео (пределы: 700 000 000 байт на видео, 1 000 000 000 байт на весь проект).
-- Бесплатный объём общий на организацию: если в ней есть другие проекты с файлами, прибавьте их и уменьшите max_all в homework_storage_free.
select bucket_id, count(*) as files, pg_size_pretty(sum((metadata ->> 'size')::bigint)) as size from storage.objects group by bucket_id order by bucket_id;
select pg_size_pretty(public.homework_storage_free()) as homework_free;
