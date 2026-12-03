-- 0236 (#889): идемпотентный повторный revoke_consent на новой модели согласий.
-- Номер 0235 зарезервирован запланированной миграцией #895, поэтому берём следующий свободный.
-- Решение владельца: https://github.com/pavlu8sha/coach-app/issues/889#issuecomment-7276472110
--
-- Контракт:
--  * первый реальный отзыв data_processing фиксирует событие/аудит и удаляет link_requests,
--    существовавшие на момент отзыва;
--  * повторный вызов при уже отозванном согласии — безопасный no-op;
--  * повтор не создаёт события согласия и записи audit_log;
--  * повтор не удаляет link_request, созданный после первого отзыва;
--  * запросы других родителей того же ребёнка не затрагиваются;
--  * вызов без действующего data_processing — no-op (changed=false), запросы не удаляются.
--
-- Идемпотентность определяется фактическим изменением состояния внутри
-- revoke_parent_consent (блокировка строки parental_consents), а не наличием
-- player_guardians. Поэтому конкурентные повторные вызовы сериализуются:
-- changed = true получает только транзакция, которая реально отозвала согласие.
-- Старая модель сохраняет прежнее поведение, включая ошибку при повторе.

begin;

create or replace function public.revoke_consent(p uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); changed boolean := false;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if public.consent_new_model_for(me, p) then
    if not exists (select 1 from public.player_guardians where player_id = p and user_id = me) then
      raise exception 'link not found';
    end if;
    changed := coalesce((public.revoke_parent_consent(p, 'data_processing') ->> 'changed')::boolean, false);
  else
    update public.player_guardians set consent_revoked_at = now()
     where player_id = p and user_id = me and consent_revoked_at is null;
    if not found then raise exception 'link not found'; end if;
    perform public.revoke_parent_consent(p, 'data_processing');
    changed := true;
  end if;
  if changed then
    delete from public.link_requests where user_id = me and player_id = p;
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (me, 'revoke_consent', 'player_guardians', p, jsonb_build_object('player_id', p));
  end if;
end $$;

revoke execute on function public.revoke_consent(uuid) from public, anon;
grant execute on function public.revoke_consent(uuid) to authenticated;

commit;
