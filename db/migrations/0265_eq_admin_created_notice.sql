-- 0265 (#652): сообщение родителю «заказ оформлен клубом» при создании заказа администратором. Условия: docs/acceptance/eq-652-admin-created-notice-2026-12-10.md.
-- Новое (существующие функции, таблицы и права не меняются):
--  * eq_notify_parent_created(): функция отложенного триггера; вызывает eq_notify_parent_send (0260): адресаты, согласие, автор исключён, выключатель equipment.notify_parent, сбой перехватывается;
--  * отложенный constraint-триггер equipment_admin_created_notice на вставку equipment_orders: срабатывает при фиксации транзакции, когда строки заказа уже записаны (поэтому в тексте есть состав).
-- Условие срабатывания: source = 'admin' и created_by не пусто (вставки из SQL Editor и импорт, у которых автора нет, не сообщаются). Заказы родителя и импорт пропускаются (source).
-- Реальные сообщения идут сразу после применения: выключатель equipment.notify_parent уже включён Павлом (06.12).
-- Функция SECURITY DEFINER, search_path = '' (пусто), все объекты public.*, у функции нет прав ни у одной роли. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторный запуск безопасен.

create or replace function public.eq_notify_parent_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.eq_notify_parent_send(new.id, 'оформлен клубом', new.created_by, true);
  return null;
exception when others then
  raise warning 'eq_notify_parent_created: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.eq_notify_parent_created() from public, anon, authenticated, service_role;

drop trigger if exists equipment_admin_created_notice on public.equipment_orders;
create constraint trigger equipment_admin_created_notice after insert on public.equipment_orders
  deferrable initially deferred for each row
  when (new.source = 'admin' and new.created_by is not null and new.player_id is not null)
  execute function public.eq_notify_parent_created();
