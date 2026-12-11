-- 0275: #269, шаг 4б. Прочие поступления клубу вручную (спонсоры и т.п.): журнал владельца, привязка к мероприятию или сбору, учёт в отчётах.
-- Условия: docs/acceptance/owner-finance-269-other-income-2026-12-11.md (П1–П7).
-- Что создаётся:
--  * owner_private.other_income: закрытая таблица (прав у public, anon, authenticated, service_role нет); запись не правится и не удаляется, только отмена с причиной;
--  * RPC (только authenticated, только активный Owner): owner_other_income_add, owner_other_income_void, owner_other_income_list;
--  * внутренняя owner_private.budget_income_line: строка бюджета типа «доход» той же цели, FOR SHARE (урок #1043).
-- Что меняется (добавляются поля, существующие поля и формулы остаются): owner_report_summary (0267: other_income, other_income_by_source, net включает прочие),
--  owner_event_budget (0269: fact_other_income, other_income, fact_other у доходных строк, result_fact включает прочие),
--  owner_direction_report (0272: other_income_total, other_income_unlinked, other_income у позиций, result включает прочие).
-- Передача собранных наличных владельцу (#719) прочим поступлением не вносится. Платежи участников повторно не вносятся.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, без динамического SQL и обработчиков исключений.
-- Клуб берётся из реестра Owner (owner_private.expense_club()). Журнал: public.audit_log (entity = 'owner_other_income').

create table if not exists owner_private.other_income (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  received_on date not null,
  amount numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  source text not null check (char_length(source) between 1 and 120 and source = btrim(source)),
  method text check (method is null or method in ('Наличные', 'Перевод')),
  comment text check (comment is null or char_length(comment) between 1 and 500),
  target_kind text check (target_kind is null or target_kind in ('event', 'camp')),
  target_id uuid,
  line_id uuid references owner_private.event_budget_lines(id) on delete restrict,
  created_by uuid references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid references public.users(id),
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 300),
  constraint other_income_target_check check ((target_kind is null) = (target_id is null)),
  constraint other_income_line_check check (line_id is null or target_id is not null),
  constraint other_income_void_check check ((voided_at is null and voided_by is null and void_reason is null) or (voided_at is not null and void_reason is not null))
);
create index if not exists other_income_club_date_idx on owner_private.other_income (club_id, received_on desc);
create index if not exists other_income_target_idx on owner_private.other_income (club_id, target_kind, target_id);
alter table owner_private.other_income enable row level security;
revoke all on owner_private.other_income from public, anon, authenticated, service_role;

-- Строка бюджета для привязки поступления: той же цели, тип «доход», не в архиве. Блокировка FOR SHARE до конца транзакции (как у расходов в 0269).
create or replace function owner_private.budget_income_line(p_club uuid, p_kind text, p_target uuid, p_line uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ok uuid;
begin
  if p_line is null then return; end if;
  select l.id into ok from owner_private.event_budget_lines l
    where l.id = p_line and l.club_id = p_club and l.target_kind = p_kind and l.target_id = p_target and l.line_type = 'income' and l.archived_at is null
    for share;
  if ok is null then raise exception 'bad line' using errcode = '22023'; end if;
end $$;

-- plpgsql, а не sql: ссылки на club_events проверяются при вызове (база без мероприятий, 0202, применяется без ошибки; проверка preflight_partial).
create or replace function owner_private.other_income_to_json(o owner_private.other_income) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return jsonb_build_object('id', o.id, 'received_on', o.received_on, 'amount', o.amount, 'source', o.source, 'method', o.method, 'comment', o.comment,
    'target_kind', o.target_kind, 'target_id', o.target_id, 'line_id', o.line_id,
    'target_name', case when o.target_kind = 'event' then (select e.name from public.club_events e where e.id = o.target_id)
                        when o.target_kind = 'camp' then (select c.name from public.camps c where c.id = o.target_id) end,
    'created_at', o.created_at, 'voided', o.voided_at is not null, 'voided_at', o.voided_at, 'void_reason', o.void_reason);
end $$;

create or replace function public.owner_other_income_add(p_received_on date, p_amount numeric, p_source text, p_method text, p_comment text, p_kind text, p_target uuid, p_line uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; src text; met text; com text; r owner_private.other_income;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_amount is null or round(p_amount, 2) <= 0 or round(p_amount, 2) > 10000000 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_received_on is null or p_received_on > (now() at time zone 'Asia/Tbilisi')::date + 1 or p_received_on < (now() at time zone 'Asia/Tbilisi')::date - 1830 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  src := btrim(coalesce(p_source, ''));
  if char_length(src) < 1 or char_length(src) > 120 then raise exception 'bad source' using errcode = '22023'; end if;
  met := nullif(btrim(coalesce(p_method, '')), '');
  if met is not null and met not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  if (p_kind is null) <> (p_target is null) then raise exception 'bad target' using errcode = '22023'; end if;
  if p_kind is null and p_line is not null then raise exception 'bad line' using errcode = '22023'; end if;
  if p_kind is not null then perform owner_private.budget_target(club, p_kind, p_target); end if;
  perform owner_private.budget_income_line(club, p_kind, p_target, p_line);
  insert into owner_private.other_income (club_id, received_on, amount, source, method, comment, target_kind, target_id, line_id, created_by)
    values (club, p_received_on, round(p_amount, 2), src, met, com, p_kind, p_target, p_line, uid) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'owner_other_income.add', 'owner_other_income', r.id, to_jsonb(r));
  return owner_private.other_income_to_json(r);
end $$;

create or replace function public.owner_other_income_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; why text; old owner_private.other_income; r owner_private.other_income;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  why := btrim(coalesce(p_reason, ''));
  select * into old from owner_private.other_income o where o.id = p_id and o.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if old.voided_at is not null then raise exception 'voided' using errcode = '22023'; end if;
  if char_length(why) < 1 or char_length(why) > 300 then raise exception 'reason required' using errcode = '22023'; end if;
  update owner_private.other_income o set voided_at = now(), voided_by = uid, void_reason = why where o.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (uid, 'owner_other_income.void', 'owner_other_income', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.other_income_to_json(r);
end $$;

create or replace function public.owner_other_income_list(p_from date, p_to date, p_include_voided boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  perform owner_private.expense_period(p_from, p_to);
  return jsonb_build_object(
    'total_sum', coalesce((select sum(o.amount) from owner_private.other_income o where o.club_id = club and o.received_on between p_from and p_to and o.voided_at is null), 0),
    'items', coalesce((select jsonb_agg(owner_private.other_income_to_json(q) order by q.received_on desc, q.created_at desc, q.id) from (
        select o.* from owner_private.other_income o
          where o.club_id = club and o.received_on between p_from and p_to and (coalesce(p_include_voided, false) or o.voided_at is null)
          order by o.received_on desc, o.created_at desc, o.id limit 500) q), '[]'::jsonb));
end $$;

create or replace function public.owner_report_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; oth numeric; recv numeric; exp_sum numeric; paid numeric; accr numeric; bal numeric; cmp boolean; m_from date; m_to date;
begin
  club := owner_private.expense_club();
  perform owner_private.expense_period(p_from, p_to);
  m_from := date_trunc('month', p_from)::date;
  m_to := date_trunc('month', p_to)::date;
  select coalesce(sum(r.amount), 0) into recv from owner_private.income_rows(array[club], p_from, p_to) r;
  select coalesce(sum(o.amount), 0) into oth from owner_private.other_income o
    where o.club_id = club and o.received_on between p_from and p_to and o.voided_at is null;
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
    'other_income', oth,
    'other_income_by_source', coalesce((select jsonb_agg(jsonb_build_object('source', q.source, 'total_sum', q.s) order by q.s desc, q.source)
        from (select o.source, sum(o.amount) s from owner_private.other_income o
               where o.club_id = club and o.received_on between p_from and p_to and o.voided_at is null group by o.source) q), '[]'::jsonb),
    'expenses', exp_sum,
    'expenses_by_category', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'total_sum', t.s) order by t.s desc, t.name)
        from (select c.name, sum(e.amount) s from owner_private.expenses e join owner_private.expense_categories c on c.id = e.category_id
               where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null group by c.name) t), '[]'::jsonb),
    'salary_paid', paid,
    'salary_accrued', accr,
    'salary_balance_end', bal,
    'sources_complete', cmp,
    'net', case when cmp then recv + oth - exp_sum - paid else null end,
    'currency_not_stored', true, 'branch_unknown', true);
end $$;

create or replace function public.owner_event_budget(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; nm text; p_inc numeric; p_exp numeric; f_inc numeric; f_exp numeric; f_free numeric; f_oth numeric; has_b boolean;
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
  select coalesce(sum(o.amount), 0) into f_oth from owner_private.other_income o
    where o.club_id = club and o.target_kind = p_kind and o.target_id = p_id and o.voided_at is null;
  select coalesce(sum(e.amount), 0), coalesce(sum(e.amount) filter (where t.line_id is null), 0) into f_exp, f_free
    from owner_private.expense_targets t join owner_private.expenses e on e.id = t.expense_id
    where t.club_id = club and t.target_kind = p_kind and t.target_id = p_id and e.voided_at is null;
  return jsonb_build_object(
    'kind', p_kind, 'id', p_id, 'name', nm, 'has_budget', has_b,
    'planned_income', p_inc, 'planned_expense', p_exp,
    'fact_income', f_inc, 'fact_expense', f_exp, 'fact_expense_no_line', f_free,
    'fact_other_income', f_oth,
    'result_plan', p_inc - p_exp, 'result_fact', f_inc + f_oth - f_exp,
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'name', l.name, 'line_type', l.line_type, 'planned', l.planned, 'archived', l.archived_at is not null,
        'fact_other', case when l.line_type = 'income' then coalesce((select sum(o.amount) from owner_private.other_income o where o.line_id = l.id and o.voided_at is null), 0) else null end,
        'fact', case when l.line_type = 'expense' then coalesce((select sum(e.amount) from owner_private.expense_targets t join owner_private.expenses e on e.id = t.expense_id
                                                              where t.line_id = l.id and e.voided_at is null), 0) else null end)
        order by l.line_type desc, l.created_at, l.id)
      from owner_private.event_budget_lines l where l.club_id = club and l.target_kind = p_kind and l.target_id = p_id), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'spent_on', e.spent_on, 'amount', e.amount, 'category_name', (select c.name from owner_private.expense_categories c where c.id = e.category_id),
        'comment', e.comment, 'line_id', t.line_id) order by e.spent_on desc, e.created_at desc)
      from owner_private.expense_targets t join owner_private.expenses e on e.id = t.expense_id
      where t.club_id = club and t.target_kind = p_kind and t.target_id = p_id and e.voided_at is null), '[]'::jsonb),
    'other_income', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'received_on', o.received_on, 'amount', o.amount, 'source', o.source,
        'method', o.method, 'comment', o.comment, 'line_id', o.line_id) order by o.received_on desc, o.created_at desc, o.id)
      from owner_private.other_income o where o.club_id = club and o.target_kind = p_kind and o.target_id = p_id and o.voided_at is null), '[]'::jsonb));
end $$;

create or replace function public.owner_direction_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; exp_all numeric; exp_direct numeric; camp_dir numeric; event_dir numeric; rec_all numeric; oth_all numeric; oth_free numeric;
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
  select coalesce(sum(o.amount), 0), coalesce(sum(o.amount) filter (where o.target_id is null), 0) into oth_all, oth_free
    from owner_private.other_income o where o.club_id = club and o.received_on between p_from and p_to and o.voided_at is null;
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'received_total', rec_all,
    'other_income_total', oth_all, 'other_income_unlinked', oth_free,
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
    'items', coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'id', i.id, 'name', i.name, 'received', i.rec, 'other_income', i.oi, 'direct_expense', i.dx, 'result', i.rec + i.oi - i.dx)
          order by i.rec + i.oi - i.dx desc, i.name, i.id)
        from (
          select t.kind, t.id, t.name, coalesce(p.s, 0) as rec, coalesce(oi.s, 0) as oi, coalesce(x.s, 0) as dx
            from (select 'event'::text as kind, e.id, e.name from public.club_events e where e.club_id = club
                  union all
                  select 'camp'::text, c.id, c.name from public.camps c where c.club_id = club) t
            left join (select case when r.source = 'camp' then 'camp' else 'event' end as k, r.event_id as id, sum(r.amount) as s
                         from owner_private.income_rows(array[club], p_from, p_to) r
                        where r.source = 'camp' or (r.source = 'service' and r.kind = 'event') group by 1, 2) p on p.k = t.kind and p.id = t.id
            left join (select tt.target_kind as k, tt.target_id as id, sum(e.amount) as s
                         from owner_private.expense_targets tt join owner_private.expenses e on e.id = tt.expense_id
                        where tt.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null group by 1, 2) x on x.k = t.kind and x.id = t.id
            left join (select o.target_kind as k, o.target_id as id, sum(o.amount) as s from owner_private.other_income o
                        where o.club_id = club and o.target_id is not null and o.received_on between p_from and p_to and o.voided_at is null group by 1, 2) oi on oi.k = t.kind and oi.id = t.id
           where p.s is not null or x.s is not null or oi.s is not null
        ) i), '[]'::jsonb),
    'branches', coalesce((select jsonb_agg(jsonb_build_object('location', b.location, 'received', b.s) order by b.s desc, b.location nulls last)
        from (select d.location, sum(d.amount) as s from owner_private.income_dims(array[club], p_from, p_to) d group by d.location) b), '[]'::jsonb),
    'expenses_by_location', coalesce((select jsonb_agg(jsonb_build_object('location', b.location, 'total', b.s) order by b.s desc, b.location nulls last)
        from (select e.location, sum(e.amount) as s from owner_private.expenses e
               where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null group by e.location) b), '[]'::jsonb),
    'currency_not_stored', true, 'branch_unknown', true);
end $$;

revoke all on function owner_private.budget_income_line(uuid, text, uuid, uuid), owner_private.other_income_to_json(owner_private.other_income) from public, anon, authenticated, service_role;
revoke all on function public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid), public.owner_other_income_void(uuid, text),
  public.owner_other_income_list(date, date, boolean) from public, anon, authenticated, service_role;
grant execute on function public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid), public.owner_other_income_void(uuid, text),
  public.owner_other_income_list(date, date, boolean) to authenticated;
revoke all on function public.owner_report_summary(date, date), public.owner_event_budget(text, uuid), public.owner_direction_report(date, date) from public, anon, authenticated, service_role;
grant execute on function public.owner_report_summary(date, date), public.owner_event_budget(text, uuid), public.owner_direction_report(date, date) to authenticated;
