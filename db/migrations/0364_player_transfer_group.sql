-- 0364 (#1367): club-admin transfer under a freshly revalidated preview.
-- Preview never writes; apply requires the exact server snapshot, not just player/date IDs.
-- Payment rows (including corrections/reversals at net zero) preserve the existing month group.
-- Ordinary profile edits use the guarded wrapper; the legacy player_save contract is unchanged.
begin;

do $prerequisites$
begin
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace
      and p.proname in ('player_transfer_group', 'player_save_group_checked')) then
    raise exception '0364 found an existing transfer installation; stop and reconcile' using errcode = '55000';
  end if;
  -- The per-player lock must serialize the FK checks of all new ledger,
  -- subscription and profile rows, not just callers of these two RPCs.
  if exists (
    select 1 from (values (pg_catalog.to_regclass('public.payments')), (pg_catalog.to_regclass('public.subscriptions')),
      (pg_catalog.to_regclass('public.player_profiles'))) as dependencies(rel)
    where not exists (
      select 1 from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attname = 'player_id' and not a.attisdropped
      join pg_catalog.pg_attribute k on k.attrelid = c.confrelid and k.attname = 'id' and not k.attisdropped
      where c.conrelid = dependencies.rel and c.confrelid = pg_catalog.to_regclass('public.players')
        and c.contype = 'f' and c.convalidated and not c.condeferrable
        and c.conkey = array[a.attnum] and c.confkey = array[k.attnum]
    )
  ) then
    raise exception '0364 requires immediate payment, subscription and profile player constraints' using errcode = '55000';
  end if;
end $prerequisites$;

create function public.player_transfer_group(
  p uuid, new_group uuid, d date default null, apply boolean default false, p_expected jsonb default null
) returns jsonb language plpgsql volatile security invoker set search_path = '' as $transfer$
declare
  pl public.players; cur public.player_group_history; prev public.player_group_history;
  today date := public.tbilisi_day(pg_catalog.now());
  v_d date := coalesce(d, today);
  v_month date := pg_catalog.date_trunc('month', today)::date;
  sub public.subscriptions; profile public.player_profiles;
  v_payment_rows bigint; v_paid numeric; v_row text := 'none'; v_reset boolean;
  old_team text; new_team text;
  v_previous jsonb; v_expected jsonb; v_month_group uuid;
begin
  if public.current_user_id() is null or not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if new_group is null then raise exception 'group required' using errcode = '22023'; end if;
  if apply is null then raise exception 'apply required' using errcode = '22023'; end if;
  -- After waiting on the player lock, a new statement must see the committed
  -- journal row even when the inserting transaction did not change players.
  if apply and (p_expected is null or pg_catalog.jsonb_typeof(p_expected) <> 'object'
      or pg_catalog.current_setting('transaction_isolation') <> 'read committed') then
    raise exception 'PLAYER_TRANSFER_PREVIEW_STALE' using errcode = '40001';
  end if;

  select x.* into pl from public.players x where x.id = p for update;
  if pl.id is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if public.club_event_current_club() is null or pl.club_id is distinct from public.club_event_current_club() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if apply then
    -- Group names determine jersey team and must not be renamed during apply.
    perform g.id from public.groups g where g.id in (pl.group_id,new_group) and g.club_id = pl.club_id order by g.id for share;
  end if;
  select public.player_team(g.name) into new_team from public.groups g where g.id = new_group and g.club_id = pl.club_id;
  if not found then raise exception 'group belongs to another club' using errcode = '42501'; end if;
  select public.player_team(g.name) into old_team from public.groups g where g.id = pl.group_id and g.club_id = pl.club_id;

  -- The canonical player_save / player_group_since / history trigger all share the player lock.
  select h.* into cur from public.player_group_history h where h.player_id = p and h.valid_to is null;
  select h.* into prev from public.player_group_history h
    where h.player_id = p and h.valid_to = cur.valid_from order by h.valid_from desc, h.id limit 1;
  if apply then
    -- Existing direct subscription/profile updates do not take the parent lock.
    select s.* into sub from public.subscriptions s where s.player_id = p and s.month = v_month for update;
    select f.* into profile from public.player_profiles f where f.player_id = p for update;
  else
    select s.* into sub from public.subscriptions s where s.player_id = p and s.month = v_month;
    select f.* into profile from public.player_profiles f where f.player_id = p;
  end if;
  -- payment_add and cancellations insert rows with the immediate player FK.
  -- The ordinary payment method correction changes no counted date or amount.
  select count(*), coalesce(sum(x.amount), 0) into v_payment_rows, v_paid
    from public.payments x where x.player_id = p and x.pay_month = v_month;
  if sub.id is not null then
    v_row := case when v_payment_rows > 0 then 'stays' else 'moves' end;
    v_month_group := case when v_row = 'stays' then sub.group_id else new_group end;
  end if;
  v_reset := profile.jersey_number is not null and old_team is distinct from new_team;
  v_previous := pg_catalog.jsonb_build_array(prev.id, prev.group_id, prev.valid_from, prev.valid_to);
  v_expected := pg_catalog.jsonb_build_object(
    'v', 1, 'player', pl.id, 'club', pl.club_id, 'from', pl.group_id, 'to', new_group,
    'effective', v_d, 'today', today, 'month', v_month, 'old_team', old_team, 'new_team', new_team,
    'current_history', pg_catalog.jsonb_build_array(cur.id, cur.group_id, cur.valid_from, cur.valid_to),
    'previous_history', v_previous,
    'subscription', pg_catalog.jsonb_build_array(sub.id, sub.group_id, sub.amount_due, sub.discount, sub.written_off),
    'payment_rows', v_payment_rows, 'paid', v_paid,
    'jersey', pg_catalog.jsonb_build_array(profile.player_id, profile.jersey_number, profile.jersey_team, profile.jersey_season_start)
  );
  if apply and p_expected is distinct from v_expected then
    raise exception 'PLAYER_TRANSFER_PREVIEW_STALE' using errcode = '40001';
  end if;
  if pl.group_id is not distinct from new_group then raise exception 'same group' using errcode = '22023'; end if;
  if v_d > today then raise exception 'date in future' using errcode = '22023'; end if;
  if cur.id is not null and cur.group_id is not distinct from pl.group_id
      and (v_d < cur.valid_from or (v_d = cur.valid_from and v_d <> today)) then
    raise exception 'date before group start' using errcode = '22023';
  end if;

  if apply then
    update public.players x set group_id = new_group where x.id = p;
    if not found then raise exception 'PLAYER_TRANSFER_PREVIEW_STALE' using errcode = '40001'; end if;
    if v_row = 'moves' then
      update public.subscriptions s set group_id = new_group where s.id = sub.id;
      if not found then raise exception 'PLAYER_TRANSFER_PREVIEW_STALE' using errcode = '40001'; end if;
    end if;
    if v_d < today then perform public.player_group_since(p, v_d, true); end if;
  end if;

  return pg_catalog.jsonb_build_object('applied', apply, 'expectation', v_expected, 'from_group_id', pl.group_id,
    'to_group_id', new_group, 'date', v_d, 'current_since', cur.valid_from, 'month_row', v_row,
    'month_group_id', v_month_group, 'paid', v_paid, 'amount_due', sub.amount_due, 'jersey_reset', v_reset);
end $transfer$;

create function public.player_save_group_checked(
  p_id uuid, p_club uuid, p_row jsonb, p_profile jsonb, p_expected_group uuid, p_keep_jersey boolean default false
) returns uuid language plpgsql volatile security invoker set search_path = '' as $checked$
declare pl public.players; requested_group uuid; live_jersey integer;
begin
  if public.current_user_id() is null or not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_id is null or pg_catalog.jsonb_typeof(p_row) is distinct from 'object' or not (p_row ? 'group_id') then
    raise exception 'existing player and group required' using errcode = '22023';
  end if;
  select x.* into pl from public.players x where x.id = p_id for update;
  if not found then raise exception 'player not found' using errcode = 'P0002'; end if;
  if public.club_event_current_club() is null or pl.club_id is distinct from public.club_event_current_club()
      or (p_club is not null and p_club is distinct from pl.club_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if pl.group_id is distinct from p_expected_group then
    raise exception 'PLAYER_GROUP_CHANGED' using errcode = '40001';
  end if;
  requested_group := nullif(p_row ->> 'group_id', '')::uuid;
  if requested_group is distinct from pl.group_id then
    raise exception 'group transfer requires confirmation' using errcode = '22023';
  end if;
  if p_keep_jersey is null then raise exception 'keep jersey required' using errcode = '22023'; end if;
  if p_keep_jersey then
    -- B may have reset the jersey before the player returned to A. An unchanged
    -- edit field cannot resurrect that cached number; preserve the current value.
    select f.jersey_number into live_jersey from public.player_profiles f where f.player_id = p_id for update;
    if p_profile is not null and pg_catalog.jsonb_typeof(p_profile) <> 'object' then
      raise exception 'invalid player profile' using errcode = '22023';
    end if;
    p_profile := pg_catalog.jsonb_set(coalesce(p_profile, '{}'::jsonb), '{jersey_number}',
      coalesce(pg_catalog.to_jsonb(live_jersey), 'null'::jsonb), true);
  end if;
  -- Existing profile operations (including archiving) remain supported; this is
  -- not a second transfer route. Legacy player_save itself and its ACL are untouched.
  return public.player_save(p_id, p_club, p_row, p_profile);
end $checked$;

revoke all on function public.player_transfer_group(uuid, uuid, date, boolean, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.player_save_group_checked(uuid, uuid, jsonb, jsonb, uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.player_transfer_group(uuid, uuid, date, boolean, jsonb) to authenticated;
grant execute on function public.player_save_group_checked(uuid, uuid, jsonb, jsonb, uuid,boolean) to authenticated;
commit;
