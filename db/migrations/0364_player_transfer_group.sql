-- 0364 (docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md, T1-T14): перевод игрока в другую группу с датой, предпросмотром и правилом месяца.
-- player_transfer_group(p, new_group, d, apply, expect): только администратор своего клуба; apply = false: предпросмотр без изменений и с токеном состояния (state); apply = true требует expect = токен предпросмотра, иначе 22023 preview required / 40001 state changed.
-- Применение: players.group_id (триггеры 0120 историю групп с сегодняшнего дня и 0209 сброс номера при смене команды работают как раньше),
-- строка абонемента текущего месяца уходит в новую группу только если за этот месяц нет платежей (pay_month, отмены с минусом учитываются), иначе остаётся в старой (платежи не меняются);
-- d раньше сегодня: граница сдвигается штатной player_group_since (0219), баллы за [d, сегодня) пересоздаются.
-- Таблицы, RLS и существующие функции не меняются. Откат: db/ops/rollback-0364-player-transfer-group.sql. Применять целиком, сначала db/ops/preflight.sql.
create or replace function player_transfer_group(p uuid, new_group uuid, d date default null, apply boolean default false, expect text default null) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  pl players; cur player_group_history; today date := tbilisi_day(now()); v_d date;
  v_month date := date_trunc('month', tbilisi_day(now()))::date;
  sub subscriptions; v_paid numeric := 0; v_ops int := 0; v_state text; v_row text := 'none'; v_reset boolean := false;
  old_team text; new_team text; has_jersey boolean := false;
begin
  if current_user_id() is null or not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_group is null then raise exception 'group required' using errcode = '22023'; end if;
  v_d := coalesce(d, today);
  select * into pl from players where id = p for update;
  if pl.id is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if club_event_current_club() is null or pl.club_id is distinct from club_event_current_club() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from groups g where g.id = new_group and g.club_id = pl.club_id) then raise exception 'group belongs to another club' using errcode = '42501'; end if;
  if pl.group_id is not distinct from new_group then raise exception 'same group' using errcode = '22023'; end if;
  if v_d > today then raise exception 'date in future' using errcode = '22023'; end if;
  select * into cur from player_group_history where player_id = p and valid_to is null;
  if cur.id is not null and cur.group_id is not distinct from pl.group_id and (v_d < cur.valid_from or (v_d = cur.valid_from and v_d <> today)) then
    raise exception 'date before group start' using errcode = '22023';
  end if;

  -- строка месяца блокируется: параллельное изменение абонемента ждёт; решение по месяцу принимается по ФАКТУ операций оплаты
  -- (число записей журнала за месяц, включая отмены), а не по сумме: платёж и отмена в ноль тоже считаются операциями
  select * into sub from subscriptions where player_id = p and month = v_month for update;
  select count(*)::int, coalesce(sum(amount), 0) into v_ops, v_paid from payments where player_id = p and pay_month = v_month;
  if sub.id is not null then
    v_row := case when v_ops > 0 then 'stays' else 'moves' end;
  end if;
  select player_team(g.name) into old_team from groups g where g.id = pl.group_id;
  select player_team(g.name) into new_team from groups g where g.id = new_group;
  select exists (select 1 from player_profiles pp where pp.player_id = p and pp.jersey_number is not null) into has_jersey;
  v_reset := has_jersey and old_team is distinct from new_team;

  -- состояние, на которое смотрел администратор: группы, строка месяца, число и сумма операций, дата и целевая группа
  v_state := md5(jsonb_build_array(pl.group_id, new_group, v_d, cur.id, cur.valid_from, sub.id, sub.group_id, sub.amount_due, v_ops, v_paid, v_reset)::text);

  if apply then
    if expect is null then raise exception 'preview required' using errcode = '22023'; end if;
    if expect is distinct from v_state then raise exception 'state changed' using errcode = '40001'; end if;
    update players set group_id = new_group where id = p;
    if v_row = 'moves' then update subscriptions set group_id = new_group where id = sub.id; end if;
    if v_d < today then perform player_group_since(p, v_d, true); end if;
  end if;

  return jsonb_build_object('from_group_id', pl.group_id, 'to_group_id', new_group, 'date', v_d, 'current_since', cur.valid_from,
                            'month_row', v_row, 'paid', v_paid, 'ops', v_ops, 'state', v_state, 'amount_due', sub.amount_due, 'jersey_reset', v_reset);
end $$;
revoke execute on function player_transfer_group(uuid, uuid, date, boolean, text) from public, anon;
grant execute on function player_transfer_group(uuid, uuid, date, boolean, text) to authenticated;
