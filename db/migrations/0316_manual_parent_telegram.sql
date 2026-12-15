-- #699: a manually confirmed contact is not a Telegram-authenticated identity.
begin;
create table public.player_manual_telegram (
  player_id uuid primary key references public.players(id) on delete cascade,
  club_id uuid not null references public.clubs(id),
  username text check (username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  confirmed_by uuid references public.users(id) on delete set null,
  linked_at_confirmation boolean not null,
  guardian_user_id uuid,
  foreign key (player_id, guardian_user_id) references public.player_guardians(player_id, user_id) on delete set null (guardian_user_id),
  confirmed_at timestamptz not null,
  revoked_at timestamptz,
  check ((revoked_at is null) = (username is not null)),
  check (linked_at_confirmation or guardian_user_id is null)
);
alter table public.player_manual_telegram enable row level security;
revoke all on public.player_manual_telegram from public, anon, authenticated, service_role;

-- The FK nulls the account ID on unlink/erase. Scrub its address at the same
-- time, retain only the fact of linked provenance, and never resurrect on relink.
create function public.player_manual_telegram_guardian_removed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.guardian_user_id is not null and new.guardian_user_id is null and new.linked_at_confirmation then
    new.username := null;
    new.revoked_at := coalesce(old.revoked_at, statement_timestamp());
  end if;
  return new;
end;
$$;
revoke all on function public.player_manual_telegram_guardian_removed() from public, anon, authenticated, service_role;
create trigger player_manual_telegram_guardian_removed before update of guardian_user_id on public.player_manual_telegram
for each row execute function public.player_manual_telegram_guardian_removed();

-- A subsequently created app link invalidates any older offline confirmation,
-- even if the link is removed before the administrator confirms it again.
create function public.player_manual_telegram_guardian_added()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Keep the same order as decide_link: player row before per-player advisory lock.
  perform 1 from public.players where id = new.player_id for key share;
  perform pg_advisory_xact_lock(hashtextextended(new.player_id::text, 699));
  update public.player_manual_telegram
     set username = null, revoked_at = coalesce(revoked_at, statement_timestamp()),
         linked_at_confirmation = true, guardian_user_id = new.user_id
   where player_id = new.player_id and not linked_at_confirmation;
  return new;
end;
$$;
revoke all on function public.player_manual_telegram_guardian_added() from public, anon, authenticated, service_role;
create trigger player_manual_telegram_guardian_added after insert on public.player_guardians
for each row execute function public.player_manual_telegram_guardian_added();

-- Same staff role as registry, scoped to the administrator's explicit club and the player's group.
create function public.player_manual_telegram_contact(p_player uuid, p_action text default 'status', p_username text default null, p_confirmed boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := public.current_user_id();
  v_club uuid;
  v_chat_allowed boolean;
  v_contact public.player_manual_telegram;
  v_name text;
  v_guardians integer;
  v_guardian uuid;
  v_allowed boolean;
  v_compatible boolean;
  v_now timestamptz := statement_timestamp();
  v_confirmation_validity constant interval := interval '90 days'; -- provisional product policy
  v_state text;
begin
  if p_action is null or p_action not in ('status', 'open', 'confirm', 'revoke') then
    raise exception 'bad action' using errcode = '22023';
  end if;
  -- Stabilize admin and player ownership/membership across the whole operation.
  -- Revocation can only remove the same-club record, including from former players.
  select u.club_id, p.status = 'active' and exists (
    select 1 from public.groups g where g.id = p.group_id and g.club_id = p.club_id
  ) into v_club, v_chat_allowed from public.users u
    join public.players p on p.id = p_player and p.club_id = u.club_id
    where u.id = v_actor and u.is_admin
    for share of u, p;
  if v_club is null then raise exception 'forbidden' using errcode = '42501'; end if;

  if p_action in ('confirm', 'revoke') then
    -- decide_link locks the player before its insert trigger takes this lock.
    perform pg_advisory_xact_lock(hashtextextended(p_player::text, 699));
  end if;
  if p_action = 'confirm' then
    -- An unlink/erase deletes the guardian before its FK updates the manual row.
    -- Stabilize any still-visible links before touching that row or checking consent.
    perform 1 from public.player_guardians pg where pg.player_id = p_player
      order by pg.user_id for share;
  end if;

  select * into v_contact from public.player_manual_telegram where player_id = p_player and club_id = v_club;
  if not v_chat_allowed and p_action <> 'revoke' then
    if p_action = 'status' and v_contact.player_id is not null and v_contact.revoked_at is null then
      return jsonb_build_object('state', 'withdraw_only', 'canRevoke', true);
    end if;
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_action = 'revoke' then
    if v_contact.player_id is not null and v_contact.revoked_at is null then
      update public.player_manual_telegram set revoked_at = v_now, username = null where player_id = p_player and club_id = v_club;
      insert into public.audit_log(actor_id, action, entity, entity_id)
        values (v_actor, 'parent_telegram.revoke', 'player', p_player);
    end if;
    return jsonb_build_object('state', 'revoked');
  end if;

  if p_action = 'confirm' then
    v_name := regexp_replace(btrim(coalesce(p_username, '')), '^@', '');
    if p_confirmed is distinct from true or v_name !~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'
       or lower(v_name) in ('share','proxy','login','addstickers','addemoji','joinchat','setlanguage','confirmphone','boost','invoice','nft','gifts','premium','addlist','contact','folder','telegram','telegramfaq') then
      raise exception 'invalid confirmation or username' using errcode = '22023';
    end if;
  else
    v_name := v_contact.username;
  end if;

  -- With no app link, confirmation is based on direct permission from the parent.
  -- An existing linked account never grants permission by itself. If available evidence
  -- disagrees or there are multiple linked guardians, prefer no contact to guessing.
  select count(*)::int, (array_agg(pg.user_id))[1],
         coalesce(bool_and(
           public.parent_access_ok(pg.user_id, pg.player_id)
           -- Same version choice as group_parents (0173): modern consent cannot
           -- borrow an allow from the legacy link, or be vetoed by its old version.
           and case when public.consent_new_model_for(pg.user_id, pg.player_id) then exists (
             select 1 from public.parental_consents pc
             join public.consent_doc_versions v on v.id = pc.version_id
             where pc.parent_user_id = pg.user_id and pc.player_id = pg.player_id
               and pc.consent_type = 'data_processing' and pc.status = 'granted' and v.coach_contacts
           ) else exists (select 1 from public.consent_versions cv where cv.version = pg.consent_version and cv.coach_contacts)
           end
         ), true),
         coalesce(bool_and(u.telegram_username is null or lower(u.telegram_username) = lower(v_name)), true)
    into v_guardians, v_guardian, v_allowed, v_compatible
    from public.player_guardians pg
    join public.users u on u.id = pg.user_id
   where pg.player_id = p_player;

  if (v_contact.linked_at_confirmation and v_guardians = 0)
     or v_guardians > 1 or not v_allowed or not v_compatible or exists (
    select 1 from public.parental_consents pc
    join public.parental_consent_events e on e.id = pc.last_event_id
    where pc.player_id = p_player and pc.consent_type = 'data_processing'
      and pc.status = 'revoked' and e.source <> 'system'
  ) then
    return jsonb_build_object('state', 'blocked', 'canRevoke', v_contact.player_id is not null and v_contact.revoked_at is null);
  end if;
  if p_action = 'confirm' then
    insert into public.player_manual_telegram(player_id, club_id, username, confirmed_by, confirmed_at, linked_at_confirmation, guardian_user_id)
      values (p_player, v_club, v_name, v_actor, v_now, v_guardians = 1, v_guardian)
      on conflict (player_id) do update
        set club_id = excluded.club_id, username = excluded.username, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, revoked_at = null,
            linked_at_confirmation = excluded.linked_at_confirmation, guardian_user_id = excluded.guardian_user_id;
    insert into public.audit_log(actor_id, action, entity, entity_id)
      values (v_actor, 'parent_telegram.confirm', 'player', p_player);
    return jsonb_build_object('state', 'ready', 'canRevoke', true);
  end if;

  v_state := case when v_contact.player_id is null then 'missing'
    when v_contact.revoked_at is not null then 'revoked'
    when (v_guardians = 1 and (not v_contact.linked_at_confirmation or v_contact.guardian_user_id is distinct from v_guardian)) then 'expired'
    when v_contact.confirmed_at <= v_now - v_confirmation_validity then 'expired'
    else 'ready' end;
  return jsonb_build_object('state', v_state, 'canRevoke', v_state in ('ready', 'expired'))
    || case when p_action = 'open' and v_state = 'ready' then jsonb_build_object('username', v_contact.username) else '{}'::jsonb end;
end;
$$;

revoke all on function public.player_manual_telegram_contact(uuid, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.player_manual_telegram_contact(uuid, text, text, boolean) to authenticated;
commit;
