-- Второй клуб: создание и первый администратор (#1236, docs/SECOND_CLUB_LAUNCH_RUNBOOK.md).
-- Выполнять в Supabase → SQL Editor ПО ОДНОМУ ШАГУ (выделить шаг и Run). Нужны миграции по 0387 включительно.
-- Вместо слов в кавычках-«ёлочках» впишите свои значения: с невписанными значениями шаг ничего не создаёт и даёт ошибку.
-- Код приглашения: 3–40 знаков, строчные латинские буквы, цифры и «-».

-- Шаг 1. Только чтение: какие клубы уже есть. До создания должна быть одна строка: Kickstart, бот kicksapp.
select c.name, p.title, p.bot_username, p.invite_code,
       (select count(*) from public.users u where u.club_id = c.id) as people,
       (select count(*) from public.users u where u.club_id is null) as people_without_club
  from public.clubs c left join public.club_profile p on p.club_id = c.id order by c.created_at;

-- Шаг 2. Создать клуб. Ответ: ссылка-приглашение, её получают все люди нового клуба.
select * from public.club_create('«Название клуба»', '«Короткое название»', '«имя_общего_бота»', '«код»');

-- Шаг 3 (необязательный: с миграции 0421 группы создаёт сам владелец в приложении). По одной строке на группу (название, площадка).
select public.club_group_add('«код»', '«U8»', '«Площадка»');

-- Шаг 4. Первый администратор сам открывает ссылку-приглашение из шага 2 и входит в приложение. Затем только чтение: кто вошёл.
select u.telegram_id, u.display_name, u.is_admin, u.created_at
  from public.users u join public.club_profile p on p.club_id = u.club_id
 where p.invite_code = '«код»' order by u.created_at desc;

-- Шаг 5. Права администратора (с 0421 первый администратор становится и владельцем клуба): telegram_id (число) из шага 4 вместо 0. Затем он закрывает и снова открывает приложение.
select * from public.club_admin_grant('«код»', 0);
