-- 0234: администратор задаёт взнос за матч с подтверждением после его начала. Условия: docs/MATCH_FEE_AFTER_START_ACCEPTANCE.md.
-- match_rsvp_update после начала матча отвечает «match already started», поэтому забытую сумму задать было нельзя.
-- Функция меняет matches.fee и создаёт взнос только игравшим (match_players.played); существующие оплаченные, со скидкой и ручные строки не трогает.
-- Откат: db/ops/rollback-0234-match-fee-set-started.sql.
create or replace function match_fee_set_started(m uuid, p_fee numeric) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt matches; uclub uuid; n int := 0; old_fee numeric;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  -- сумма: не NULL, не NaN, от 0,01 до 99 999 999,99 (numeric(10,2)); округляется до копеек до всех сравнений (ревью тестировщика, D1)
  if p_fee is null or p_fee = 'NaN'::numeric or p_fee < 0.01 or p_fee >= 100000000 then raise exception 'bad fee' using errcode = '22023'; end if;
  p_fee := round(p_fee, 2);
  if p_fee < 0.01 then raise exception 'bad fee' using errcode = '22023'; end if;
  select * into mt from matches where id = m for update;
  if mt.id is null then raise exception 'match not found' using errcode = 'P0002'; end if;
  uclub := club_event_current_club();
  if uclub is distinct from mt.club_id and (uclub is not null or not is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if mt.lifecycle_status is distinct from 'published' then raise exception 'match is not published' using errcode = '55000'; end if;
  if clock_timestamp() < mt.starts_at then raise exception 'match not started' using errcode = '55000'; end if;
  if not rsvp_fee_allowed(mt.kind, mt.tournament_id) then raise exception 'fee not allowed' using errcode = '22023'; end if;
  -- строки взносов блокируются в порядке player_id, как в match_pay (0232): параллельная оплата либо уже зафиксирована и видна проверке «нет оплат», либо ждёт (ревью тестировщика, D2)
  perform 1 from match_fees where match_id = m order by player_id for update;
  old_fee := mt.fee;
  if old_fee is distinct from p_fee then
    update matches set fee = p_fee where id = m;
    if old_fee is not null then
      update match_fees f set amount = p_fee
       where f.match_id = m and not f.paid and f.amount = old_fee
         and not exists (select 1 from match_payments p where p.match_id = m and p.player_id = f.player_id)
         and not exists (select 1 from fee_discount_log l where l.kind = 'match' and l.ref_id = m and l.player_id = f.player_id);
    end if;
  end if;
  insert into match_fees (match_id, player_id, amount)
    select m, mp.player_id, p_fee from match_players mp join players pl on pl.id = mp.player_id
     where mp.match_id = m and mp.played and pl.club_id = mt.club_id
    on conflict do nothing;
  get diagnostics n = row_count;
  if old_fee is distinct from p_fee then
    perform rsvp_log(mt, 'details_changed', jsonb_build_object('before', jsonb_build_object('fee', old_fee), 'after', jsonb_build_object('fee', p_fee), 'after_start', true, 'created', n));
  end if;
  return n;
end $$;
revoke execute on function match_fee_set_started(uuid, numeric) from public, anon;
grant execute on function match_fee_set_started(uuid, numeric) to authenticated;
