-- 0401: перевод игрока в другую группу переносит и уже созданный абонемент СЛЕДУЮЩЕГО месяца.
-- Решение владельца 22.12.2026. Условия: docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md, T15-T17.
-- Было (0364): менялась только строка текущего месяца. Если январь сформирован в декабре, после перевода он оставался
-- в прежней группе, и долг за январь считался по ее цене.
-- Стало: для следующего месяца то же правило, что для текущего. Нет ни одной платежной операции за месяц: строка переходит
-- в новую группу (долг считается по цене группы строки), amount_due не меняется. Есть хотя бы одна операция, в том числе
-- частичная оплата или полное сторно: строка остается в своей группе. Предпросмотр и подтверждение учитывают обе строки.
-- Тело: 0364 плюс строки про следующий месяц. Права, search_path и security invoker прежние. Данные миграция не меняет:
-- уже переведенные раньше игроки не пересчитываются. Откат: db/ops/rollback-0401-transfer-next-month-subscription.sql.
begin;

do $guard$
begin
  if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.player_transfer_group(uuid,uuid,date,boolean,jsonb)')
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''), 'UTF8')), 'hex')
          in ('661ec3200f97937d71cf3d0c4f8a6900e5869362f3f0c556673eff8a7cd5f817', '25b2a9a93a29be6c75a30b242906357df563db22633df62cfeb2a2777b13d779')) then
    raise exception '0401: player_transfer_group is not the verified 0364 or 0401 version; stop and reconcile' using errcode = '55000';
  end if;
end $guard$;

create or replace function public.player_transfer_group(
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
  -- 0401: the next month row, if it was already formed, follows the same rule as the current one.
  v_next date := (v_month + interval '1 month')::date;
  nxt public.subscriptions; v_next_rows bigint; v_next_paid numeric; v_next_row text := 'none'; v_next_group uuid;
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
    select s.* into nxt from public.subscriptions s where s.player_id = p and s.month = v_next for update;
    select f.* into profile from public.player_profiles f where f.player_id = p for update;
  else
    select s.* into sub from public.subscriptions s where s.player_id = p and s.month = v_month;
    select s.* into nxt from public.subscriptions s where s.player_id = p and s.month = v_next;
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
  select count(*), coalesce(sum(x.amount), 0) into v_next_rows, v_next_paid
    from public.payments x where x.player_id = p and x.pay_month = v_next;
  if nxt.id is not null then
    v_next_row := case when v_next_rows > 0 then 'stays' else 'moves' end;
    v_next_group := case when v_next_row = 'stays' then nxt.group_id else new_group end;
  end if;
  v_reset := profile.jersey_number is not null and old_team is distinct from new_team;
  v_previous := pg_catalog.jsonb_build_array(prev.id, prev.group_id, prev.valid_from, prev.valid_to);
  v_expected := pg_catalog.jsonb_build_object(
    'v', 2, 'player', pl.id, 'club', pl.club_id, 'from', pl.group_id, 'to', new_group,
    'effective', v_d, 'today', today, 'month', v_month, 'old_team', old_team, 'new_team', new_team,
    'current_history', pg_catalog.jsonb_build_array(cur.id, cur.group_id, cur.valid_from, cur.valid_to),
    'previous_history', v_previous,
    'subscription', pg_catalog.jsonb_build_array(sub.id, sub.group_id, sub.amount_due, sub.discount, sub.written_off),
    'payment_rows', v_payment_rows, 'paid', v_paid,
    'next_month', v_next, 'next_subscription', pg_catalog.jsonb_build_array(nxt.id, nxt.group_id, nxt.amount_due, nxt.discount, nxt.written_off),
    'next_payment_rows', v_next_rows, 'next_paid', v_next_paid,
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
    if v_next_row = 'moves' then
      update public.subscriptions s set group_id = new_group where s.id = nxt.id;
      if not found then raise exception 'PLAYER_TRANSFER_PREVIEW_STALE' using errcode = '40001'; end if;
    end if;
    if v_d < today then perform public.player_group_since(p, v_d, true); end if;
  end if;

  return pg_catalog.jsonb_build_object('applied', apply, 'expectation', v_expected, 'from_group_id', pl.group_id,
    'to_group_id', new_group, 'date', v_d, 'current_since', cur.valid_from, 'month_row', v_row,
    'month_group_id', v_month_group, 'paid', v_paid, 'amount_due', sub.amount_due, 'jersey_reset', v_reset,
    'next_month', v_next, 'next_month_row', v_next_row, 'next_month_group_id', v_next_group, 'next_paid', v_next_paid);
end $transfer$;

commit;
