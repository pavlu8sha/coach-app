-- 0269: #269, шаг 4а. Бюджет и план/факт мероприятий (club_events) и сборов (camps) для владельца.
-- Условия: docs/acceptance/owner-finance-269-event-budget-2026-12-10.md (Б1–Б10).
-- Что создаётся:
--  * owner_private.event_budget_lines: строки бюджета (название, доход/расход, плановая сумма), архивирование вместо удаления;
--  * owner_private.expense_targets: связь расход журнала → мероприятие/сбор (и строка бюджета); таблица расходов и функции 0250 не меняются;
--  * RPC (только authenticated, только активный Owner): owner_event_budget, owner_budget_line_save, owner_budget_line_archive,
--    owner_expense_link, owner_expense_unlink, owner_event_expense_add, owner_budget_expense_candidates.
-- Факт доходов только из owner_private.income_rows (0242): платежи мероприятия (service, kind = event) и сбора (camp), второго журнала нет.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, без динамического SQL и обработчиков исключений.
-- Клуб берётся из реестра Owner (owner_private.expense_club()), клиент его не передаёт. Журнал: public.audit_log.

create table if not exists owner_private.event_budget_lines (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  target_kind text not null check (target_kind in ('event', 'camp')),
  target_id uuid not null,
  name text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  line_type text not null check (line_type in ('income', 'expense')),
  planned numeric(12,2) not null check (planned > 0 and planned <= 10000000),
  created_by uuid references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  archived_at timestamptz
);
create index if not exists event_budget_lines_target_idx on owner_private.event_budget_lines (club_id, target_kind, target_id);
alter table owner_private.event_budget_lines enable row level security;
revoke all on owner_private.event_budget_lines from public, anon, authenticated, service_role;

create table if not exists owner_private.expense_targets (
  expense_id uuid primary key references owner_private.expenses(id) on delete restrict,
  club_id uuid not null references public.clubs(id) on delete restrict,
  target_kind text not null check (target_kind in ('event', 'camp')),
  target_id uuid not null,
  line_id uuid references owner_private.event_budget_lines(id) on delete restrict,
  linked_by uuid references public.users(id),
  linked_at timestamptz not null default clock_timestamp()
);
create index if not exists expense_targets_target_idx on owner_private.expense_targets (club_id, target_kind, target_id);
alter table owner_private.expense_targets enable row level security;
revoke all on owner_private.expense_targets from public, anon, authenticated, service_role;

-- Мероприятие или сбор клуба; иначе 'bad target'. Возвращает название.
create or replace function owner_private.budget_target(p_club uuid, p_kind text, p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare n text;
begin
  if p_kind = 'event' then
    select e.name into n from public.club_events e where e.id = p_id and e.club_id = p_club;
  elsif p_kind = 'camp' then
    select c.name into n from public.camps c where c.id = p_id and c.club_id = p_club;
  end if;
  if n is null then raise exception 'bad target' using errcode = '22023'; end if;
  return n;
end $$;

-- Строка бюджета для привязки расхода: той же цели, тип «расход», не в архиве (кроме уже выбранной).
-- Строка блокируется FOR SHARE до конца транзакции: архивирование (owner_budget_line_archive, FOR UPDATE) ждёт привязку, а привязка после
-- архивирования видит новое состояние строки и получает 'bad line'. Функция изменяющая (VOLATILE), не STABLE: блокировка не допускается в STABLE.
create or replace function owner_private.budget_line_for_expense(p_club uuid, p_kind text, p_target uuid, p_line uuid, p_current uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ok uuid;
begin
  if p_line is null then return; end if;
  select l.id into ok from owner_private.event_budget_lines l
    where l.id = p_line and l.club_id = p_club and l.target_kind = p_kind and l.target_id = p_target
      and l.line_type = 'expense' and (l.archived_at is null or l.id = p_current)
    for share;
  if ok is null then raise exception 'bad line' using errcode = '22023'; end if;
end $$;

create or replace function public.owner_budget_line_save(p_kind text, p_target uuid, p_id uuid, p_name text, p_type text, p_planned numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; nm text; r owner_private.event_budget_lines;
begin
  club := owner_private.expense_club();
  perform owner_private.budget_target(club, p_kind, p_target);
  uid := public.current_user_id();
  nm := btrim(coalesce(p_name, ''));
  if char_length(nm) not between 1 and 80 then raise exception 'bad name' using errcode = '22023'; end if;
  if p_type is null or p_type not in ('income', 'expense') then raise exception 'bad type' using errcode = '22023'; end if;
  if p_planned is null or p_planned <= 0 or p_planned > 10000000 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_id is null then
    insert into owner_private.event_budget_lines (club_id, target_kind, target_id, name, line_type, planned, created_by)
      values (club, p_kind, p_target, nm, p_type, round(p_planned, 2), uid) returning * into r;
    insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'owner_budget.line_add', 'owner_budget_line', r.id, to_jsonb(r));
  else
    select * into r from owner_private.event_budget_lines l where l.id = p_id and l.club_id = club and l.target_kind = p_kind and l.target_id = p_target for update;
    if not found then raise exception 'bad line' using errcode = '22023'; end if;
    if r.line_type <> p_type then raise exception 'bad type' using errcode = '22023'; end if;
    update owner_private.event_budget_lines set name = nm, planned = round(p_planned, 2), updated_at = clock_timestamp() where id = r.id returning * into r;
    insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'owner_budget.line_update', 'owner_budget_line', r.id, to_jsonb(r));
  end if;
  return jsonb_build_object('id', r.id, 'name', r.name, 'line_type', r.line_type, 'planned', r.planned, 'archived', r.archived_at is not null);
end $$;

create or replace function public.owner_budget_line_archive(p_id uuid, p_archived boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; r owner_private.event_budget_lines;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_archived is null then raise exception 'bad value' using errcode = '22023'; end if;
  select * into r from owner_private.event_budget_lines l where l.id = p_id and l.club_id = club for update;
  if not found then raise exception 'bad line' using errcode = '22023'; end if;
  update owner_private.event_budget_lines set archived_at = case when p_archived then coalesce(archived_at, clock_timestamp()) else null end, updated_at = clock_timestamp()
    where id = r.id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'owner_budget.line_archive', 'owner_budget_line', r.id, jsonb_build_object('archived', r.archived_at is not null));
  return jsonb_build_object('id', r.id, 'archived', r.archived_at is not null);
end $$;

create or replace function public.owner_expense_link(p_expense uuid, p_kind text, p_target uuid, p_line uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; cur owner_private.expense_targets;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  perform owner_private.budget_target(club, p_kind, p_target);
  if not exists (select 1 from owner_private.expenses e where e.id = p_expense and e.club_id = club and e.voided_at is null) then
    raise exception 'bad expense' using errcode = '22023';
  end if;
  select * into cur from owner_private.expense_targets t where t.expense_id = p_expense;
  perform owner_private.budget_line_for_expense(club, p_kind, p_target, p_line, case when cur.target_kind = p_kind and cur.target_id = p_target then cur.line_id end);
  insert into owner_private.expense_targets (expense_id, club_id, target_kind, target_id, line_id, linked_by)
    values (p_expense, club, p_kind, p_target, p_line, uid)
    on conflict (expense_id) do update set target_kind = excluded.target_kind, target_id = excluded.target_id, line_id = excluded.line_id,
      linked_by = excluded.linked_by, linked_at = clock_timestamp();
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'owner_budget.expense_link', 'owner_expense', p_expense,
            jsonb_build_object('target_kind', p_kind, 'target_id', p_target, 'line_id', p_line, 'was', case when cur.expense_id is null then null else to_jsonb(cur) end));
  return jsonb_build_object('expense_id', p_expense, 'target_kind', p_kind, 'target_id', p_target, 'line_id', p_line);
end $$;

create or replace function public.owner_expense_unlink(p_expense uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; cur owner_private.expense_targets;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  delete from owner_private.expense_targets t where t.expense_id = p_expense and t.club_id = club returning * into cur;
  if cur.expense_id is null then raise exception 'bad expense' using errcode = '22023'; end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'owner_budget.expense_unlink', 'owner_expense', p_expense, jsonb_build_object('was', to_jsonb(cur)));
  return jsonb_build_object('expense_id', p_expense, 'unlinked', true);
end $$;

-- Новый расход из карточки: расход и связь создаются в одной транзакции; проверки расхода те же, что у owner_expense_add.
create or replace function public.owner_event_expense_add(p_kind text, p_target uuid, p_line uuid, p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; v jsonb; eid uuid;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  perform owner_private.budget_target(club, p_kind, p_target);
  perform owner_private.budget_line_for_expense(club, p_kind, p_target, p_line, null);
  v := public.owner_expense_add(p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  eid := (v ->> 'id')::uuid;
  insert into owner_private.expense_targets (expense_id, club_id, target_kind, target_id, line_id, linked_by) values (eid, club, p_kind, p_target, p_line, uid);
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'owner_budget.expense_link', 'owner_expense', eid, jsonb_build_object('target_kind', p_kind, 'target_id', p_target, 'line_id', p_line, 'was', null));
  return v || jsonb_build_object('target_kind', p_kind, 'target_id', p_target, 'line_id', p_line);
end $$;

-- Расходы периода без привязки (кандидаты для привязки из карточки).
create or replace function public.owner_budget_expense_candidates(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  perform owner_private.expense_period(p_from, p_to);
  return coalesce((select jsonb_agg(owner_private.expense_to_json(e) order by e.spent_on desc, e.created_at desc)
    from owner_private.expenses e
    where e.club_id = club and e.spent_on between p_from and p_to and e.voided_at is null
      and not exists (select 1 from owner_private.expense_targets t where t.expense_id = e.id)), '[]'::jsonb);
end $$;

-- Карточка бюджета мероприятия или сбора: один атомарный вызов (план, факт, отклонения считает сервер).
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

revoke all on function public.owner_budget_line_save(text, uuid, uuid, text, text, numeric), public.owner_budget_line_archive(uuid, boolean),
  public.owner_expense_link(uuid, text, uuid, uuid), public.owner_expense_unlink(uuid),
  public.owner_event_expense_add(text, uuid, uuid, uuid, date, numeric, text, text, text), public.owner_budget_expense_candidates(date, date),
  public.owner_event_budget(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.owner_budget_line_save(text, uuid, uuid, text, text, numeric), public.owner_budget_line_archive(uuid, boolean),
  public.owner_expense_link(uuid, text, uuid, uuid), public.owner_expense_unlink(uuid),
  public.owner_event_expense_add(text, uuid, uuid, uuid, date, numeric, text, text, text), public.owner_budget_expense_candidates(date, date),
  public.owner_event_budget(text, uuid) to authenticated;
revoke all on function owner_private.budget_target(uuid, text, uuid), owner_private.budget_line_for_expense(uuid, text, uuid, uuid, uuid) from public, anon, authenticated, service_role;
