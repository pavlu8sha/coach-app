-- 0276: #1025 PR-1. Строки method = 'import' (техническая материализация старого paid, 0071) не деньги; диагностика paid-флагов по шести видам.
-- Условия: docs/acceptance/owner-finance-1025-import-not-money-2026-12-11.md (Р1–Р9). Тесты: db/tests/rls_owner_income_import_test.sql.
-- Что меняется (только пересоздаются функции, данные не трогаются):
--  * owner_private.income_rows (последнее определение 0242): из match_payments и tournament_payments исключены method = 'import'.
--    Сводка, список (0242), разрезы (0243), отчёт (0267), бюджет (0269), направления (0272) берут строки из income_rows и согласуются сами;
--  * public.cash_report и public.cash_day_service (последнее определение 0210): те же исключения, остальное без изменений;
--  * public.owner_income_summary (0242): paid_flags_without_money получает ключи visit и own_visit, добавлено paid_flags_info
--    ({вид: {count, sum}, total: {count, sum}}); суммы информационные (сумма обязательства/сохранённой оплаты), в денежные итоги не входят.
-- Не меняется: tp_paid/mp_paid/*_fee_recalc/paid (историческая закрытость), строки import в таблицах, права и сигнатуры функций,
-- match_payments_list/event_payments (показывают method и comment «Оплата из импорта» как раньше).
-- Нет backfill, изменений paid-флагов, создания и удаления денежных операций. Откат: db/ops/rollback-0276-import-not-money.sql.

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
     where mp.method is distinct from 'import' -- 0276 (#1025): техническая строка 0071 не деньги
    union all
    select 'tournament', tp.id, t.club_id, tp.player_id, pl.full_name, tp.tournament_id, null, null,
           tp.amount, tp.paid_on, tp.method, tp.cancels, tp.recorded_at
      from public.tournament_payments tp join public.tournaments t on t.id = tp.tournament_id join public.players pl on pl.id = tp.player_id
     where tp.method is distinct from 'import' -- 0276 (#1025)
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
declare c uuid[]; srcs jsonb; flags jsonb; info jsonb; legacy int;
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
  -- Исторические отметки «оплачено» без реальной денежной операции (за всё время). Нулевые и бесплатные закрытия не считаются.
  -- match/tournament: строка method = 'import' подтверждением денег не считается; реальная операция (в том числе сторно) снимает отметку.
  with f as (
    select 'match'::text as kind, x.amount as amt
      from public.match_fees x join public.matches m on m.id = x.match_id
     where m.club_id = any (c) and x.paid and x.amount > 0
       and not exists (select 1 from public.match_payments p where p.match_id = x.match_id and p.player_id = x.player_id and p.method is distinct from 'import')
    union all
    select 'tournament', x.amount
      from public.tournament_fees x join public.tournaments t on t.id = x.tournament_id
     where t.club_id = any (c) and x.paid and x.amount > 0
       and not exists (select 1 from public.tournament_payments p where p.tournament_id = x.tournament_id and p.player_id = x.player_id and p.method is distinct from 'import')
    union all
    select 'individual', b.amount
      from public.individual_bookings b join public.individual_sessions s on s.id = b.session_id
     where s.club_id = any (c) and b.paid and b.amount > 0
       and not exists (select 1 from public.service_payments p where p.kind = 'individual' and p.ref_id = b.session_id
                        and p.player_id = b.player_id and p.op in ('payment', 'reversal', 'refund'))
    union all
    select 'extra', coalesce(b.paid_amount, s.amount)
      from public.extra_bookings b join public.extra_sessions s on s.id = b.session_id
     where s.club_id = any (c) and b.paid and coalesce(b.paid_amount, s.amount) > 0
       and not exists (select 1 from public.service_payments p where p.kind = 'extra' and p.ref_id = b.session_id
                        and p.player_id = b.player_id and p.op in ('payment', 'reversal', 'refund'))
    union all
    select 'visit', coalesce(g.paid_amount, g.amount)
      from public.session_guests g join public.players pl on pl.id = g.player_id
     where pl.club_id = any (c) and g.paid and coalesce(g.paid_amount, g.amount) > 0
       and not exists (select 1 from public.service_payments p where p.kind = 'visit' and p.ref_id = g.session_id
                        and p.player_id = g.player_id and p.op in ('payment', 'reversal', 'refund'))
    union all
    select 'own_visit', coalesce(v.paid_amount, v.amount)
      from public.own_visits v join public.players pl on pl.id = v.player_id
     where pl.club_id = any (c) and v.paid and coalesce(v.paid_amount, v.amount) > 0
       and not exists (select 1 from public.service_payments p where p.kind = 'own_visit' and p.ref_id = v.session_id
                        and p.player_id = v.player_id and p.op in ('payment', 'reversal', 'refund'))
  ), k as (
    select kk.kind, count(f.kind) as n, coalesce(sum(f.amt), 0) as s
      from (values ('match'), ('tournament'), ('individual'), ('extra'), ('visit'), ('own_visit')) kk(kind)
      left join f on f.kind = kk.kind group by kk.kind
  )
  select (select jsonb_object_agg(k.kind, k.n) from k),
         (select jsonb_object_agg(k.kind, jsonb_build_object('count', k.n, 'sum', k.s)) from k)
           || jsonb_build_object('total', jsonb_build_object('count', (select sum(k.n) from k), 'sum', (select sum(k.s) from k)))
    into flags, info;
  return jsonb_build_object('from', p_from, 'to', p_to, 'sources', srcs, 'paid_flags_without_money', flags, 'paid_flags_info', info,
                            'currency_not_stored', true, 'branch_unknown', true, 'legacy_without_recorded_at', legacy);
end $$;

CREATE OR REPLACE FUNCTION public.cash_report(p_from date, p_to date, p_location text DEFAULT NULL::text, p_staff uuid DEFAULT NULL::uuid, p_method text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare res jsonb;
begin
  if not is_admin() and not has_location_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'bad period' using errcode = '22023'; end if;

  with src as (
    select 'Абонемент' as kind, p.id, p.player_id, p.amount, p.paid_on, p.method, p.recorded_by, p.recorded_at, gr.location as location
      from payments p join players pl on pl.id = p.player_id left join groups gr on gr.id = pl.group_id
    union all
    select 'Сбор', c.id, c.player_id, c.amount, c.paid_on, c.method, c.recorded_by, c.recorded_at, cm.location
      from camp_payments c left join camps cm on cm.id = c.camp_id
    union all
    select 'Взнос матча', m.id, m.player_id, m.amount, m.paid_on, m.method, m.recorded_by, m.recorded_at, null
      from match_payments m
     where m.method is distinct from 'import' -- 0276 (#1025): техническая строка 0071 не деньги
    union all
    select 'Взнос события', t.id, t.player_id, t.amount, t.paid_on, t.method, t.recorded_by, t.recorded_at, null
      from tournament_payments t
     where t.method is distinct from 'import' -- 0276 (#1025)
    union all
    select case sp.kind when 'equipment' then 'Экипировка' when 'individual' then 'Индивидуальное' when 'visit' then 'Доп. посещение' when 'own_visit' then 'Оплата за визит' when 'event' then 'Мероприятие' else 'Доп. занятие' end,
           sp.id, sp.player_id, sp.amount, sp.paid_on, sp.method, sp.recorded_by, sp.recorded_at,
           case sp.kind when 'equipment' then (select eo.location from equipment_orders eo where eo.id = sp.ref_id)
                        when 'extra' then (select es.place from extra_sessions es where es.id = sp.ref_id)
                        when 'visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id)
                        when 'own_visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id) end
      from service_payments sp
     where sp.op <> 'opening_balance' and (sp.kind <> 'event' or exists (select 1 from club_events ce where ce.id = sp.ref_id and ce.club_id = club_event_current_club())) -- 0188: остатки до начала учёта не деньги периода; 0210: платежи мероприятий только своего клуба
  ), rows_f as (
    select s.*, case when s.method in ('Наличные', 'Перевод') then s.method else 'не указан' end as method_key
      from src s
     where s.paid_on between p_from and p_to
       and (p_location is null or s.location = p_location)
       and (p_staff is null or s.recorded_by = p_staff)
       and (is_admin() or (s.recorded_by = current_user_id()
                           and s.location in (select la.location from location_admins la where la.user_id = current_user_id())))
  ), rows_m as (
    select * from rows_f where p_method is null or method_key = p_method
  )
  select jsonb_build_object(
    'total', coalesce((select sum(amount) from rows_m), 0),
    'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', method_key, 'sum', sm) order by method_key)
                             from (select method_key, sum(amount) sm from rows_m group by method_key) x), '[]'::jsonb),
    'by_staff', coalesce((select jsonb_agg(jsonb_build_object('staff_id', staff_id, 'name', staff_name, 'sum', sm) order by staff_name)
                            from (select r.recorded_by as staff_id, coalesce(u.display_name, 'не указан') as staff_name, sum(r.amount) sm
                                    from rows_m r left join users u on u.id = r.recorded_by
                                   group by r.recorded_by, u.display_name) x), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
                        'id', r.id, 'kind', r.kind, 'player', pl.full_name, 'amount', r.amount, 'paid_on', r.paid_on,
                        'method', r.method_key, 'staff', coalesce(u.display_name, 'не указан'), 'recorded_at', r.recorded_at,
                        'location', r.location)
                       order by r.paid_on, r.recorded_at nulls last, r.id)
                     from rows_m r join players pl on pl.id = r.player_id left join users u on u.id = r.recorded_by), '[]'::jsonb)
  ) into res;
  return res;
end $function$;

CREATE OR REPLACE FUNCTION public.cash_day_service(p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_admin() and not has_location_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'method', x.method, 'what', x.what,
                                        'player_id', x.player_id, 'full_name', x.full_name, 'recorded_at', x.recorded_at,
                                        'detail', x.detail)
                     order by x.recorded_at nulls last, x.id)
      from (
        select sp.id, sp.amount, sp.method, sp.player_id, pl.full_name, sp.recorded_at,
               case sp.kind when 'equipment' then 'Экипировка' when 'individual' then 'Индивидуальное' when 'visit' then 'Доп. посещение' when 'own_visit' then 'Оплата за визит' when 'event' then 'Мероприятие' else 'Доп. занятие' end as what,
               case sp.kind when 'equipment' then (select eo.location from equipment_orders eo where eo.id = sp.ref_id)
                            when 'extra' then (select es.place from extra_sessions es where es.id = sp.ref_id)
                            when 'visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id)
                        when 'own_visit' then (select vg.location from sessions vs join groups vg on vg.id = vs.group_id where vs.id = sp.ref_id) end as loc,
               case when sp.kind = 'event' then (select ce.name from club_events ce where ce.id = sp.ref_id) end as detail
          from service_payments sp join players pl on pl.id = sp.player_id
         where sp.paid_on = p_day and sp.op <> 'opening_balance' and (sp.kind <> 'event' or exists (select 1 from club_events ce where ce.id = sp.ref_id and ce.club_id = club_event_current_club())) -- 0188: остатки до начала учёта не деньги дня; 0210: платежи мероприятий только своего клуба
        union all
        select mp.id, mp.amount, mp.method, mp.player_id, pl.full_name, mp.recorded_at,
               'Взнос матча', null::text,
               concat_ws(' ', to_char(m.played_on, 'DD.MM'), nullif(m.opponent, ''))
          from match_payments mp join players pl on pl.id = mp.player_id join matches m on m.id = mp.match_id
         where mp.paid_on = p_day and mp.method is distinct from 'import' -- 0276 (#1025)
        union all
        select tp.id, tp.amount, tp.method, tp.player_id, pl.full_name, tp.recorded_at,
               'Взнос события', null::text, t.name
          from tournament_payments tp join players pl on pl.id = tp.player_id join tournaments t on t.id = tp.tournament_id
         where tp.paid_on = p_day and tp.method is distinct from 'import' -- 0276 (#1025)
      ) x
     where is_admin() or x.loc in (select la.location from location_admins la where la.user_id = current_user_id())
  ), '[]'::jsonb);
end $function$;

-- Права явными REVOKE/GRANT (не зависят от привилегий по умолчанию Supabase); повторный запуск безопасен.
revoke all on function owner_private.income_rows(uuid[], date, date) from public, anon, authenticated, service_role;
revoke all on function public.owner_income_summary(date, date) from public, anon, authenticated, service_role;
grant execute on function public.owner_income_summary(date, date) to authenticated;
revoke execute on function public.cash_report(date, date, text, uuid, text), public.cash_day_service(date) from public, anon;
grant execute on function public.cash_report(date, date, text, uuid, text), public.cash_day_service(date) to authenticated;
