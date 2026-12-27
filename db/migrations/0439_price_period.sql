-- 0439: цена абонемента на период (несколько групп, месяцы «с» и «по») из приложения вместо SQL-скрипта.
-- Условия: docs/PRICE_PERIOD_ACCEPTANCE.md. Тесты: db/tests/rls_price_period_test.sql, db/tests/concurrency_price_period.sh.
-- Таблицы не меняются: период это строка prices с группой и valid_to (последний день месяца «по»); tariff_for уже берет ее на эти месяцы.
-- Требует 0429 (пояс клуба). Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0439-price-period.sql.

do $m$
begin
  if to_regprocedure('public.club_tz()') is null then raise exception '0439: сначала примените 0429'; end if;
end $m$;

-- Проверка входа. Группы своего клуба, с абонементом; месяцы первым числом, не раньше текущего, не больше 12.
create or replace function public.price_period_check(gids uuid[], m_from date, m_to date, amt numeric) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare club uuid := public.my_club(); cur date := date_trunc('month', public.tbilisi_day((select public.club_tz()), now()))::date;
begin
  if public.current_user_id() is null or not public.is_admin() or club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if gids is null or cardinality(gids) = 0 or cardinality(gids) > 100 then raise exception 'groups required' using errcode = '22023'; end if;
  if exists (select 1 from unnest(gids) x(id) where not exists (select 1 from public.groups g where g.id = x.id and g.club_id = club)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if exists (select 1 from public.groups g where g.id = any (gids) and not coalesce(g.has_subscription, lower(g.name) <> 'индивидуальные / вратарские')) then
    raise exception 'group has no subscription' using errcode = '22023';
  end if;
  if m_from is null or m_to is null or extract(day from m_from) <> 1 or extract(day from m_to) <> 1 or m_to < m_from or m_to > (m_from + interval '11 months')::date then
    raise exception 'invalid price period' using errcode = '22023';
  end if;
  if m_from < cur then raise exception 'price period in the past' using errcode = '22023'; end if;
  if amt is null or amt < 0 or amt > 10000000 then raise exception 'invalid price amount' using errcode = '22023'; end if;
  return club;
end $$;

-- Игроки групп по месяцам периода: строка абонемента, внесенное и что с ней будет.
-- kind: none строки нет; closed скидка или списание; paid есть оплата; manual сумма не по цене; auto пересчитывается.
create or replace function public.price_period_rows(club uuid, gids uuid[], m_from date, m_to date)
returns table (player_id uuid, full_name text, active boolean, group_id uuid, month date, sub_id uuid, amount_due numeric, tariff numeric, paid numeric, kind text)
language sql stable security definer set search_path = '' as $$
  with mon as (
    select (m_from + make_interval(months => i))::date as m
      from generate_series(0, 11) i where (m_from + make_interval(months => i))::date <= m_to
  ), tar as materialized (
    select g.id, mon.m, public.tariff_for(club, g.id, mon.m) as t from public.groups g cross join mon where g.id = any (gids) and g.club_id = club
  )
  select p.id, p.full_name, p.status = 'active', tar.id, tar.m, s.id, s.amount_due, tar.t, coalesce(pay.amt, 0),
         case when s.id is null then 'none'
              when s.discount or s.written_off or s.closed_kind is not null then 'closed'
              when coalesce(pay.amt, 0) <> 0 then 'paid'
              when s.amount_due <> coalesce(tar.t, 0) then 'manual'
              else 'auto' end
    from public.players p
    cross join mon
    left join public.subscriptions s on s.player_id = p.id and s.month = mon.m
    join tar on tar.id = coalesce(s.group_id, p.group_id) and tar.m = mon.m
    left join lateral (select sum(x.amount) as amt from public.payments x where x.player_id = p.id and x.pay_month = mon.m) pay on true
   where p.club_id = club
$$;

create or replace function public.price_period_preview(gids uuid[], m_from date, m_to date, amt numeric) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid := public.price_period_check(gids, m_from, m_to, amt); a numeric := round(amt, 2); m_end date := (m_to + interval '1 month - 1 day')::date; res jsonb;
begin
  with r as materialized (select * from public.price_period_rows(club, gids, m_from, m_to))
  select jsonb_build_object(
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('group_id', g.id, 'name', g.name,
                 'players', (select count(*) from public.players p where p.group_id = g.id and p.status = 'active'),
                 'price', public.tariff_for(club, g.id, m_from), 'after', public.tariff_for(club, g.id, (m_to + interval '1 month')::date),
                 'same', exists (select 1 from public.prices x where x.group_id = g.id and x.kind = 'subscription' and x.valid_from = m_from and x.valid_to = m_end and x.amount = a),
                 'conflict', (select min(x.valid_from) from public.prices x where x.group_id = g.id and x.kind = 'subscription' and x.valid_from between m_from and m_end
                                 and not (x.valid_from = m_from and x.valid_to is not distinct from m_end and x.amount = a))) order by g.name), '[]'::jsonb)
                 from public.groups g where g.id = any (gids) and g.club_id = club),
    'update', (select count(*) from r where r.kind = 'auto' and r.amount_due <> a),
    'closed', (select count(*) from r where r.kind = 'closed'),
    'manual', (select count(*) from r where r.kind = 'manual'),
    'payers', (select coalesce(jsonb_agg(jsonb_build_object('name', r.full_name, 'group', g.name, 'month', r.month, 'paid', r.paid,
                 'debt_now', case when r.kind = 'closed' then 0 else greatest(coalesce(r.tariff, 0) - r.paid, 0) end,
                 'debt_after', case when r.kind = 'closed' then 0 else greatest(a - r.paid, 0) end,
                 'over', greatest(r.paid - a, 0)) order by g.name, r.full_name, r.month), '[]'::jsonb)
                 from r join public.groups g on g.id = r.group_id where r.paid <> 0)) into res;
  return res;
end $$;

create or replace function public.price_period_set(gids uuid[], m_from date, m_to date, amt numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid := public.price_period_check(gids, m_from, m_to, amt); a numeric := round(amt, 2); m_end date := (m_to + interval '1 month - 1 day')::date;
        bad text; todo uuid[]; log_rows jsonb; n_rows int := 0; n_prices int := 0; locked uuid[];
begin
  perform pg_advisory_xact_lock(hashtextextended('price_period|' || club, 0));
  -- игроки: ждем начатые платежи, переводы и создание абонементов месяца (0400) и не даем начать новые до конца
  select array_agg(x.id) into locked from (select p.id from public.players p where p.club_id = club order by p.id for update) x;
  select string_agg(g.name, ', ' order by g.name) into bad from public.groups g
   where g.id = any (gids) and exists (select 1 from public.prices x where x.group_id = g.id and x.kind = 'subscription' and x.valid_from between m_from and m_end
                                          and not (x.valid_from = m_from and x.valid_to is not distinct from m_end and x.amount = a));
  if bad is not null then raise exception 'price period conflict: %', bad using errcode = '22023'; end if;
  -- только группы, где этой цены еще нет: повтор ничего не меняет
  select array_agg(distinct x.id) into todo from unnest(gids) x(id)
   where not exists (select 1 from public.prices p where p.group_id = x.id and p.kind = 'subscription' and p.valid_from = m_from and p.valid_to = m_end and p.amount = a);
  if todo is not null then
    -- строки пересчитываем до записи цены: сравнение «сумма по цене» идет с прежней ценой
    with r as (select * from public.price_period_rows(club, todo, m_from, m_to) x where x.kind = 'auto' and x.amount_due <> a),
         u as (update public.subscriptions s set amount_due = a from r where s.id = r.sub_id returning s.id)
    select count(*)::int, coalesce(jsonb_agg(jsonb_build_object('id', r.sub_id, 'before', r.amount_due)), '[]'::jsonb) into n_rows, log_rows from r join u on u.id = r.sub_id;
    insert into public.prices (club_id, group_id, kind, amount, valid_from, valid_to) select club, x.id, 'subscription', a, m_from, m_end from unnest(todo) x(id);
    get diagnostics n_prices = row_count;
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (public.current_user_id(), 'price_period_set', 'prices', club, jsonb_build_object('groups', to_jsonb(todo), 'from', m_from, 'to', m_to, 'amount', a, 'rows', log_rows));
  end if;
  return jsonb_build_object('groups', n_prices, 'rows', n_rows);
end $$;

-- Отмена: ids строк prices. Будущий период удаляется, идущий обрывается концом прошлого месяца.
create or replace function public.price_period_cancel(ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid := public.my_club(); cur date := date_trunc('month', public.tbilisi_day((select public.club_tz()), now()))::date;
        pr record; subs uuid[]; one uuid[]; log_rows jsonb; log_prices jsonb := '[]'::jsonb; n_rows int := 0; n int := 0; locked uuid[];
begin
  if public.current_user_id() is null or not public.is_admin() or club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if ids is null or cardinality(ids) = 0 or cardinality(ids) > 100 then raise exception 'price period not found' using errcode = '22023'; end if;
  -- чужая цена отклоняется; уже удаленная пропускается, чтобы повтор после обрыва связи не давал ошибку
  if exists (select 1 from public.prices x where x.id = any (ids) and x.club_id <> club) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('price_period|' || club, 0));
  select array_agg(x.id) into locked from (select p.id from public.players p where p.club_id = club order by p.id for update) x;
  for pr in select x.* from public.prices x where x.id = any (ids) and x.club_id = club and x.kind = 'subscription' and x.group_id is not null
               and x.valid_to is not null and x.valid_to >= cur order by x.id for update loop
    -- строки с суммой периода в месяцах, где действует именно эта цена
    select array_agg(r.sub_id) into one
      from public.price_period_rows(club, array[pr.group_id], greatest(date_trunc('month', pr.valid_from)::date, cur), date_trunc('month', pr.valid_to)::date) r
     where r.kind = 'auto' and r.amount_due = pr.amount
       and not exists (select 1 from public.prices y where y.group_id = pr.group_id and y.kind = 'subscription' and y.id <> pr.id
                          and y.valid_from > pr.valid_from and y.valid_from <= r.month and (y.valid_to is null or y.valid_to >= r.month));
    subs := coalesce(subs, '{}') || coalesce(one, '{}');
    log_prices := log_prices || jsonb_build_array(to_jsonb(pr));
    if pr.valid_from >= cur then delete from public.prices where id = pr.id;
    else update public.prices set valid_to = cur - 1 where id = pr.id; end if;
    n := n + 1;
  end loop;
  if n > 0 then
    with r as (select s.id, s.amount_due, coalesce(public.tariff_for(club, coalesce(s.group_id, p.group_id), s.month), 0) as t
                 from public.subscriptions s join public.players p on p.id = s.player_id where s.id = any (subs)),
         u as (update public.subscriptions s set amount_due = r.t from r where s.id = r.id and s.amount_due <> r.t returning s.id)
    select count(*)::int, coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'before', r.amount_due, 'after', r.t)), '[]'::jsonb) into n_rows, log_rows from r join u on u.id = r.id;
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
      values (public.current_user_id(), 'price_period_cancel', 'prices', club, jsonb_build_object('prices', log_prices), jsonb_build_object('rows', log_rows));
  end if;
  return jsonb_build_object('groups', n, 'rows', n_rows);
end $$;

revoke execute on function public.price_period_check(uuid[], date, date, numeric), public.price_period_rows(uuid, uuid[], date, date) from public, anon, authenticated;
revoke execute on function public.price_period_preview(uuid[], date, date, numeric), public.price_period_set(uuid[], date, date, numeric), public.price_period_cancel(uuid[]) from public, anon;
grant execute on function public.price_period_preview(uuid[], date, date, numeric), public.price_period_set(uuid[], date, date, numeric), public.price_period_cancel(uuid[]) to authenticated;
