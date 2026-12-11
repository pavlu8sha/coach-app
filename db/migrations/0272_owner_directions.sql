-- 0272: #269, шаг 5. Результат по направлениям и филиалам, первый уровень: деньги по направлениям, прямые расходы мероприятий и сборов, филиалы.
-- Условия: docs/acceptance/owner-finance-269-directions-2026-12-11.md (Н1–Н8).
-- Что создаётся: RPC public.owner_direction_report(from, to) (только authenticated, только активный Owner). Новых таблиц нет, данные не пишутся.
-- Источники: owner_private.income_rows / income_dims (0242, 0243: платежи с возвратами, филиал), owner_private.expenses (0250), owner_private.expense_targets (0269).
-- Прямые расходы есть только у мероприятий и сборов (привязка 0269); у остальных направлений прямого результата нет. Общие расходы не распределяются.
-- Функция: SECURITY DEFINER, STABLE, search_path = '' (пусто), без динамического SQL и обработчиков исключений. Клуб из реестра Owner (owner_private.expense_club()).

create or replace function public.owner_direction_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; exp_all numeric; exp_direct numeric; camp_dir numeric; event_dir numeric; rec_all numeric;
begin
  club := owner_private.expense_club();
  perform owner_private.expense_period(p_from, p_to);
  select coalesce(sum(e.amount), 0) into exp_all from owner_private.expenses e
    where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null;
  select coalesce(sum(e.amount) filter (where t.target_kind = 'camp'), 0), coalesce(sum(e.amount) filter (where t.target_kind = 'event'), 0), coalesce(sum(e.amount), 0)
    into camp_dir, event_dir, exp_direct
    from owner_private.expense_targets t join owner_private.expenses e on e.id = t.expense_id
    where t.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null;
  select coalesce(sum(r.amount), 0) into rec_all from owner_private.income_rows(array[club], p_from, p_to) r;
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'received_total', rec_all,
    'expenses_total', exp_all, 'expenses_direct', exp_direct, 'expenses_general', exp_all - exp_direct,
    'directions', coalesce((select jsonb_agg(jsonb_build_object('source', q.source, 'kind', q.kind, 'received', q.s,
          'direct_expense', case when q.source = 'camp' then camp_dir when q.source = 'service' and q.kind = 'event' then event_dir else null end)
          order by q.s desc, q.source, q.kind nulls first)
        from (
          select r.source, case when r.source = 'service' then r.kind end as kind, sum(r.amount) as s
            from owner_private.income_rows(array[club], p_from, p_to) r group by r.source, case when r.source = 'service' then r.kind end
          union all
          select 'camp', null::text, 0::numeric where camp_dir > 0
            and not exists (select 1 from owner_private.income_rows(array[club], p_from, p_to) r where r.source = 'camp')
          union all
          select 'service', 'event', 0::numeric where event_dir > 0
            and not exists (select 1 from owner_private.income_rows(array[club], p_from, p_to) r where r.source = 'service' and r.kind = 'event')
        ) q), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'id', i.id, 'name', i.name, 'received', i.rec, 'direct_expense', i.dx, 'result', i.rec - i.dx)
          order by i.rec - i.dx desc, i.name, i.id)
        from (
          select t.kind, t.id, t.name, coalesce(p.s, 0) as rec, coalesce(x.s, 0) as dx
            from (select 'event'::text as kind, e.id, e.name from public.club_events e where e.club_id = club
                  union all
                  select 'camp'::text, c.id, c.name from public.camps c where c.club_id = club) t
            left join (select case when r.source = 'camp' then 'camp' else 'event' end as k, r.event_id as id, sum(r.amount) as s
                         from owner_private.income_rows(array[club], p_from, p_to) r
                        where r.source = 'camp' or (r.source = 'service' and r.kind = 'event') group by 1, 2) p on p.k = t.kind and p.id = t.id
            left join (select tt.target_kind as k, tt.target_id as id, sum(e.amount) as s
                         from owner_private.expense_targets tt join owner_private.expenses e on e.id = tt.expense_id
                        where tt.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null group by 1, 2) x on x.k = t.kind and x.id = t.id
           where p.s is not null or x.s is not null
        ) i), '[]'::jsonb),
    'branches', coalesce((select jsonb_agg(jsonb_build_object('location', b.location, 'received', b.s) order by b.s desc, b.location nulls last)
        from (select d.location, sum(d.amount) as s from owner_private.income_dims(array[club], p_from, p_to) d group by d.location) b), '[]'::jsonb),
    'expenses_by_location', coalesce((select jsonb_agg(jsonb_build_object('location', b.location, 'total', b.s) order by b.s desc, b.location nulls last)
        from (select e.location, sum(e.amount) as s from owner_private.expenses e
               where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null group by e.location) b), '[]'::jsonb),
    'currency_not_stored', true, 'branch_unknown', true);
end $$;

revoke all on function public.owner_direction_report(date, date) from public, anon, authenticated, service_role;
grant execute on function public.owner_direction_report(date, date) to authenticated;
