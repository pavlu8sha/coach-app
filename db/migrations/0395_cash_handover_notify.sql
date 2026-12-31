-- 0395: #719, уведомления о передаче наличных. Диме: «вам передали, подтвердите»; отправителю: «получение подтверждено/отклонено».
-- Условия: docs/acceptance/cash-handover-719-notify-2026-12-22.md (У1-У9). Выключатель club_settings 'cash.notify' (по умолчанию выключен).
-- Выключатель включается в приложении (Еще → Настройки клуба → Уведомления) через club_setting_write: ключ добавлен в список разрешённых.
-- Откат: db/ops/rollback-0395-cash-handover-notify.sql. Функции этапов 1-2б не меняются: сообщения ставит отложенный триггер на закрытых таблицах.

create or replace function owner_private.cash_notify_enabled(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select lower(btrim(s.value)) in ('on', 'true', '1', 'да')
                     from public.club_settings s where s.club_id = c and s.key = 'cash.notify' and s.scope = ''), false)
$$;

create or replace function owner_private.cash_notify_amt(x numeric) returns text
language sql immutable security definer set search_path = '' as $$
  select case when x = trunc(x) then trunc(x)::text else round(x, 2)::text end
$$;

create or replace function owner_private.cash_notify_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare sender text; recv text; decl numeric; conf numeric; n int; t text; r record; why text;
begin
  begin
    if not owner_private.cash_notify_enabled(new.club_id) then return null; end if;
    select coalesce(nullif(btrim(u.display_name), ''), 'администратор') into sender from public.users u where u.id = new.sender_id;
    select coalesce(sum(i.declared), 0), coalesce(sum(i.confirmed), 0), count(*) into decl, conf, n
      from owner_private.cash_handover_items i where i.handover_id = new.id;
    if tg_op = 'INSERT' then
      if new.status <> 'pending' then return null; end if;
      t := 'Новая передача наличных от ' || sender || ': ' || owner_private.cash_notify_amt(decl) || ' ₾ (платежей: ' || n || E').\n'
        || 'Подтвердите получение в приложении, раздел «Прием наличных».';
      for r in select c.user_id from owner_private.cash_receivers c where c.club_id = new.club_id and c.user_id is distinct from new.sender_id loop
        perform public.enqueue_notification(r.user_id, 'cash_handover_new', t);
      end loop;
    elsif old.status = 'pending' and new.status in ('confirmed', 'rejected') then
      select coalesce(nullif(btrim(u.display_name), ''), 'получатель') into recv from public.users u where u.id = new.decided_by;
      if new.status = 'confirmed' then
        t := 'Получение наличных подтверждено: ' || coalesce(recv, 'получатель') || ' принял(а) ' || owner_private.cash_notify_amt(conf) || ' ₾'
          || case when conf < decl then ' из ' || owner_private.cash_notify_amt(decl) || ' ₾' else '' end || '.';
      else
        why := nullif(btrim(coalesce(new.decision_comment, '')), '');
        t := 'Передача наличных на ' || owner_private.cash_notify_amt(decl) || ' ₾ отклонена: ' || coalesce(recv, 'получатель') || '.'
          || case when why is not null then E'\nКомментарий: ' || left(why, 200) else '' end;
      end if;
      perform public.enqueue_notification(new.sender_id, 'cash_handover_decided', t);
    end if;
  exception when others then
    null; -- уведомление не отменяет передачу и решение
  end;
  return null;
end $$;

drop trigger if exists cash_handover_notify_ins on owner_private.cash_handovers;
create constraint trigger cash_handover_notify_ins after insert on owner_private.cash_handovers
  deferrable initially deferred for each row execute function owner_private.cash_notify_event();
drop trigger if exists cash_handover_notify_upd on owner_private.cash_handovers;
create constraint trigger cash_handover_notify_upd after update of status on owner_private.cash_handovers
  deferrable initially deferred for each row when (old.status is distinct from new.status) execute function owner_private.cash_notify_event();

revoke all on function owner_private.cash_notify_enabled(uuid), owner_private.cash_notify_amt(numeric), owner_private.cash_notify_event()
  from public, anon, authenticated, service_role;

-- Разрешённые ключи настроек клуба (тело из 0385, добавлен cash.notify): club_setting_write принимает только их.
create or replace function public.club_setting_history_key(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_key in (
    'stats.lowPct','stats.highPct','groups.order','payments.nextMonthDay','ind.capIndividual',
    'ind.capGoalkeepers','extra.cap','equip.fullPrice','equip.discNeedOwn','equip.discNeedAll',
    'equip.discPct','equip.discRound','matches.champFee','matches.guestFee','matches.durationMin',
    'camps.notifySignup','admin_menu','equipment.required_text','parent_debt_enabled','points_start',
    'brand.color','cash.notify'
  ), false);
$$;
revoke all on function public.club_setting_history_key(text) from public, anon, authenticated, service_role;
