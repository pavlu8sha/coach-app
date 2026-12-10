-- 0267: #269, шаг 3. Отчёт владельца «Итоги за период»: получено, расходы, выплаты зарплат, начислено и остаток к выплате.
-- Условия: docs/acceptance/owner-finance-269-report-2026-12-10.md (Д1–Д8).
-- Что создаётся:
--  * owner_private.report_sources: закрытая таблица, одна строка на клуб, отметка владельца «источники подтверждены полными»;
--  * RPC (только authenticated, только активный Owner): owner_report_summary(from, to), owner_report_set_complete(complete).
-- Ничего не пересчитывается на клиенте и не создаёт новых операций. Чистое движение выдаётся только при отметке полноты.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, без динамического SQL и обработчиков исключений.
-- Клуб берётся из реестра Owner (owner_private.expense_club()), клиент его не передаёт. Журнал: public.audit_log (entity = 'owner_report_sources').

create table if not exists owner_private.report_sources (
  club_id uuid primary key references public.clubs(id) on delete restrict,
  complete boolean not null,
  set_by uuid references public.users(id),
  set_at timestamptz not null default clock_timestamp()
);
alter table owner_private.report_sources enable row level security;
revoke all on owner_private.report_sources from public, anon, authenticated, service_role;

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

create or replace function public.owner_report_set_complete(p_complete boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid;
begin
  club := owner_private.expense_club();
  if p_complete is null then raise exception 'bad value' using errcode = '22023'; end if;
  uid := public.current_user_id();
  insert into owner_private.report_sources (club_id, complete, set_by) values (club, p_complete, uid)
    on conflict (club_id) do update set complete = excluded.complete, set_by = excluded.set_by, set_at = clock_timestamp();
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'owner_report.sources', 'owner_report_sources', club, jsonb_build_object('complete', p_complete));
  return jsonb_build_object('sources_complete', p_complete);
end $$;

revoke all on function public.owner_report_summary(date, date), public.owner_report_set_complete(boolean) from public, anon, authenticated, service_role;
grant execute on function public.owner_report_summary(date, date), public.owner_report_set_complete(boolean) to authenticated;
