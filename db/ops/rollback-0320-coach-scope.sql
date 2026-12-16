-- После отката клиента. Ограничения журнала остаются включенными, выбор семьи сохраняется.
-- Старому клиенту контакты недоступны. Для возврата экрана повторить GRANT из конца 0320.
begin;
revoke execute on function public.coach_squad(uuid,uuid),public.coach_emergency(uuid,uuid),
  public.emergency_choice(uuid,boolean) from authenticated;
commit;
