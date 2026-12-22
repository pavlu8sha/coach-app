-- #700 PR-2: взнос обычного (legacy) матча сохраняется одной транзакцией.
-- Раньше экран вызывал match_fee_add, затем match_set_fee; сбой второго вызова оставлял частичный результат.
-- Правила прежние (0303, 0304, 0306): права match_assert_fees, игроки клуба матча, оплаченные и с платежами не меняются,
-- матч с подтверждением и гостевой взнос чемпионата запрещены. Порядок блокировок 0303: матч, затем строки взноса по player_id.
-- p_expected: состав взноса, который видел клиент ({player_id: сумма}); расхождение = 40001, ничего не пишется.
begin;

create or replace function public.match_fee_save(m uuid, ids uuid[], amt numeric, p_expected jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare mt public.matches; n int;
begin
  perform public.match_assert_fees(m);
  select * into mt from public.matches where id = m for update;
  if mt.id is null then raise exception 'match not found' using errcode = 'P0002'; end if;
  if public.champ_guest_scope(m, false) then raise exception 'use guest fee assignment' using errcode = '22023'; end if;
  if mt.lifecycle_status <> 'legacy' or exists (select 1 from public.match_invitations i where i.match_id = m) then
    raise exception 'fee is managed in match details' using errcode = '22023';
  end if;
  if amt is null or amt < 0 or amt = 'NaN'::numeric then raise exception 'invalid fee'; end if;
  if p_expected is null or jsonb_typeof(p_expected) <> 'object' then
    raise exception 'invalid expected fees' using errcode = '22023';
  end if;
  perform 1 from public.match_fees f where f.match_id = m order by f.player_id for update;
  -- Снимок клиента должен совпасть с текущим составом и суммами: иначе это чужие свежие изменения.
  if exists (
    select 1
      from (select f.player_id::text pid, f.amount from public.match_fees f where f.match_id = m) cur
      full join (select e.key pid, e.value from jsonb_each(p_expected) e) exp on exp.pid = cur.pid
     where cur.pid is null or exp.pid is null or jsonb_typeof(exp.value) <> 'number'
        or (exp.value #>> '{}')::numeric <> cur.amount
  ) then
    raise exception 'match fees changed' using errcode = '40001';
  end if;
  insert into public.match_fees (match_id, player_id, amount)
    select m, p.id, amt from public.players p where p.id = any (coalesce(ids, '{}'::uuid[])) and p.club_id = mt.club_id
    on conflict do nothing;
  get diagnostics n = row_count;
  update public.match_fees f set amount = amt
   where f.match_id = m and not f.paid and f.amount is distinct from amt
     and not exists (select 1 from public.match_payments p where p.match_id = m and p.player_id = f.player_id);
  return n;
end $$;

revoke execute on function public.match_fee_save(uuid, uuid[], numeric, jsonb) from public, anon;
grant execute on function public.match_fee_save(uuid, uuid[], numeric, jsonb) to authenticated;

commit;
