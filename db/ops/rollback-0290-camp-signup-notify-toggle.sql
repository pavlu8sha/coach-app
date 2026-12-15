-- Откат 0290 (#644): вернуть camp_notify_event() к общему выключателю camps.notify из 0167
-- и удалить helper camps.notifySignup. Значения club_settings не удаляются: после отката они просто не читаются.
-- НЕ ЗАПУСКАТЬ в production без отдельного решения владельца.
begin;

create or replace function camp_notify_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare c camps; child text; who text;
begin
  if new.note not in ('parent', 'parent-cancel') then return null; end if;
  begin
    select * into c from camps where id = new.camp_id;
    if not camp_notify_enabled(c.club_id) then return null; end if;
    if (select count(*) from camp_participant_events e where e.participant_id = new.participant_id and e.note = new.note
          and e.to_status = new.to_status and e.from_status is distinct from e.to_status and e.at > new.at - interval '1 day') > 3 then
      return null;
    end if;
    select camp_notify_name(coalesce(pl.full_name, cp.guest_name)) into child
      from camp_participants cp left join players pl on pl.id = cp.player_id where cp.id = new.participant_id;
    select camp_notify_name(display_name) into who from users where id = new.actor_id;
    if new.note = 'parent' and new.to_status = 'registered' and new.from_status is distinct from 'registered' then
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

drop function if exists camp_signup_notify_enabled(uuid);

commit;
