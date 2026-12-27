-- 0451 (#1236): тексты уведомлений и цена визита в клубе с другой валютой. Условия: docs/NEW_CLUB_FIXES_ACCEPTANCE.md, НК9 и НК11.
-- Требует 0384, 0423. Откат: db/ops/rollback-0451-new-club-fixes.sql. Данные и права не меняются.
-- Тела взяты из итоговых определений (0384, 0031, 0178, 0200 с правкой границы 0423). Изменены тексты, отказ без цены и search_path: он пустой, объекты названы со схемой.
set check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.notify_link_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare child text; grp text; c uuid;  -- 0384: клуб ребёнка
begin
  select pl.full_name, g.name, pl.club_id into child, grp, c from public.players pl left join public.groups g on g.id = pl.group_id where pl.id = new.player_id;
  if (tg_op = 'INSERT' and new.status = 'pending') or (tg_op = 'UPDATE' and old.status = 'rejected' and new.status = 'pending') then
    -- не чаще одного уведомления администратору по паре родитель–ребёнок в час
    if not exists (select 1 from public.link_notify_log l where l.user_id = new.user_id and l.player_id = new.player_id and l.notified_at > now() - interval '1 hour') then
      insert into public.link_notify_log (user_id, player_id, notified_at) values (new.user_id, new.player_id, now())
        on conflict (user_id, player_id) do update set notified_at = excluded.notified_at;
      if tg_op = 'INSERT' then
        perform public.enqueue_to_club_admins(c, 'link_request', 'Новый запрос на привязку ребёнка: ' || coalesce(child, '—') || coalesce(' (' || grp || ')', '') || E'.\nОткройте приложение: «Еще → Запросы».');
      else
        perform public.enqueue_to_club_admins(c, 'link_request', 'Повторный запрос на привязку ребёнка: ' || coalesce(child, '—') || E'.\nОткройте приложение: «Еще → Запросы».');
      end if;
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'approved' then
    perform public.enqueue_notification(new.user_id, 'link_decided', 'Запрос подтверждён: ' || coalesce(child, 'ребёнок') || E' привязан.\nОткройте приложение, чтобы увидеть баллы, расписание и оплату.');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'rejected' then
    perform public.enqueue_notification(new.user_id, 'link_decided', 'Запрос на привязку ребёнка (' || coalesce(child, '—') || E') отклонён.\nВопросы — администратору клуба.');
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.notify_data_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
      declare who text; c uuid;  -- 0384: клуб пользователя, без него клуб ребёнка
      begin
        if tg_op = 'INSERT' then
          select coalesce(u.display_name, 'без имени'),
                 coalesce(u.club_id, (select p.club_id from public.player_guardians pg join public.players p on p.id = pg.player_id where pg.user_id = u.id order by p.club_id limit 1))
            into who, c from public.users u where u.id = new.user_id;
          perform public.enqueue_to_club_admins(c, 'data_request', 'Запрос на удаление данных от ' || who || E'.\nОткройте приложение: «Еще → Запросы».');
        elsif old.status = 'open' and new.status = 'done' then
          perform public.enqueue_notification(new.user_id, 'data_request_done', 'Ваш запрос на удаление данных выполнен.');
        elsif old.status = 'open' and new.status = 'rejected' then
          perform public.enqueue_notification(new.user_id, 'data_request_done', 'Ваш запрос на удаление данных отклонён' || coalesce(': ' || new.note, '') || E'.\nВопросы — администратору клуба.');
        end if;
        return null;
      end $function$;

CREATE OR REPLACE FUNCTION public.notify_coach_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare grp text;
begin
  select name into grp from public.groups where id = new.group_id;
  perform public.enqueue_notification(new.user_id, 'coach_assigned', 'Вам назначена группа ' || coalesce(grp, '—') || E'.\nОткройте приложение: вкладки «Отметки», «Матчи» и «Группа».');
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.guest_visit_fee(c uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text; n numeric;
begin
  select nullif(trim(value), '') into v from public.club_settings where club_id = c and key = 'visit.fee';
  if v is null then
    -- 15 это цена в лари: клубу с другой валютой чужое число не подставляем
    if exists (select 1 from public.club_profile p where p.club_id = c and p.currency <> 'GEL') then raise exception 'visit price not set' using errcode = '22023'; end if;
    return 15;
  end if;
  begin
    n := replace(v, ',', '.')::numeric;
  exception when others then
    n := null;
  end;
  if n is null or n = 'NaN'::numeric or n < 0 or n > 10000000 then raise exception 'invalid setting visit.fee: %', v using errcode = '22023'; end if;
  return round(n, 2);
end $function$;

CREATE OR REPLACE FUNCTION public.own_visit_fee(c uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v text; n numeric;
begin
  select nullif(trim(value), '') into v from public.club_settings where club_id = c and key = 'own_visit.fee';
  if v is null then
    -- 20 это цена в лари: клубу с другой валютой чужое число не подставляем
    if exists (select 1 from public.club_profile p where p.club_id = c and p.currency <> 'GEL') then raise exception 'visit price not set' using errcode = '22023'; end if;
    return 20;
  end if;
  begin
    n := replace(v, ',', '.')::numeric;
  exception when others then
    n := null;
  end;
  if n is null or n = 'NaN'::numeric or n < 0 or n > 10000000 then raise exception 'invalid setting own_visit.fee: %', v using errcode = '22023'; end if;
  return round(n, 2);
end $function$;

reset check_function_bodies;
