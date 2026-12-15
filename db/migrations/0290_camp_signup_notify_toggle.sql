-- 0290 (#644): отдельный выключатель уведомлений администраторам о новой записи родителя на сбор.
-- Общий camps.notify остаётся для отмен, гостевых заявок и решений по ним, документов и рассылок.
-- Новый ключ camps.notifySignup по умолчанию выключен; принимает те же значения, что и camp_notify_enabled:
-- on, true, 1, да без учёта регистра и пробелов по краям. Включение в production в этом PR не выполняется.
-- Условия приёмки: docs/acceptance/camp-notify-toggle-644-2026-12-15.md.

create or replace function camp_signup_notify_enabled(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select lower(trim(value)) in ('on', 'true', '1', 'да') from club_settings where club_id = c and key = 'camps.notifySignup' and scope = '' limit 1), false)
$$;

-- Запись и отмена: новая запись родителя проверяет camps.notifySignup, отмена — общий camps.notify.
-- Остальное тело и ограничения повторяют 0167: ошибка уведомления не отменяет действие, не больше трёх сообщений
-- каждого вида на одну запись за сутки.
create or replace function camp_notify_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare c camps; child text; who text; signup boolean;
begin
  if new.note not in ('parent', 'parent-cancel') then return null; end if;
  begin
    select * into c from camps where id = new.camp_id;
    signup := new.note = 'parent' and new.to_status = 'registered' and new.from_status is distinct from 'registered';
    if signup then
      if not camp_signup_notify_enabled(c.club_id) then return null; end if;
    elsif new.note = 'parent-cancel' and new.to_status = 'cancelled' then
      if not camp_notify_enabled(c.club_id) then return null; end if;
    else
      return null;
    end if;
    if (select count(*) from camp_participant_events e where e.participant_id = new.participant_id and e.note = new.note
          and e.to_status = new.to_status and e.from_status is distinct from e.to_status and e.at > new.at - interval '1 day') > 3 then
      return null;
    end if;
    select camp_notify_name(coalesce(pl.full_name, cp.guest_name)) into child
      from camp_participants cp left join players pl on pl.id = cp.player_id where cp.id = new.participant_id;
    select camp_notify_name(display_name) into who from users where id = new.actor_id;
    if signup then
      perform camp_enqueue_admins('camp_signup', 'Новая запись на сбор «' || c.name || '»: ' || coalesce(child, '—') || E'.\nЗаписал родитель: ' || coalesce(who, '—')
        || E'.\nОткройте приложение, раздел «Сборы».', new.actor_id);
    elsif new.note = 'parent-cancel' and new.to_status = 'cancelled' then
      perform camp_enqueue_admins('camp_cancel', 'Отмена записи на сбор «' || c.name || '»: ' || coalesce(child, '—') || E'.\nОтменил: ' || coalesce(who, '—')
        || ', ' || to_char(new.at at time zone 'Asia/Tbilisi', 'DD.MM.YYYY HH24:MI')
        || E'.\nВнесено: ' || trim(to_char(coalesce(new.paid, 0), 'FM999999990.00')) || ' ₾'
        || case when coalesce(new.paid, 0) > 0 then E'.\nНужно определить возврат по условиям отмены.' else E'.\nПлатежей нет, возврат не требуется.' end, new.actor_id);
    end if;
  exception when others then
    raise warning 'camp_notify_event: %', sqlerrm;
  end;
  return null;
end $$;

revoke execute on function camp_signup_notify_enabled(uuid) from public, anon, authenticated;
