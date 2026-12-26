-- 0471 (#699, вместо 0316 из #1160): ручной Telegram-контакт родителя. Условия: docs/acceptance/manual-parent-telegram-0471.md, К1–К12.
-- Контакт вносит администратор после личного подтверждения родителя; это не проверенная привязка Telegram.
-- Ничего не отправляет. Экран тренера «Группа» (#795: group_parents, group_parent_usernames) не меняется.
-- Требует 0159 и 0173 (согласия), 0218 (users.telegram_username). Можно применить повторно.
-- Откат: db/ops/rollback-0471-manual-parent-telegram.sql (только пока нет ни одного сохраненного контакта).
do $guard$
begin
  if pg_catalog.to_regprocedure('public.parent_access_ok(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('public.consent_new_model_for(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('public.consent_current_version(text)') is null
    or pg_catalog.to_regclass('public.consent_test_parents') is null
    or pg_catalog.to_regclass('public.parental_consents') is null
    or not exists (select from pg_catalog.pg_attribute where attrelid='public.users'::regclass and attname='telegram_username' and not attisdropped) then
    raise exception '0471 requires current consent and Telegram username dependencies' using errcode='55000';
  end if;
end $guard$;
create table if not exists public.player_manual_telegram (
  player_id uuid primary key references public.players(id) on delete cascade,
  club_id uuid not null references public.clubs(id),
  username text check (username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  confirmed_by uuid references public.users(id) on delete set null,
  linked_at_confirmation boolean not null,
  guardian_user_id uuid,
  confirmed_consent_doc_id uuid references public.consent_doc_versions(id),
  foreign key (player_id, guardian_user_id) references public.player_guardians(player_id, user_id) on delete set null (guardian_user_id),
  confirmed_at timestamptz not null,
  revoked_at timestamptz,
  check ((revoked_at is null) = (username is not null)),
  check (linked_at_confirmation or (guardian_user_id is null and confirmed_consent_doc_id is null))
);
alter table public.player_manual_telegram enable row level security;
revoke all on public.player_manual_telegram from public, anon, authenticated, service_role;

-- The FK nulls the account ID on unlink/erase. Scrub its address at the same
-- time, retain only the fact of linked provenance, and never resurrect on relink.
create or replace function public.player_manual_telegram_guardian_removed()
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
drop trigger if exists player_manual_telegram_guardian_removed on public.player_manual_telegram;
create trigger player_manual_telegram_guardian_removed before update of guardian_user_id on public.player_manual_telegram
for each row execute function public.player_manual_telegram_guardian_removed();

-- A subsequently created app link invalidates any older offline confirmation,
-- even if the link is removed before the administrator confirms it again.
create or replace function public.player_manual_telegram_guardian_added()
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
drop trigger if exists player_manual_telegram_guardian_added on public.player_guardians;
create trigger player_manual_telegram_guardian_added after insert on public.player_guardians
for each row execute function public.player_manual_telegram_guardian_added();

-- Same staff role as registry, scoped to the administrator's explicit club and the player's group.
-- Private version protects a form even before its first saved contact.
create table if not exists public.player_manual_telegram_source (
  player_id uuid primary key references public.players(id) on delete cascade,
  version bigint not null default 0
);
alter table public.player_manual_telegram_source enable row level security;
revoke all on public.player_manual_telegram_source from public, anon, authenticated, service_role;

create or replace function public.player_manual_telegram_advance(p uuid, g uuid, scrub boolean, keep_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- Public player before the private source row, then the manual contact.
  perform 1 from public.players where id = p for key share;
  if not found then return; end if;
  insert into public.player_manual_telegram_source (player_id, version) values (p, 1)
    on conflict (player_id) do update set version = public.player_manual_telegram_source.version + 1;
  if scrub then
    update public.player_manual_telegram set username = null, revoked_at = statement_timestamp()
     where player_id = p and (g is null or guardian_user_id = g)
       and revoked_at is null and username is not null
       and (keep_name is null or lower(username) is distinct from lower(keep_name));
  end if;
end $$;
revoke all on function public.player_manual_telegram_advance(uuid,uuid,boolean,text) from public, anon, authenticated, service_role;

create or replace function public.player_manual_telegram_source_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p uuid;
begin
  if tg_relid = 'public.users'::regclass then
    for p in select pg.player_id from public.player_guardians pg where pg.user_id = new.id order by pg.player_id
    loop
      perform public.player_manual_telegram_advance(p, new.id, true, case when old.telegram_username is null then new.telegram_username end);
    end loop;
  elsif tg_relid = 'public.player_guardians'::regclass then
    -- Bump even with no saved address; the existing link/FK hooks still own scrubbing.
    if tg_op = 'INSERT' then
      perform public.player_manual_telegram_advance(new.player_id, null, true, null);
    elsif tg_op = 'DELETE' then
      perform public.player_manual_telegram_advance(old.player_id, null, true, null);
    elsif (old.player_id, old.user_id) is distinct from (new.player_id, new.user_id) then
      for p in select distinct pid from unnest(array[old.player_id,new.player_id]) x(pid) order by pid loop
        perform public.player_manual_telegram_advance(p, null, true, null);
      end loop;
    elsif (old.consent_version, old.consent_revoked_at) is distinct from (new.consent_version, new.consent_revoked_at) then
      perform public.player_manual_telegram_advance(new.player_id, new.user_id, true, null);
    end if;
  elsif tg_relid = 'public.parental_consents'::regclass then
    if tg_op = 'DELETE' then
      perform public.player_manual_telegram_advance(old.player_id, old.parent_user_id, true, null);
    elsif tg_op = 'INSERT' or (old.version_id, old.status) is distinct from (new.version_id,new.status)
      or (new.status = 'revoked' and old.last_event_id is distinct from new.last_event_id) then
      if exists (select 1 from public.parental_consent_events e where e.id = new.last_event_id and e.source <> 'system')
        or (public.consent_new_model_for(new.parent_user_id,new.player_id)
          and exists(select 1 from public.player_guardians q where q.player_id=new.player_id and q.user_id=new.parent_user_id)) then
        perform public.player_manual_telegram_advance(new.player_id, new.parent_user_id, true, null);
      end if;
    end if;
  elsif tg_relid = 'public.players'::regclass then
    -- Keep the existing withdraw-only path while inactive; return requires a fresh form.
    perform public.player_manual_telegram_advance(new.id, null,
      old.club_id is distinct from new.club_id or (new.status = 'active' and (old.status is distinct from new.status or (old.group_id is null and new.group_id is not null))), null);
  end if;
  return null;
end $$;
revoke all on function public.player_manual_telegram_source_changed() from public, anon, authenticated, service_role;

-- Defer private locking until original source writes finish. In particular a legacy
-- withdrawal may still update a modern consent row within the same transaction.
drop trigger if exists player_manual_telegram_username_changed on public.users;
create constraint trigger player_manual_telegram_username_changed
  after update on public.users deferrable initially deferred for each row
  when (lower(old.telegram_username) is distinct from lower(new.telegram_username))
  execute function public.player_manual_telegram_source_changed();
drop trigger if exists player_manual_telegram_legacy_revoked on public.player_guardians;
create constraint trigger player_manual_telegram_legacy_revoked
  after update on public.player_guardians deferrable initially deferred for each row
  execute function public.player_manual_telegram_source_changed();
drop trigger if exists player_manual_telegram_link_changed on public.player_guardians;
create constraint trigger player_manual_telegram_link_changed
  after insert or delete on public.player_guardians deferrable initially deferred for each row
  execute function public.player_manual_telegram_source_changed();
drop trigger if exists player_manual_telegram_consent_revoked on public.parental_consents;
create constraint trigger player_manual_telegram_consent_revoked
  after insert or update on public.parental_consents deferrable initially deferred for each row
  when (new.consent_type = 'data_processing')
  execute function public.player_manual_telegram_source_changed();
drop trigger if exists player_manual_telegram_consent_deleted on public.parental_consents;
create constraint trigger player_manual_telegram_consent_deleted
  after delete on public.parental_consents deferrable initially deferred for each row
  when (old.consent_type = 'data_processing')
  execute function public.player_manual_telegram_source_changed();
drop trigger if exists player_manual_telegram_player_changed on public.players;
create constraint trigger player_manual_telegram_player_changed
  after update on public.players deferrable initially deferred for each row
  when ((old.status, old.club_id, old.group_id) is distinct from (new.status, new.club_id, new.group_id))
  execute function public.player_manual_telegram_source_changed();

-- Policy transitions are only relevant to linked parent accounts. Do not alter settings or grants.
-- Deferred, deterministic player-order processing shares the same source-lock protocol.
create or replace function public.player_manual_telegram_policy_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p uuid; old_club uuid; new_club uuid; old_mode text := 'off'; new_mode text := 'off';
  old_parent uuid; new_parent uuid; old_version text; new_version text;
  current_doc uuid; current_effective timestamptz; relevant boolean := false;
begin
  if tg_relid='public.club_settings'::regclass then
    if tg_op <> 'INSERT' then
      if old.key='consent.mode' and old.scope='' then
        old_club:=old.club_id;
        old_mode:=case lower(btrim(old.value)) when 'all' then 'all' when 'test' then 'test' else 'off' end;
      end if;
    end if;
    if tg_op <> 'DELETE' then
      if new.key='consent.mode' and new.scope='' then
        new_club:=new.club_id;
        new_mode:=case lower(btrim(new.value)) when 'all' then 'all' when 'test' then 'test' else 'off' end;
      end if;
    end if;
    for p in select distinct pg.player_id from public.player_guardians pg join public.players pl on pl.id=pg.player_id
      where pl.club_id in (old_club,new_club)
        and (case when pl.club_id=old_club then old_mode='all' or (old_mode='test' and exists(select 1 from public.consent_test_parents t where t.parent_user_id=pg.user_id)) else false end)
          is distinct from
        (case when pl.club_id=new_club then new_mode='all' or (new_mode='test' and exists(select 1 from public.consent_test_parents t where t.parent_user_id=pg.user_id)) else false end)
      order by pg.player_id loop
      perform public.player_manual_telegram_advance(p,null,true,null);
    end loop;
  elsif tg_relid='public.consent_test_parents'::regclass then
    if tg_op <> 'INSERT' then old_parent:=old.parent_user_id; end if;
    if tg_op <> 'DELETE' then new_parent:=new.parent_user_id; end if;
    if old_parent is not distinct from new_parent then return null; end if;
    for p in select distinct pg.player_id from public.player_guardians pg join public.players pl on pl.id=pg.player_id
      join public.club_settings cs on cs.club_id=pl.club_id and cs.key='consent.mode' and cs.scope='' and lower(btrim(cs.value))='test'
      where pg.user_id in (old_parent,new_parent) order by pg.player_id loop
      perform public.player_manual_telegram_advance(p,null,true,null);
    end loop;
  elsif tg_relid='public.consent_versions'::regclass then
    if tg_op <> 'INSERT' then old_version:=old.version; end if;
    if tg_op <> 'DELETE' then new_version:=new.version; end if;
    if tg_op='UPDATE' and (old.version,old.coach_contacts) is not distinct from (new.version,new.coach_contacts) then return null; end if;
    for p in select distinct pg.player_id from public.player_guardians pg where pg.consent_version in (old_version,new_version)
      and not public.consent_new_model_for(pg.user_id,pg.player_id) order by pg.player_id loop
      perform public.player_manual_telegram_advance(p,null,true,null);
    end loop;
  elsif tg_relid='public.consent_doc_versions'::regclass then
    current_doc:=public.consent_current_version('data_processing');
    select effective_from into current_effective from public.consent_doc_versions where id=current_doc;
    if tg_op='UPDATE' and (old.consent_type,old.version,old.effective_from,old.coach_contacts) is not distinct from (new.consent_type,new.version,new.effective_from,new.coach_contacts) then return null; end if;
    if tg_op <> 'INSERT' then
      if old.consent_type='data_processing' and old.effective_from<=now()
        and (old.id=current_doc or current_effective is null or old.effective_from>=current_effective) then relevant:=true; end if;
    end if;
    if tg_op <> 'DELETE' then
      if new.consent_type='data_processing' and new.id=current_doc then relevant:=true; end if;
    end if;
    if relevant then
      for p in select distinct pg.player_id from public.player_guardians pg where public.consent_new_model_for(pg.user_id,pg.player_id) order by pg.player_id loop
        perform public.player_manual_telegram_advance(p,null,true,null);
      end loop;
    end if;
  end if;
  return null;
end $$;
revoke all on function public.player_manual_telegram_policy_changed() from public, anon, authenticated, service_role;
-- Только ключ consent.mode: запись остальных настроек клуба не оставляет отложенных событий.
drop trigger if exists player_manual_telegram_mode_changed on public.club_settings;
create constraint trigger player_manual_telegram_mode_changed
  after update on public.club_settings deferrable initially deferred for each row
  when (old.key = 'consent.mode' or new.key = 'consent.mode')
  execute function public.player_manual_telegram_policy_changed();
drop trigger if exists player_manual_telegram_mode_added on public.club_settings;
create constraint trigger player_manual_telegram_mode_added
  after insert on public.club_settings deferrable initially deferred for each row
  when (new.key = 'consent.mode')
  execute function public.player_manual_telegram_policy_changed();
drop trigger if exists player_manual_telegram_mode_removed on public.club_settings;
create constraint trigger player_manual_telegram_mode_removed
  after delete on public.club_settings deferrable initially deferred for each row
  when (old.key = 'consent.mode')
  execute function public.player_manual_telegram_policy_changed();
drop trigger if exists player_manual_telegram_test_parent_changed on public.consent_test_parents;
create constraint trigger player_manual_telegram_test_parent_changed
  after insert or update or delete on public.consent_test_parents deferrable initially deferred for each row
  execute function public.player_manual_telegram_policy_changed();
drop trigger if exists player_manual_telegram_legacy_version_changed on public.consent_versions;
create constraint trigger player_manual_telegram_legacy_version_changed
  after insert or update or delete on public.consent_versions deferrable initially deferred for each row
  execute function public.player_manual_telegram_policy_changed();
drop trigger if exists player_manual_telegram_doc_changed on public.consent_doc_versions;
create constraint trigger player_manual_telegram_doc_changed
  after insert or update or delete on public.consent_doc_versions deferrable initially deferred for each row
  execute function public.player_manual_telegram_policy_changed();

create or replace function public.player_manual_telegram_contact(p_player uuid, p_action text default 'status', p_username text default null, p_confirmed boolean default false, p_source_version text default null)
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
  v_confirmation_validity constant interval := interval '90 days'; -- approved in #699
  v_state text;
  v_source_version text;
  v_current_doc uuid;
begin
  if p_action is null or p_action not in ('status', 'open', 'confirm', 'revoke') then
    raise exception 'bad action' using errcode = '22023';
  end if;
  if p_action in ('confirm','revoke') then
    -- Flush our pending source changes before the actor/player/link/source lock sequence.
    -- Ordinary PostgREST requests have no source writes before this RPC.
    if not exists(select 1 from public.users u join public.players p on p.club_id=u.club_id where u.id=v_actor and u.is_admin and p.id=p_player) then
      raise exception 'forbidden' using errcode='42501';
    end if;
    set constraints public.player_manual_telegram_username_changed,
      public.player_manual_telegram_legacy_revoked,
      public.player_manual_telegram_link_changed,
      public.player_manual_telegram_consent_revoked,
      public.player_manual_telegram_consent_deleted,
      public.player_manual_telegram_player_changed,
      public.player_manual_telegram_mode_changed,
      public.player_manual_telegram_mode_added,
      public.player_manual_telegram_mode_removed,
      public.player_manual_telegram_test_parent_changed,
      public.player_manual_telegram_legacy_version_changed,
      public.player_manual_telegram_doc_changed immediate;
    set constraints public.player_manual_telegram_username_changed,
      public.player_manual_telegram_legacy_revoked,
      public.player_manual_telegram_link_changed,
      public.player_manual_telegram_consent_revoked,
      public.player_manual_telegram_consent_deleted,
      public.player_manual_telegram_player_changed,
      public.player_manual_telegram_mode_changed,
      public.player_manual_telegram_mode_added,
      public.player_manual_telegram_mode_removed,
      public.player_manual_telegram_test_parent_changed,
      public.player_manual_telegram_legacy_version_changed,
      public.player_manual_telegram_doc_changed deferred;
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

  if p_action = 'open' and not v_chat_allowed then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_action in ('open', 'confirm', 'revoke') then
    -- An unlink can update the manual row via FK. Both operations acquire the
    -- existing links before a private version row, then touch the manual row.
    -- Open takes a shared source lock too, so a committed revoke that won the
    -- lock cannot be followed by a read of the pre-revocation address.
    perform 1 from public.player_guardians pg where pg.player_id = p_player
      order by pg.user_id for share;
  end if;
  if p_action in ('confirm', 'revoke') then
    perform pg_advisory_xact_lock(hashtextextended(p_player::text, 699));
    insert into public.player_manual_telegram_source(player_id) values (p_player) on conflict do nothing;
    select version::text into v_source_version
      from public.player_manual_telegram_source where player_id = p_player for update;
  elsif p_action = 'open' then
    -- A saved contact always has a source row. Missing contact/source requires
    -- no insertion or exclusive lock. Read the contact only after this wait.
    select version::text into v_source_version
      from public.player_manual_telegram_source where player_id = p_player for share;
    v_source_version := coalesce(v_source_version, '0');
  else
    select version::text into v_source_version from public.player_manual_telegram_source where player_id = p_player;
    v_source_version := coalesce(v_source_version, '0');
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
    update public.player_manual_telegram_source set version = version + 1 where player_id = p_player;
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

  if v_guardians=1 and public.consent_new_model_for(v_guardian,p_player) then
    v_current_doc:=public.consent_current_version('data_processing');
  end if;
  -- A document can become effective as time passes, without any database write.
  -- Bind the ticket and stored confirmation to that exact effective document.
  v_source_version:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    jsonb_build_array(v_source_version,v_guardians,v_guardian,v_current_doc)::text,'UTF8')),'hex');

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
    if p_source_version is distinct from v_source_version then
      return jsonb_build_object('state', 'stale', 'canRevoke', v_contact.player_id is not null and v_contact.revoked_at is null);
    end if;
    insert into public.player_manual_telegram(player_id, club_id, username, confirmed_by, confirmed_at, linked_at_confirmation, guardian_user_id, confirmed_consent_doc_id)
      values (p_player, v_club, v_name, v_actor, v_now, v_guardians = 1, v_guardian, v_current_doc)
      on conflict (player_id) do update
        set club_id = excluded.club_id, username = excluded.username, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, revoked_at = null,
            linked_at_confirmation = excluded.linked_at_confirmation, guardian_user_id = excluded.guardian_user_id,
            confirmed_consent_doc_id = excluded.confirmed_consent_doc_id;
    update public.player_manual_telegram_source set version = version + 1 where player_id = p_player;
    insert into public.audit_log(actor_id, action, entity, entity_id)
      values (v_actor, 'parent_telegram.confirm', 'player', p_player);
    return jsonb_build_object('state', 'ready', 'canRevoke', true);
  end if;

  v_state := case when v_contact.player_id is null then 'missing'
    when v_contact.revoked_at is not null then 'revoked'
    when (v_guardians = 1 and (not v_contact.linked_at_confirmation or v_contact.guardian_user_id is distinct from v_guardian)) then 'expired'
    when v_contact.confirmed_consent_doc_id is distinct from v_current_doc then 'expired'
    when v_contact.confirmed_at <= v_now - v_confirmation_validity then 'expired'
    else 'ready' end;
  return jsonb_build_object('state', v_state, 'canRevoke', v_state in ('ready', 'expired'))
    || case when p_action = 'status' then jsonb_build_object('source_version', v_source_version) else '{}'::jsonb end
    || case when p_action = 'open' and v_state = 'ready' then jsonb_build_object('username', v_contact.username) else '{}'::jsonb end;
end;
$$;

revoke all on function public.player_manual_telegram_contact(uuid, text, text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.player_manual_telegram_contact(uuid, text, text, boolean, text) to authenticated;
