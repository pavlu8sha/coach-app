-- 0243: #269 PR-D. Разрезы подтверждённых поступлений для Owner (филиалы, группы, способ оплаты, недели, сравнение с прошлым периодом), только чтение.
-- Условия: docs/acceptance/owner-finance-269-pr-d-2026-12-04.md (Р1–Р14). Опирается на 0240 (реестр Owner) и 0242 (owner_private.income_guard, income_rows).
-- Что делает:
--  * owner_private.income_dims(clubs, from, to): те же строки, что income_rows (0242), плюс филиал, группа и ключ способа оплаты;
--  * public.owner_income_breakdown(from, to, prev_from, prev_to): jsonb с разрезами и сравнением; клуб и пользователь в аргументах не передаются.
-- Филиал выводится так же, как в кассовом отчёте (cash_report, 0210): абонемент по группе игрока, сбор по camps.location, экипировка по equipment_orders.location,
-- дополнительные занятия по extra_sessions.place, посещения по группе занятия; взносы матчей и турниров, индивидуальные и мероприятия филиала не имеют (location = null).
-- Чего нет: записи данных, динамического SQL, обработчиков исключений (ошибка источника не превращается в 0), расходов, прибыли, баланса, изменения 0240 и 0242.
-- Все функции: SECURITY DEFINER, STABLE, search_path = '' (пусто), объекты только с квалификацией схемой, субъект только из public.current_user_id() (через income_guard).

create or replace function owner_private.income_dims(p_clubs uuid[], p_from date, p_to date)
returns table (source text, source_id uuid, club_id uuid, amount numeric, paid_on date, method_key text, location text, group_id uuid, group_name text)
language sql stable security definer set search_path = '' as $$
  select r.source, r.source_id, r.club_id, r.amount, r.paid_on,
         case when r.method in ('Наличные', 'Перевод') then r.method else 'не указан' end,
         nullif(btrim(case r.source
           when 'subscription' then g.location
           when 'camp' then (select c.location from public.camps c where c.id = r.event_id)
           when 'service' then case r.kind
             when 'equipment' then (select eo.location from public.equipment_orders eo where eo.id = r.event_id)
             when 'extra' then (select es.place from public.extra_sessions es where es.id = r.event_id)
             when 'visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'own_visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
           end
         end), ''),
         pl.group_id, g.name
    from owner_private.income_rows(p_clubs, p_from, p_to) r
    join public.players pl on pl.id = r.player_id
    left join public.groups g on g.id = pl.group_id
$$;

create or replace function public.owner_income_breakdown(p_from date, p_to date, p_prev_from date default null, p_prev_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid[]; cur jsonb; prev jsonb; res jsonb;
begin
  c := owner_private.income_guard(p_from, p_to);
  if (p_prev_from is null) <> (p_prev_to is null) then raise exception 'bad period' using errcode = '22023'; end if;
  if p_prev_from is not null and (p_prev_from > p_prev_to or p_prev_to - p_prev_from > 400) then raise exception 'bad period' using errcode = '22023'; end if;

  select jsonb_build_object(
    'by_location', coalesce((select jsonb_agg(jsonb_build_object('club_id', x.club_id, 'location', x.location,
        'receipts_count', x.rc, 'receipts_sum', x.rs, 'reversals_count', x.vc, 'reversals_sum', x.vs, 'total_sum', x.rs + x.vs)
        order by x.rs + x.vs desc, x.club_id, x.location nulls last)
      from (select d.club_id, d.location,
                   count(*) filter (where d.amount > 0) rc, coalesce(sum(d.amount) filter (where d.amount > 0), 0) rs,
                   count(*) filter (where d.amount < 0) vc, coalesce(sum(d.amount) filter (where d.amount < 0), 0) vs
              from owner_private.income_dims(c, p_from, p_to) d group by d.club_id, d.location) x), '[]'::jsonb),
    'by_group', coalesce((select jsonb_agg(jsonb_build_object('club_id', x.club_id, 'group_id', x.group_id, 'group_name', x.group_name,
        'receipts_count', x.rc, 'receipts_sum', x.rs, 'reversals_count', x.vc, 'reversals_sum', x.vs, 'total_sum', x.rs + x.vs)
        order by x.rs + x.vs desc, x.club_id, x.group_name nulls last, x.group_id)
      from (select d.club_id, d.group_id, d.group_name,
                   count(*) filter (where d.amount > 0) rc, coalesce(sum(d.amount) filter (where d.amount > 0), 0) rs,
                   count(*) filter (where d.amount < 0) vc, coalesce(sum(d.amount) filter (where d.amount < 0), 0) vs
              from owner_private.income_dims(c, p_from, p_to) d group by d.club_id, d.group_id, d.group_name) x), '[]'::jsonb),
    'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', x.method_key,
        'receipts_count', x.rc, 'receipts_sum', x.rs, 'reversals_count', x.vc, 'reversals_sum', x.vs, 'total_sum', x.rs + x.vs)
        order by x.rs + x.vs desc, x.method_key)
      from (select d.method_key,
                   count(*) filter (where d.amount > 0) rc, coalesce(sum(d.amount) filter (where d.amount > 0), 0) rs,
                   count(*) filter (where d.amount < 0) vc, coalesce(sum(d.amount) filter (where d.amount < 0), 0) vs
              from owner_private.income_dims(c, p_from, p_to) d group by d.method_key) x), '[]'::jsonb),
    'by_week', coalesce((select jsonb_agg(jsonb_build_object('week_start', x.wk,
        'receipts_count', x.rc, 'receipts_sum', x.rs, 'reversals_count', x.vc, 'reversals_sum', x.vs, 'total_sum', x.rs + x.vs)
        order by x.wk)
      from (select date_trunc('week', d.paid_on)::date wk,
                   count(*) filter (where d.amount > 0) rc, coalesce(sum(d.amount) filter (where d.amount > 0), 0) rs,
                   count(*) filter (where d.amount < 0) vc, coalesce(sum(d.amount) filter (where d.amount < 0), 0) vs
              from owner_private.income_dims(c, p_from, p_to) d group by date_trunc('week', d.paid_on)::date) x), '[]'::jsonb),
    'current', (select jsonb_build_object('receipts_sum', coalesce(sum(r.amount) filter (where r.amount > 0), 0),
                                          'reversals_sum', coalesce(sum(r.amount) filter (where r.amount < 0), 0),
                                          'total_sum', coalesce(sum(r.amount), 0))
                  from owner_private.income_rows(c, p_from, p_to) r)
  ) into cur;

  if p_prev_from is not null then
    select jsonb_build_object('from', p_prev_from, 'to', p_prev_to,
                              'receipts_sum', coalesce(sum(r.amount) filter (where r.amount > 0), 0),
                              'reversals_sum', coalesce(sum(r.amount) filter (where r.amount < 0), 0),
                              'total_sum', coalesce(sum(r.amount), 0))
      into prev from owner_private.income_rows(c, p_prev_from, p_prev_to) r;
  end if;

  res := cur || jsonb_build_object('from', p_from, 'to', p_to, 'previous', prev,
                                   'currency_not_stored', true, 'branch_unknown', true);
  return res;
end $$;

-- Права явными REVOKE (не зависят от привилегий по умолчанию Supabase).
revoke all on function owner_private.income_dims(uuid[], date, date) from public, anon, authenticated, service_role;
revoke all on function public.owner_income_breakdown(date, date, date, date) from public, anon, authenticated, service_role;
grant execute on function public.owner_income_breakdown(date, date, date, date) to authenticated;
