-- 0242: #269 PR-B. Подтверждённые поступления для Owner, только чтение. Условия: docs/acceptance/owner-finance-269-pr-b-2026-12-04.md (Ф1–Ф16).
-- Что делает:
--  * owner_private.income_guard(from, to): единая проверка «вошёл, активный Owner, период допустим»; возвращает клубы владельца из реестра PR-A (0240);
--  * owner_private.income_rows(clubs, from, to): единый набор денежных строк пяти журналов (абонемент, сборы, матчи, турниры, услуги);
--  * public.owner_income_summary(from, to) и public.owner_income_list(from, to, direction, limit, offset): jsonb для будущего экрана.
-- Чего нет: записи данных, динамического SQL, обработчиков исключений (ошибка источника не превращается в 0), расходов, прибыли, баланса,
-- изменения прав и политик существующих таблиц и функций, назначения Owner (seed).
-- Все функции: SECURITY DEFINER, STABLE, search_path = '' (пусто), объекты только с квалификацией схемой, субъект только из public.current_user_id().
-- Права: у public, anon, authenticated, service_role нет ничего на owner_private; два публичных RPC исполняет только authenticated.
-- Клуб платежа выводится: абонемент и услуги по players.club_id, сборы по camps.club_id, матчи по matches.club_id, турниры по tournaments.club_id.
-- Деньгами считаются только строки журналов; service_payments.op = 'opening_balance' (входящий остаток) и нулевые суммы не учитываются.

create or replace function owner_private.income_guard(p_from date, p_to date) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; c uuid[];
begin
  uid := public.current_user_id();
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select coalesce(array_agg(g.club_id order by g.club_id), '{}') into c
    from owner_private.grants g where g.user_id = uid and g.role = 'owner' and g.revoked_at is null;
  if coalesce(array_length(c, 1), 0) = 0 then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 400 then
    raise exception 'bad period' using errcode = '22023';
  end if;
  return c;
end $$;

create or replace function owner_private.income_rows(p_clubs uuid[], p_from date, p_to date)
returns table (source text, source_id uuid, club_id uuid, player_id uuid, player_name text, event_id uuid, kind text, op text,
               direction text, amount numeric, paid_on date, method text, cancels uuid, recorded_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.source, r.source_id, r.club_id, r.player_id, r.player_name, r.event_id, r.kind, r.op,
         case when r.amount > 0 then 'receipt' else 'reversal' end, r.amount, r.paid_on, r.method, r.cancels, r.recorded_at
  from (
    select 'subscription'::text as source, p.id as source_id, pl.club_id, p.player_id, pl.full_name as player_name,
           p.subscription_id as event_id, null::text as kind, null::text as op,
           p.amount, p.paid_on, p.method, p.cancels, p.recorded_at
      from public.payments p join public.players pl on pl.id = p.player_id
    union all
    select 'camp', cp.id, c.club_id, cp.player_id, pl.full_name, cp.camp_id, cp.kind, null,
           cp.amount, cp.paid_on, cp.method, null::uuid, cp.recorded_at
      from public.camp_payments cp join public.camps c on c.id = cp.camp_id join public.players pl on pl.id = cp.player_id
    union all
    select 'match', mp.id, m.club_id, mp.player_id, pl.full_name, mp.match_id, null, null,
           mp.amount, mp.paid_on, mp.method, mp.cancels, mp.recorded_at
      from public.match_payments mp join public.matches m on m.id = mp.match_id join public.players pl on pl.id = mp.player_id
    union all
    select 'tournament', tp.id, t.club_id, tp.player_id, pl.full_name, tp.tournament_id, null, null,
           tp.amount, tp.paid_on, tp.method, tp.cancels, tp.recorded_at
      from public.tournament_payments tp join public.tournaments t on t.id = tp.tournament_id join public.players pl on pl.id = tp.player_id
    union all
    select 'service', sp.id, pl.club_id, sp.player_id, pl.full_name, sp.ref_id, sp.kind, sp.op,
           sp.amount, sp.paid_on, sp.method, sp.cancels, sp.recorded_at
      from public.service_payments sp join public.players pl on pl.id = sp.player_id
     where sp.op in ('payment', 'reversal', 'refund')
  ) r
  where r.club_id = any (p_clubs) and r.paid_on between p_from and p_to and r.amount <> 0
$$;

create or replace function public.owner_income_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid[]; srcs jsonb; flags jsonb; legacy int;
begin
  c := owner_private.income_guard(p_from, p_to);
  select coalesce(jsonb_agg(jsonb_build_object(
      'club_id', q.club_id, 'source', q.source,
      'receipts_count', q.rc, 'receipts_sum', q.rs, 'reversals_count', q.vc, 'reversals_sum', q.vs, 'total_sum', q.rs + q.vs
    ) order by q.club_id, q.source), '[]'::jsonb),
    coalesce(sum(q.lg), 0)::int
  into srcs, legacy
  from (
    select r.club_id, r.source,
           count(*) filter (where r.amount > 0) as rc, coalesce(sum(r.amount) filter (where r.amount > 0), 0) as rs,
           count(*) filter (where r.amount < 0) as vc, coalesce(sum(r.amount) filter (where r.amount < 0), 0) as vs,
           count(*) filter (where r.recorded_at is null) as lg
      from owner_private.income_rows(c, p_from, p_to) r
     group by r.club_id, r.source
  ) q;
  flags := jsonb_build_object(
    'match', (select count(*) from public.match_fees f join public.matches m on m.id = f.match_id
               where m.club_id = any (c) and f.paid
                 and not exists (select 1 from public.match_payments p where p.match_id = f.match_id and p.player_id = f.player_id)),
    'tournament', (select count(*) from public.tournament_fees f join public.tournaments t on t.id = f.tournament_id
               where t.club_id = any (c) and f.paid
                 and not exists (select 1 from public.tournament_payments p where p.tournament_id = f.tournament_id and p.player_id = f.player_id)),
    'individual', (select count(*) from public.individual_bookings b join public.individual_sessions s on s.id = b.session_id
               where s.club_id = any (c) and b.paid
                 and not exists (select 1 from public.service_payments p where p.kind = 'individual' and p.ref_id = b.session_id
                                  and p.player_id = b.player_id and p.op in ('payment', 'reversal', 'refund'))),
    'extra', (select count(*) from public.extra_bookings b join public.extra_sessions s on s.id = b.session_id
               where s.club_id = any (c) and b.paid
                 and not exists (select 1 from public.service_payments p where p.kind = 'extra' and p.ref_id = b.session_id
                                  and p.player_id = b.player_id and p.op in ('payment', 'reversal', 'refund'))));
  return jsonb_build_object('from', p_from, 'to', p_to, 'sources', srcs, 'paid_flags_without_money', flags,
                            'currency_not_stored', true, 'branch_unknown', true, 'legacy_without_recorded_at', legacy);
end $$;

create or replace function public.owner_income_list(p_from date, p_to date, p_direction text default null, p_limit int default 200, p_offset int default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid[]; total int; rws jsonb;
begin
  c := owner_private.income_guard(p_from, p_to);
  if p_direction is not null and p_direction not in ('receipt', 'reversal') then raise exception 'bad direction' using errcode = '22023'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 or p_offset is null or p_offset < 0 then raise exception 'bad paging' using errcode = '22023'; end if;
  select count(*)::int into total from owner_private.income_rows(c, p_from, p_to) r where p_direction is null or r.direction = p_direction;
  select coalesce(jsonb_agg(jsonb_build_object(
      'source', x.source, 'source_id', x.source_id, 'club_id', x.club_id, 'player_id', x.player_id, 'player_name', x.player_name,
      'event_id', x.event_id, 'kind', x.kind, 'op', x.op, 'direction', x.direction, 'amount', x.amount, 'paid_on', x.paid_on,
      'method', x.method, 'cancels', x.cancels, 'recorded_at', x.recorded_at
    ) order by x.paid_on desc, x.source, x.source_id), '[]'::jsonb)
  into rws
  from (
    select r.* from owner_private.income_rows(c, p_from, p_to) r
     where p_direction is null or r.direction = p_direction
     order by r.paid_on desc, r.source, r.source_id
     limit p_limit offset p_offset
  ) x;
  return jsonb_build_object('from', p_from, 'to', p_to, 'total_count', total, 'limit', p_limit, 'offset', p_offset, 'rows', rws);
end $$;

-- Права явными REVOKE (не зависят от привилегий по умолчанию Supabase).
revoke all on function owner_private.income_guard(date, date), owner_private.income_rows(uuid[], date, date) from public, anon, authenticated, service_role;
revoke all on function public.owner_income_summary(date, date), public.owner_income_list(date, date, text, int, int) from public, anon, authenticated, service_role;
grant execute on function public.owner_income_summary(date, date), public.owner_income_list(date, date, text, int, int) to authenticated;
