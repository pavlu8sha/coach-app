-- Создание турнира с копией состава падало с «column reference "amount" is ambiguous»: переменная event_create и колонка
-- tournament_fees.amount назывались одинаково (так с 0051, повторено в 0195 и 0377). Переменная переименована в due,
-- остальное тело = 0377. Как и задумано: копируется список игроков, взнос каждому = взнос нового турнира; оплаты,
-- отметки об оплате и скидки старого турнира не переносятся. Подпись функции и права прежние, данные не меняются.
-- Условия: docs/acceptance/event-create-copy-roster.md. Откат: db/ops/rollback-0470-event-create-copy-roster.sql.
CREATE OR REPLACE FUNCTION public.event_create(k text, tm text, nm text, d date, fee numeric, copy_from uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare club uuid; tid uuid; due numeric(10,2) := 0;
begin
  perform public.assert_my_club(public.club_of_tournament(copy_from));  -- 0377: строка своего клуба
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if k not in ('championship', 'festival', 'cup') then raise exception 'invalid kind'; end if;
  if nullif(trim(tm), '') is null then raise exception 'team required'; end if;
  club := public.my_club();  -- 0377: турнир в клубе администратора, не по имени группы и не в первом клубе базы
  if club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if fee is not null then
    if fee < 0 then raise exception 'invalid fee'; end if;
    due := fee;
  end if;
  insert into tournaments (club_id, team, kind, name, fee, starts_on)
    values (club, trim(tm), k, nullif(trim(nm), ''), due, d) returning id into tid;
  if copy_from is not null then
    insert into tournament_fees (tournament_id, player_id, amount)
      select tid, f.player_id, due from tournament_fees f where f.tournament_id = copy_from
      on conflict do nothing;
  end if;
  return tid;
end $function$;
revoke execute on function public.event_create(text, text, text, date, numeric, uuid) from public, anon;
grant execute on function public.event_create(text, text, text, date, numeric, uuid) to authenticated;
