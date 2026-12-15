-- 0294 (#644): отдельный выключатель уведомлений администраторам о новой записи родителя на сбор.
-- Общий camps.notify остаётся для отмен, гостевых заявок и решений по ним, документов и рассылок.
-- Новый ключ camps.notifySignup при отсутствии наследует camps.notify; принимает те же значения:
-- on, true, 1, да без учёта регистра и пробелов по краям. Включение в production в этом PR не выполняется.
-- Условия приёмки: docs/acceptance/camp-notify-toggle-644-2026-12-15.md.

create or replace function camp_signup_notify_enabled(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select coalesce(lower(trim(s.value)) in ('on', 'true', '1', 'да'), false)
    from public.club_settings s where s.club_id = c and s.key = 'camps.notifySignup' and s.scope = ''
  ), public.camp_notify_enabled(c))
$$;

-- Административный сигнал: не адресное сообщение родителю. В существующей очереди остается персональный opt-out.
-- Нельзя передать произвольный вид уведомления или ID получателя; вызвать может только владелец/триггер.
create or replace function public.camp_enqueue_signup_admins(c uuid, t text, actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare recipient uuid; single_club boolean;
begin
  if not exists (select 1 from public.clubs x where x.id = c) then return; end if;
  select count(*) = 1 into single_club from public.clubs;
  for recipient in
    select u.id from public.users u where u.is_admin and u.id is distinct from actor
      and (u.club_id = c or (u.club_id is null and single_club))
      and not exists (select 1 from public.location_admins la where la.user_id = u.id)
  loop
    perform public.enqueue_notification(recipient, 'camp_signup', t);
  end loop;
end $$;
revoke all on function public.camp_enqueue_signup_admins(uuid,text,uuid) from public, anon, authenticated, service_role;

-- Запись и отмена: новая запись родителя проверяет camps.notifySignup, отмена — общий camps.notify.
-- Остальное тело и ограничения повторяют 0167: ошибка уведомления не отменяет действие, не больше трёх сообщений
-- каждого вида на одну запись за сутки.
create or replace function public.camp_notify_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.camps; child text; who text; signup boolean;
begin
  if new.note not in ('parent', 'parent-cancel') then return null; end if;
  begin
    select * into c from public.camps where id = new.camp_id;
    signup := new.note = 'parent' and new.to_status = 'registered' and new.from_status is distinct from 'registered';
    if signup then
      if not public.camp_signup_notify_enabled(c.club_id) then return null; end if;
    elsif new.note = 'parent-cancel' and new.to_status = 'cancelled' then
      if not public.camp_notify_enabled(c.club_id) then return null; end if;
    else
      return null;
    end if;
    if (select count(*) from public.camp_participant_events e where e.participant_id = new.participant_id and e.note = new.note
          and e.to_status = new.to_status and e.from_status is distinct from e.to_status and e.at > new.at - interval '1 day') > 3 then
      return null;
    end if;
    select public.camp_notify_name(coalesce(pl.full_name, cp.guest_name)) into child
      from public.camp_participants cp left join public.players pl on pl.id = cp.player_id where cp.id = new.participant_id;
    select public.camp_notify_name(display_name) into who from public.users where id = new.actor_id;
    if signup then
      perform public.camp_enqueue_signup_admins(c.club_id, 'Новая запись на сбор «' || c.name || '»: ' || coalesce(child, '—') || E'.\nЗаписал родитель: ' || coalesce(who, '—')
        || E'.\nОткройте приложение, раздел «Сборы».', new.actor_id);
    elsif new.note = 'parent-cancel' and new.to_status = 'cancelled' then
      perform public.camp_enqueue_admins('camp_cancel', 'Отмена записи на сбор «' || c.name || '»: ' || coalesce(child, '—') || E'.\nОтменил: ' || coalesce(who, '—')
        || ', ' || to_char(new.at at time zone 'Asia/Tbilisi', 'DD.MM.YYYY HH24:MI')
        || E'.\nВнесено: ' || trim(to_char(coalesce(new.paid, 0), 'FM999999990.00')) || ' ₾'
        || case when coalesce(new.paid, 0) > 0 then E'.\nНужно определить возврат по условиям отмены.' else E'.\nПлатежей нет, возврат не требуется.' end, new.actor_id);
    end if;
  exception when others then
    raise warning 'camp_notify_event: %', sqlerrm;
  end;
  return null;
end $$;

revoke execute on function camp_signup_notify_enabled(uuid) from public, anon, authenticated, service_role;
