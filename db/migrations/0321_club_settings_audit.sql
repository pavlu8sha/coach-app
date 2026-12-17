-- #1003. Retain the original date (including dates provided by the importer).
-- Historical rows have no known time of day. Do not manufacture one.
begin;
alter table public.club_settings add column changed_at timestamptz;
create index audit_club_settings_history on public.audit_log(entity_id, id desc) where entity='club_settings';

-- Keep provenance through an emergency rollback without exposing it through PostgREST.
create schema if not exists club_settings_private;
revoke all on schema club_settings_private from public, anon, authenticated, service_role;
create table if not exists club_settings_private.audit_actor (
  event_id bigint primary key references public.audit_log(id) on delete restrict,
  actor_id uuid not null,
  actor_club_at_write uuid
);
alter table club_settings_private.audit_actor enable row level security;
revoke all on club_settings_private.audit_actor from public, anon, authenticated, service_role;

-- Keep existing access to unrelated audit entities. Settings use the club as entity_id.
alter policy audit_admin_read on public.audit_log using (
  public.is_admin() and (entity <> 'club_settings' or entity_id = public.club_event_current_club())
);
-- Expand: keep deployed clients' existing settings ACL and RLS until the web rollout is verified.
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

-- Application history contains only approved settings and explicit fields.
create function public.club_setting_history_key(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_key in (
    'stats.lowPct','stats.highPct','groups.order','payments.nextMonthDay','ind.capIndividual',
    'ind.capGoalkeepers','extra.cap','equip.fullPrice','equip.discNeedOwn','equip.discNeedAll',
    'equip.discPct','equip.discRound','matches.champFee','matches.guestFee','matches.durationMin',
    'camps.notifySignup','admin_menu','equipment.required_text','parent_debt_enabled','points_start'
  ), false);
$$;

create function public.club_setting_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Operator SQL can run after RESET ROLE with stale or empty JWT settings.
  actor uuid := case when current_setting('role', true)='authenticated' or session_user='authenticated'
                     then public.current_user_id() end;
  evt bigint;
  target uuid := coalesce(new.club_id, old.club_id);
  visible boolean := public.club_setting_history_key(coalesce(new.key, old.key));
  kind text := case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'change'
               when 'DELETE' then case when actor is null then 'delete' else 'reset' end end;
begin
  if tg_op = 'UPDATE' and old.value is not distinct from new.value then return null; end if;
  insert into public.audit_log(actor_id, entity, entity_id, action, before, after, at)
  values (null, 'club_settings', target, kind,
    case when tg_op <> 'INSERT' then case when visible
      then jsonb_build_object('key', old.key, 'scope', old.scope, 'value', old.value)
      else jsonb_build_object('key', '__restricted__') end end,
    case when tg_op <> 'DELETE' then case when visible
      then jsonb_build_object('key', new.key, 'scope', new.scope, 'value', new.value)
      else jsonb_build_object('key', '__restricted__') end end,
    case when tg_op = 'DELETE' then clock_timestamp() else new.changed_at end) returning id into evt;
  if actor is not null then
    insert into club_settings_private.audit_actor(event_id,actor_id,actor_club_at_write)
      select evt, actor, u.club_id from public.users u where u.id=actor;
  end if;
  return null;
end $$;
revoke all on function public.club_setting_stamp(), public.club_setting_audit(), public.club_setting_history_key(text) from public, anon, authenticated, service_role;
create trigger club_setting_stamp before insert or update on public.club_settings
  for each row execute function public.club_setting_stamp();
create trigger club_setting_audit after insert or update or delete on public.club_settings
  for each row execute function public.club_setting_audit();

create function public.club_setting_history(expected_club uuid, before_id bigint default null, page_size integer default 21)
returns table(id bigint, at timestamptz, action text, author text, before jsonb, after jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club();
begin
  if public.is_admin() is not true or c is null or c is distinct from expected_club then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if page_size is null or page_size not between 1 and 51 or (before_id is not null and before_id < 1) then
    raise exception 'bad page' using errcode='22023';
  end if;
  return query
    select a.id,a.at,a.action,u.display_name,a.before,a.after
      from public.audit_log a
      left join club_settings_private.audit_actor p on p.event_id=a.id and p.actor_club_at_write=c
      left join public.users u on u.id=p.actor_id and u.club_id=c
      where a.entity='club_settings' and a.entity_id=c and (before_id is null or a.id<before_id)
      order by a.id desc limit page_size;
end $$;
revoke all on function public.club_setting_history(uuid,bigint,integer) from public, anon, service_role;
grant execute on function public.club_setting_history(uuid,bigint,integer) to authenticated;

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
  if not public.club_setting_history_key(setting_key) or setting_key = 'points_start' or setting_scope is null or (setting_scope <> '' and setting_key not in ('matches.champFee','matches.durationMin')) then
    raise exception 'unsupported setting' using errcode='42501';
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

-- Legacy points_start/set_points_start remain paired until a dedicated cutover.
commit;
