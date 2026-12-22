create function owner_private.log_service_waiver(
    p_club uuid, p_table text, p_session uuid, p_player uuid, p_apply boolean, p_amount numeric,
    p_reason text, p_note text, p_actor uuid, p_when timestamptz)
returns void language plpgsql set search_path = '' as $$
declare evt bigint;
begin
  insert into public.audit_log(actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), case when p_apply then 'service_waive' else 'service_waive_undo' end, p_table, p_session,
    case when not p_apply then jsonb_build_object('player_id', p_player, 'club_id', p_club, 'amount', p_amount) end,
    case when p_apply then jsonb_build_object('player_id', p_player, 'club_id', p_club, 'amount', p_amount) end)
  returning id into evt;
  insert into owner_private.service_waiver_audit(event_id, detail)
  values (evt, jsonb_build_object('reason', p_reason, 'comment', p_note, 'by', p_actor, 'at', p_when));
end $$;
revoke execute on function owner_private.log_service_waiver(uuid,text,uuid,uuid,boolean,numeric,text,text,uuid,timestamptz)
  from public, anon, authenticated, service_role;
create function owner_private.keep_active_waiver_paid()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.paid is true and new.paid_amount is not distinct from 0::numeric and new.method is null then return new; end if;
  if (tg_table_name = 'extra_bookings' and
        exists (select from owner_private.extra_waivers w where w.session_id = old.session_id and w.player_id = old.player_id))
     or (tg_table_name = 'own_visits' and
        exists (select from owner_private.own_visit_waivers w where w.session_id = old.session_id and w.player_id = old.player_id))
  then
     raise exception 'active waiver must be reopened by the service workflow' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function owner_private.keep_active_waiver_paid() from public, anon, authenticated, service_role;
