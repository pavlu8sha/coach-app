-- 0293: кнопка «Записаться» под сообщением бота «Открыта запись» и приглашением на дополнительную тренировку.
-- Было: под этими сообщениями только «Открыть приложение», записаться можно было лишь в приложении.
-- Стало: booking_family_notice для видов booking_open и booking_extra_invite (ref = занятие) кладет в строку очереди
-- кнопку «Записаться» с данными bs:<занятие>. Нажатие обрабатывает уже существующая запись из бота (0158, tg-bot
-- booking-logic.js): бот показывает цену и кнопки «Записать: <ребенок>» или «Встать в очередь: <ребенок>»; кто нажал,
-- какой ребенок и можно ли записать, по-прежнему решает база (booking_options_by_telegram, booking_signup_by_telegram).
-- Постановка в очередь не меняется: те же enqueue_notification / enqueue_direction_notification с детьми (страж 0176),
-- кнопка дописывается ровно в ту строку, которую поставил этот вызов: перед постановкой запоминаются id строк
-- получателя этого вида в текущей транзакции, после — кнопку получает только новая (замечание к PR #1115: два занятия
-- с одинаковым текстом не путаются).
-- Остальные виды (подтверждение, автозапись, отмена, первая волна) без кнопки, как раньше.
-- Определение из 0176 с точечной правкой. Условия: docs/BOT_BOOKING_BUTTON_ACCEPTANCE.md. Откат: db/ops/rollback-0293-booking-notice-button.sql.
begin;

CREATE OR REPLACE FUNCTION public.booking_family_notice(c uuid, direction text, nk text, ref uuid, pls uuid[], head text, tail text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record;
  prev uuid[];
  -- 0293: кнопка записи из бота только у сообщений об открытой записи на конкретное занятие
  btn jsonb := case when ref is not null and nk in ('booking_open', 'booking_extra_invite')
                    then jsonb_build_array(jsonb_build_array(jsonb_build_object('text', 'Записаться', 'data', 'bs:' || ref::text))) end;
begin
  if c is null or not booking_notify_enabled(c) or coalesce(cardinality(pls), 0) = 0 then return; end if;
  for r in select g.user_id, string_agg(pl.full_name, ', ' order by pl.full_name) as names, array_agg(pl.id order by pl.full_name) as pids
             from player_guardians g join players pl on pl.id = g.player_id
            where g.player_id = any(pls) and parent_access_ok(g.user_id, g.player_id)
            group by g.user_id loop
    if ref is not null and not booking_notice_once(nk, ref, r.user_id) then continue; end if;
    -- 0293: строки этого получателя и вида, уже поставленные в этой транзакции; новая строка будет не из них
    if btn is not null then
      select coalesce(array_agg(n.id), '{}') into prev from notifications n
       where n.user_id = r.user_id and n.kind = nk and n.created_at = now();
    end if;
    if direction is null then perform enqueue_notification(r.user_id, nk, head || r.names || tail, r.pids);
    else perform enqueue_direction_notification(r.user_id, direction, nk, head || r.names || tail, r.pids); end if;
    if btn is not null then
      update notifications n set buttons = btn
       where n.user_id = r.user_id and n.kind = nk and n.created_at = now() and not (n.id = any(prev))
         and n.text = head || r.names || tail and n.state = 'pending' and n.buttons is null;
    end if;
  end loop;
end $function$;

commit;
