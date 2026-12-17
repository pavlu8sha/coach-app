-- #846: harden technical results and require an empty draft for physical deletion.
-- Existing RPC ACLs/roles remain. No matches or related data are updated by this migration.

-- Internal invariant shared by the already-installed DELETE trigger and deletion RPC.
-- Called with the match row locked (DELETE or FOR UPDATE). Exact structural links only.
create function public.assert_empty_match_draft(mt public.matches) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if mt.lifecycle_status in ('published', 'cancelled') then
    raise exception 'published match cannot be deleted' using errcode = '55000';
  end if;
  if mt.lifecycle_status is distinct from 'draft' then
    raise exception 'only draft can be deleted' using errcode = '55000';
  end if;
  if mt.goals_for is not null or mt.goals_against is not null or mt.technical is true
     or mt.tournament_id is not null or mt.series_id is not null or mt.external_id is not null
     or mt.published_at is not null or mt.published_by is not null or mt.cancelled_at is not null
     or mt.cancelled_by is not null or mt.cancel_reason is not null or mt.rescheduled_at is not null or mt.rescheduled_count <> 0
     or exists (select 1 from public.match_players p where p.match_id = mt.id)
     or exists (select 1 from public.match_staff s where s.match_id = mt.id)
     or exists (select 1 from public.match_invitations i where i.match_id = mt.id)
     or exists (select 1 from public.match_fees f where f.match_id = mt.id)
     or exists (select 1 from public.match_payments p where p.match_id = mt.id)
     or exists (select 1 from public.match_reminder_log n where n.match_id = mt.id)
     or exists (select 1 from public.match_mark_snapshots s where s.match_id = mt.id)
     or exists (select 1 from public.rsvp_notice_stage n where n.match_id = mt.id)
     or exists (select 1 from public.match_activity a where a.match_id = mt.id and a.action <> 'created')
     or exists (select 1 from public.match_activity a where a.match_id = mt.id and a.action = 'created' offset 1)
     or exists (select 1 from public.match_revisions r where r.match_id = mt.id
                 and not (r.entity = 'match' and r.action = 'insert' and r.before is null))
     or exists (select 1 from public.match_revisions r where r.match_id = mt.id
                 and r.entity = 'match' and r.action = 'insert' offset 1)
     or exists (select 1 from public.audit_log a where a.entity = 'matches' and a.entity_id = mt.id)
     or exists (select 1 from public.point_events p where p.source_type = 'match' and p.source_id = mt.id)
     or exists (select 1 from public.points_ledger p where p.source_type = 'match' and p.source_id = mt.id)
     or exists (select 1 from public.points_ledger_audit p where p.source_type = 'match' and p.source_id = mt.id) then
    raise exception 'draft has related data' using errcode = '55000';
  end if;
end $$;
revoke execute on function public.assert_empty_match_draft(public.matches) from public, anon, authenticated, service_role;

create or replace function public.matches_lifecycle_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare requested_role text := current_setting('role', true);
  database_owner text;
begin
  if tg_op = 'DELETE' then
    if old.lifecycle_status in ('published', 'cancelled') then
      raise exception 'published match cannot be deleted' using errcode = '55000';
    end if;
    -- Preserve existing SQL-only operator rollback, never ordinary/API roles.
    -- SECURITY DEFINER changes current_user, not session_user or SET ROLE.
    select pg_get_userbyid(d.datdba) into database_owner
      from pg_database d where d.datname = current_database();
    if not coalesce((session_user::text in ('postgres', database_owner)
            and coalesce(nullif(requested_role, 'none'), session_user::text) in ('postgres', database_owner)), false) then
      perform public.assert_empty_match_draft(old);
    end if;
    return old;
  end if;
  if new.lifecycle_status is distinct from old.lifecycle_status and not (
       (old.lifecycle_status = 'draft' and new.lifecycle_status = 'published')
    or (old.lifecycle_status = 'published' and new.lifecycle_status = 'cancelled')) then
    raise exception 'bad lifecycle transition % -> %', old.lifecycle_status, new.lifecycle_status using errcode = '55000';
  end if;
  return new;
end $$;
revoke execute on function public.matches_lifecycle_guard() from public, anon, authenticated, service_role;

create or replace function public.set_match_technical(m uuid, tech boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare mclub uuid; uclub uuid; state text;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if tech is null then raise exception 'technical flag required' using errcode = '22023'; end if;
  select club_id, lifecycle_status into mclub, state from public.matches where id = m for update;
  if not found then raise exception 'match not found' using errcode = 'P0002'; end if;
  uclub := club_event_current_club();
  if uclub is distinct from mclub and (uclub is not null or not is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if state = 'draft' then raise exception 'match is a draft' using errcode = '55000'; end if;
  if state = 'cancelled' then raise exception 'match is cancelled' using errcode = '55000'; end if;
  if state is null or state not in ('legacy', 'published') then raise exception 'invalid match status' using errcode = '55000'; end if;
  update public.matches set technical = tech where id = m;
end $$;

create or replace function public.delete_match(m uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt matches; uclub uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into mt from public.matches where id = m for update;
  if mt.id is null then raise exception 'match not found'; end if;
  uclub := club_event_current_club();
  if uclub is distinct from mt.club_id and (uclub is not null or not is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.assert_empty_match_draft(mt);
  delete from public.matches where id = m;
  insert into public.audit_log (actor_id, action, entity, entity_id, before) values (current_user_id(), 'delete_match', 'matches', m, to_jsonb(mt));
end $$;

create or replace function public.match_rsvp_delete_draft(m uuid) returns void
language plpgsql security definer set search_path = public as $$
declare mt matches;
begin
  mt := rsvp_lock_match(m);
  if mt.lifecycle_status <> 'draft' then raise exception 'only draft can be deleted' using errcode = '55000'; end if;
  perform public.assert_empty_match_draft(mt);
  delete from public.matches where id = m;
  insert into public.audit_log (actor_id, action, entity, entity_id, before) values (current_user_id(), 'delete_match_draft', 'matches', m, to_jsonb(mt));
end $$;
