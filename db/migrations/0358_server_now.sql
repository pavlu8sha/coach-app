-- 0358 (#887): текущее время сервера для экранов, где решение «матч уже начался» должно совпадать с сервером.
-- match_rsvp_update и match_fee_set_started сравнивают starts_at с clock_timestamp() базы; экран раньше брал
-- часы устройства и при неверных часах телефона показывал не ту форму.
-- Без begin/commit, чтобы тест мог применить файл на базе с привилегиями по умолчанию Supabase.
-- Функция ничего не читает и не меняет, security invoker; вызывать может только вошедший пользователь.
create or replace function public.server_now()
returns timestamptz
language sql volatile security invoker set search_path = '' as $$
  select pg_catalog.clock_timestamp();
$$;

revoke execute on function public.server_now() from public, anon, authenticated, service_role;
grant execute on function public.server_now() to authenticated;
