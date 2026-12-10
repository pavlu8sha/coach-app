-- 0265: #269, шаг 2 (этап 2в). Закрытие зарплатного периода. Условия: docs/acceptance/owner-finance-269-salary-close-2026-12-10.md (Г1–Г9).
-- Что создаётся и меняется:
--  * owner_private.salary_period_closes: закрытая таблица снимков закрытых месяцев (прав у public, anon, authenticated, service_role нет);
--  * внутренние функции owner_private.salary_close_check_month(), salary_period_open(), salary_close_snapshot(), salary_close_to_json();
--  * публичные RPC (только authenticated, только активный Owner): owner_salary_close_preview, owner_salary_close, owner_salary_closes, owner_salary_close_detail;
--  * пересоздаются owner_salary_accrual_add, owner_salary_accrual_void (0257) и owner_salary_calc_apply (0259): в закрытом месяце ошибка 'period closed',
--    блокировка по клубу и месяцу общая с закрытием; в открытых месяцах поведение прежнее.
-- Закрытый месяц не открывается. Выплаты закрытием не блокируются. Ошибки исправляются корректировкой (correction) в открытом месяце.
-- Чего нет: повторного открытия, правки и удаления снимков, динамического SQL, обработчиков исключений.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, клуб только из реестра Owner (owner_private.expense_club()).
-- Журнал изменений: public.audit_log (entity = 'owner_salary_close', action = 'owner_salary_close.close').

create table if not exists owner_private.salary_period_closes (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  period date not null check (period = date_trunc('month', period)::date and period >= date '2020-01-01'),
  snapshot jsonb not null,
  unaccrued_count int not null check (unaccrued_count >= 0),
  closed_by uuid references public.users(id),
  closed_at timestamptz not null default clock_timestamp(),
  unique (club_id, period)
);
alter table owner_private.salary_period_closes enable row level security;
revoke all on owner_private.salary_period_closes from public, anon, authenticated, service_role;

-- Месяц закрытия: первое число, не раньше 2020 и уже закончившийся (Тбилиси).
create or replace function owner_private.salary_close_check_month(p_month date) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month < date '2020-01-01'
     or p_month >= date_trunc('month', now() at time zone 'Asia/Tbilisi')::date then
    raise exception 'bad period' using errcode = '22023';
  end if;
end $$;

-- Блокировка по клубу и месяцу (общая для начислений, расчёта и закрытия) и проверка, что месяц не закрыт.
create or replace function owner_private.salary_period_open(p_club uuid, p_month date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('salary_period:' || p_club::text || ':' || p_month::text, 0));
  if exists (select 1 from owner_private.salary_period_closes c where c.club_id = p_club and c.period = p_month) then
    raise exception 'period closed' using errcode = '22023';
  end if;
end $$;

create or replace function owner_private.salary_close_snapshot(p_club uuid, p_month date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('staff', g.staff, 'count', g.n, 'accrued', g.s) order by lower(g.staff), g.staff)
      from (select a.staff, count(*) n, sum(a.amount) s from owner_private.salary_accruals a
             where a.club_id = p_club and a.period = p_month and a.voided_at is null group by a.staff) g), '[]'::jsonb),
    'accruals', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'staff', a.staff, 'kind', a.kind, 'amount', a.amount,
        'work_date', a.work_date, 'rate_amount', a.rate_amount, 'basis', a.basis) order by lower(a.staff), a.staff, a.created_at, a.id)
      from owner_private.salary_accruals a where a.club_id = p_club and a.period = p_month and a.voided_at is null), '[]'::jsonb),
    'total', coalesce((select sum(a.amount) from owner_private.salary_accruals a
      where a.club_id = p_club and a.period = p_month and a.voided_at is null), 0))
$$;

create or replace function owner_private.salary_close_to_json(c owner_private.salary_period_closes) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('period', c.period, 'closed_at', c.closed_at, 'unaccrued_count', c.unaccrued_count,
    'total', c.snapshot -> 'total', 'count', jsonb_array_length(c.snapshot -> 'accruals'),
    'closed_by_name', (select coalesce(nullif(btrim(u.display_name), ''), 'без имени') from public.users u where u.id = c.closed_by))
$$;

create or replace function public.owner_salary_close_preview(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; unacc int; closed_row owner_private.salary_period_closes; snap jsonb;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_close_check_month(p_month);
  select * into closed_row from owner_private.salary_period_closes c where c.club_id = club and c.period = p_month;
  select count(*)::int into unacc from owner_private.salary_calc_rows(club, p_month) c where c.status in ('new', 'no_rate', 'bad_staff');
  snap := owner_private.salary_close_snapshot(club, p_month);
  return jsonb_build_object('month', p_month, 'closed', closed_row.id is not null, 'can_close', closed_row.id is null,
    'unaccrued_count', unacc, 'rows', snap -> 'rows', 'total', snap -> 'total',
    'closed_at', closed_row.closed_at);
end $$;

create or replace function public.owner_salary_close(p_month date, p_ack boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; unacc int; r owner_private.salary_period_closes;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_close_check_month(p_month);
  perform pg_advisory_xact_lock(hashtextextended('salary_period:' || club::text || ':' || p_month::text, 0));
  if exists (select 1 from owner_private.salary_period_closes c where c.club_id = club and c.period = p_month) then
    raise exception 'already closed' using errcode = '22023';
  end if;
  select count(*)::int into unacc from owner_private.salary_calc_rows(club, p_month) c where c.status in ('new', 'no_rate', 'bad_staff');
  if unacc > 0 and p_ack is not true then raise exception 'unaccrued facts' using errcode = '22023'; end if;
  insert into owner_private.salary_period_closes (club_id, period, snapshot, unaccrued_count, closed_by)
    values (club, p_month, owner_private.salary_close_snapshot(club, p_month), unacc, public.current_user_id()) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_salary_close.close', 'owner_salary_close', r.id,
            jsonb_build_object('period', r.period, 'unaccrued_count', r.unaccrued_count, 'total', r.snapshot -> 'total'));
  return owner_private.salary_close_to_json(r);
end $$;

create or replace function public.owner_salary_closes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  return coalesce((select jsonb_agg(owner_private.salary_close_to_json(c) order by c.period desc)
    from owner_private.salary_period_closes c where c.club_id = club), '[]'::jsonb);
end $$;

create or replace function public.owner_salary_close_detail(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; c owner_private.salary_period_closes;
begin
  club := owner_private.expense_club();
  select * into c from owner_private.salary_period_closes x where x.club_id = club and x.period = p_month;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  return owner_private.salary_close_to_json(c) || jsonb_build_object('rows', c.snapshot -> 'rows', 'accruals', c.snapshot -> 'accruals');
end $$;

-- 0257: ручное начисление; в закрытом месяце 'period closed'.
create or replace function public.owner_salary_accrual_add(p_staff text, p_period date, p_kind text, p_amount numeric, p_basis text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; amt numeric; why text; r owner_private.salary_accruals;
begin
  club := owner_private.expense_club();
  nm := owner_private.salary_staff_name(club, p_staff);
  if p_period is null or p_period <> date_trunc('month', p_period)::date or p_period < date '2020-01-01'
     or p_period > (date_trunc('month', now() at time zone 'Asia/Tbilisi') + interval '12 months')::date then
    raise exception 'bad period' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('fixed', 'training', 'match', 'initiative', 'bonus', 'compensation', 'correction') then
    raise exception 'bad kind' using errcode = '22023';
  end if;
  amt := round(p_amount, 2);
  if amt is null or amt = 0 or abs(amt) > 10000000 or (amt < 0 and p_kind <> 'correction') then
    raise exception 'bad amount' using errcode = '22023';
  end if;
  why := btrim(coalesce(p_basis, ''));
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad basis' using errcode = '22023'; end if;
  perform owner_private.salary_period_open(club, p_period);
  insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, created_by)
    values (club, nm, p_period, p_kind, amt, why, public.current_user_id()) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_salary_accrual.add', 'owner_salary_accrual', r.id, to_jsonb(r));
  return owner_private.salary_accrual_to_json(r);
end $$;

-- 0257: отмена начисления; в закрытом месяце 'period closed'.
create or replace function public.owner_salary_accrual_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; why text; old owner_private.salary_accruals; r owner_private.salary_accruals;
begin
  club := owner_private.expense_club();
  why := btrim(coalesce(p_reason, ''));
  select * into old from owner_private.salary_accruals a where a.id = p_id and a.club_id = club;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  perform owner_private.salary_period_open(club, old.period);
  select * into old from owner_private.salary_accruals a where a.id = p_id and a.club_id = club for update;
  if old.voided_at is not null then raise exception 'already voided' using errcode = '22023'; end if;
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad reason' using errcode = '22023'; end if;
  update owner_private.salary_accruals a set voided_at = now(), voided_by = public.current_user_id(), void_reason = why
    where a.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_salary_accrual.void', 'owner_salary_accrual', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.salary_accrual_to_json(r);
end $$;

-- 0259: расчёт из журнала; в закрытом месяце 'period closed'.
create or replace function public.owner_salary_calc_apply(p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; n int; amt numeric;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_calc_check_month(p_month);
  perform owner_private.salary_period_open(club, p_month);
  with ins as (
    insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, created_by, source, source_key, work_date, rate_amount, rate_valid_from)
      select club, c.staff, p_month, c.source, c.rate_amount, owner_private.salary_calc_basis(c.source, c.work_date, c.title, c.rate_amount, c.rate_valid_from),
        public.current_user_id(), c.source, c.source_key, c.work_date, c.rate_amount, c.rate_valid_from
      from owner_private.salary_calc_rows(club, p_month) c where c.status = 'new'
      on conflict do nothing
      returning *
  ), aud as (
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      select public.current_user_id(), 'owner_salary_accrual.calc', 'owner_salary_accrual', i.id, to_jsonb(i) from ins i
      returning 1
  )
  select count(*), coalesce(sum(i.amount), 0) into n, amt from ins i;
  return jsonb_build_object('month', p_month, 'created', n, 'amount', amt);
end $$;

revoke all on function owner_private.salary_close_check_month(date), owner_private.salary_period_open(uuid, date),
  owner_private.salary_close_snapshot(uuid, date), owner_private.salary_close_to_json(owner_private.salary_period_closes) from public, anon, authenticated, service_role;
revoke all on function public.owner_salary_close_preview(date), public.owner_salary_close(date, boolean), public.owner_salary_closes(), public.owner_salary_close_detail(date),
  public.owner_salary_accrual_add(text, date, text, numeric, text), public.owner_salary_accrual_void(uuid, text), public.owner_salary_calc_apply(date) from public, anon, authenticated, service_role;
grant execute on function public.owner_salary_close_preview(date), public.owner_salary_close(date, boolean), public.owner_salary_closes(), public.owner_salary_close_detail(date),
  public.owner_salary_accrual_add(text, date, text, numeric, text), public.owner_salary_accrual_void(uuid, text), public.owner_salary_calc_apply(date) to authenticated;
