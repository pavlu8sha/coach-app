-- #1003. Retain the original date (including dates provided by the importer).
-- Historical rows have no known time of day. Do not manufacture one.
begin;
alter table public.club_settings add column changed_at timestamptz;
create index audit_club_settings_history on public.audit_log(entity_id, id desc) where entity='club_settings';

-- Keep existing access to unrelated audit entities. Settings use the club as entity_id.
alter policy audit_admin_read on public.audit_log using (
  public.is_admin() and (entity <> 'club_settings' or entity_id = public.club_event_current_club())
);
alter policy club_settings_admin on public.club_settings
  using (public.is_admin() and club_id = public.club_event_current_club())
  with check (false);
revoke insert, update, delete, truncate on public.club_settings from public, anon, authenticated;
revoke insert, update, delete, truncate on public.audit_log from public, anon, authenticated;

-- Audit actual row mutations, including imports and operator SQL. A BEFORE INSERT
-- trigger cannot be used for logging because ON CONFLICT may take the UPDATE path.
create function public.club_setting_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if (old.club_id, old.key, old.scope) is distinct from (new.club_id, new.key, new.scope) then
      raise exception 'reset and recreate setting to change identity' using errcode='22023';
    end if;
    if old.value is not distinct from new.value then
      new.changed_at := old.changed_at;
      return new;
    end if;
  end if;
  new.changed_at := clock_timestamp();
  return new;
end $$;

create function public.club_setting_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Operator SQL can run after RESET ROLE with stale or empty JWT settings.
  actor uuid := case when current_setting('role', true)='authenticated' or session_user='authenticated'
                     then public.current_user_id() end;
  kind text := case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'change'
               when 'DELETE' then case when actor is null then 'delete' else 'reset' end end;
begin
  if tg_op = 'UPDATE' and old.value is not distinct from new.value then return null; end if;
  insert into public.audit_log(actor_id, entity, entity_id, action, before, after, at)
  values (actor, 'club_settings', coalesce(new.club_id, old.club_id), kind,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    case when tg_op = 'DELETE' then clock_timestamp() else new.changed_at end);
  return null;
end $$;
revoke all on function public.club_setting_stamp(), public.club_setting_audit() from public, anon, authenticated, service_role;
create trigger club_setting_stamp before insert or update on public.club_settings
  for each row execute function public.club_setting_stamp();
create trigger club_setting_audit after insert or update or delete on public.club_settings
  for each row execute function public.club_setting_audit();

-- expected_club is only a stale-screen guard. The target always comes from the session.
-- SQL NULL resets a setting. An empty string can be an explicit user value.
create function public.club_setting_write(expected_club uuid, setting_key text, setting_scope text, setting_value text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.club_event_current_club();
begin
  if public.is_admin() is not true or c is null or c is distinct from expected_club then
    raise exception 'forbidden' using errcode='42501';
  end if;
  -- Only existing application controls. Keep operational switches under owner control.
  if setting_key is null or setting_key not in (
    'stats.lowPct','stats.highPct','groups.order','payments.nextMonthDay','ind.capIndividual',
    'ind.capGoalkeepers','extra.cap','equip.fullPrice','equip.discNeedOwn','equip.discNeedAll',
    'equip.discPct','equip.discRound','matches.champFee','matches.guestFee','matches.durationMin',
    'camps.notifySignup','admin_menu','equipment.required_text','parent_debt_enabled','points_start'
  ) or setting_scope is null or (setting_scope <> '' and setting_key not in ('matches.champFee','matches.durationMin')) then
    raise exception 'unsupported setting' using errcode='42501';
  end if;
  if setting_key='points_start' and setting_value is not null then
    setting_value := to_char(setting_value::date,'YYYY-MM-DD');
  end if;
  if setting_value is null then
    delete from public.club_settings where club_id=c and key=setting_key and scope=setting_scope;
  else
    insert into public.club_settings as s(club_id,key,scope,value,updated_at)
    values(c,setting_key,setting_scope,setting_value,public.tbilisi_day(now()))
    on conflict (club_id,key,scope) do update
      set value=excluded.value, updated_at=excluded.updated_at
      where s.value is distinct from excluded.value;
  end if;
end $$;
revoke all on function public.club_setting_write(uuid,text,text,text) from public, anon, service_role;
grant execute on function public.club_setting_write(uuid,text,text,text) to authenticated;

create or replace function public.set_points_start(d date) returns void
language sql security invoker set search_path = '' as $$
  select public.club_setting_write(public.club_event_current_club(),'points_start','',to_char(d,'YYYY-MM-DD'))
$$;
commit;
