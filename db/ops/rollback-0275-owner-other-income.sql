-- Откат 0275: убирает прочие поступления (ТАБЛИЦА СТИРАЕТСЯ: перед откатом выгрузить owner_private.other_income) и возвращает функции отчётов 0267, 0269, 0272.
-- Запускать целиком в SQL Editor.
begin;
drop function if exists public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid);
drop function if exists public.owner_other_income_void(uuid, text);
drop function if exists public.owner_other_income_list(date, date, boolean);
drop function if exists owner_private.budget_income_line(uuid, text, uuid, uuid);

create or replace function public.owner_report_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; recv numeric; exp_sum numeric; paid numeric; accr numeric; bal numeric; cmp boolean; m_from date; m_to date;
begin
  club := owner_private.expense_club();
  perform owner_private.expense_period(p_from, p_to);
  m_from := date_trunc('month', p_from)::date;
  m_to := date_trunc('month', p_to)::date;
  select coalesce(sum(r.amount), 0) into recv from owner_private.income_rows(array[club], p_from, p_to) r;
  select coalesce(sum(e.amount), 0) into exp_sum from owner_private.expenses e
    where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null;
  select coalesce(sum(s.amount), 0) into paid from owner_private.salary_payments s
    where s.club_id = club and s.paid_on between p_from and p_to and s.voided_at is null;
  select coalesce(sum(a.amount), 0) into accr from owner_private.salary_accruals a
    where a.club_id = club and a.period between m_from and m_to and a.voided_at is null;
  select coalesce((select sum(a.amount) from owner_private.salary_accruals a where a.club_id = club and a.period <= m_to and a.voided_at is null), 0)
       - coalesce((select sum(s.amount) from owner_private.salary_payments s where s.club_id = club and s.paid_on <= p_to and s.voided_at is null), 0)
    into bal;
  select coalesce((select rs.complete from owner_private.report_sources rs where rs.club_id = club), false) into cmp;
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'received', recv,
    'received_by_source', coalesce((select jsonb_agg(jsonb_build_object('source', q.source, 'total_sum', q.s) order by q.s desc, q.source)
        from (select r.source, sum(r.amount) s from owner_private.income_rows(array[club], p_from, p_to) r group by r.source) q), '[]'::jsonb),
    'received_by_method', coalesce((select jsonb_agg(jsonb_build_object('method', q.method, 'total_sum', q.s) order by q.s desc, q.method)
        from (select coalesce(r.method, '') as method, sum(r.amount) s from owner_private.income_rows(array[club], p_from, p_to) r group by coalesce(r.method, '')) q), '[]'::jsonb),
    'expenses', exp_sum,
    'expenses_by_category', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'total_sum', t.s) order by t.s desc, t.name)
        from (select c.name, sum(e.amount) s from owner_private.expenses e join owner_private.expense_categories c on c.id = e.category_id
               where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null group by c.name) t), '[]'::jsonb),
    'salary_paid', paid,
    'salary_accrued', accr,
    'salary_balance_end', bal,
    'sources_complete', cmp,
    'net', case when cmp then recv - exp_sum - paid else null end,
    'currency_not_stored', true, 'branch_unknown', true);
end $$;

create or replace function public.owner_event_budget(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; nm text; p_inc numeric; p_exp numeric; f_inc numeric; f_exp numeric; f_free numeric; has_b boolean;
begin
  club := owner_private.expense_club();
  nm := owner_private.budget_target(club, p_kind, p_id);
  select coalesce(sum(l.planned) filter (where l.line_type = 'income'), 0), coalesce(sum(l.planned) filter (where l.line_type = 'expense'), 0), count(*) > 0
    into p_inc, p_exp, has_b
    from owner_private.event_budget_lines l
    where l.club_id = club and l.target_kind = p_kind and l.target_id = p_id and l.archived_at is null;
  select coalesce(sum(r.amount), 0) into f_inc from owner_private.income_rows(array[club], date '1900-01-01', date '2999-12-31') r
    where (p_kind = 'event' and r.source = 'service' and r.kind = 'event' and r.event_id = p_id)
       or (p_kind = 'camp' and r.source = 'camp' and r.event_id = p_id);
  select coalesce(sum(e.amount), 0), coalesce(sum(e.amount) filter (where t.line_id is null), 0) into f_exp, f_free
    from owner_private.expense_targets t join owner_private.expenses e on e.id = t.expense_id
    where t.club_id = club and t.target_kind = p_kind and t.target_id = p_id and e.voided_at is null;
  return jsonb_build_object(
    'kind', p_kind, 'id', p_id, 'name', nm, 'has_budget', has_b,
    'planned_income', p_inc, 'planned_expense', p_exp,
    'fact_income', f_inc, 'fact_expense', f_exp, 'fact_expense_no_line', f_free,
    'result_plan', p_inc - p_exp, 'result_fact', f_inc - f_exp,
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'name', l.name, 'line_type', l.line_type, 'planned', l.planned, 'archived', l.archived_at is not null,
        'fact', case when l.line_type = 'expense' then coalesce((select sum(e.amount) from owner_private.expense_targets t join owner_private.expenses e on e.id = t.expense_id
                                                              where t.line_id = l.id and e.voided_at is null), 0) else null end)
        order by l.line_type desc, l.created_at, l.id)
      from owner_private.event_budget_lines l where l.club_id = club and l.target_kind = p_kind and l.target_id = p_id), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'spent_on', e.spent_on, 'amount', e.amount, 'category_name', (select c.name from owner_private.expense_categories c where c.id = e.category_id),
        'comment', e.comment, 'line_id', t.line_id) order by e.spent_on desc, e.created_at desc)
      from owner_private.expense_targets t join owner_private.expenses e on e.id = t.expense_id
      where t.club_id = club and t.target_kind = p_kind and t.target_id = p_id and e.voided_at is null), '[]'::jsonb));
end $$;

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

drop function if exists owner_private.other_income_to_json(owner_private.other_income);
drop table if exists owner_private.other_income;
commit;
