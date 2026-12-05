-- 0259: #269, шаг 2 (этап 2б-2). Расчёт начислений из журнала по ставкам. Условия: docs/acceptance/owner-finance-269-salary-calc-2026-12-06.md (В1–В10).
-- Что меняется и создаётся:
--  * owner_private.salary_accruals (0257): колонки source, source_key, work_date, rate_amount, rate_valid_from (у ручных начислений все пусты)
--    и уникальный индекс по (club_id, source, source_key), включая отменённые записи (отменённое повторным расчётом не воскресает);
--  * owner_private.salary_accrual_to_json(): в ответ добавлены source, work_date, rate_amount, rate_valid_from;
--  * внутренние функции owner_private.salary_calc_rows() (факты месяца со статусом) и salary_calc_basis();
--  * публичные RPC (только authenticated, только активный Owner): owner_salary_calc_preview, owner_salary_calc_apply.
-- Факт работы: training_log.held = true; матч со счётом и роль «Тренер» в match_staff. Ставка берётся на дату работы (0258, pay_rate_on).
-- Чего нет: пересчёта созданных начислений при смене ставки или журнала (отмена с причиной и ручное начисление), закрытия периода,
--   динамического SQL, обработчиков исключений. Все функции: SECURITY DEFINER, search_path = '' (пусто), клуб только из реестра Owner.
-- Журнал изменений: public.audit_log (entity = 'owner_salary_accrual', action = 'owner_salary_accrual.calc').

alter table owner_private.salary_accruals add column if not exists source text;
alter table owner_private.salary_accruals add column if not exists source_key text;
alter table owner_private.salary_accruals add column if not exists work_date date;
alter table owner_private.salary_accruals add column if not exists rate_amount numeric(12,2);
alter table owner_private.salary_accruals add column if not exists rate_valid_from date;
alter table owner_private.salary_accruals drop constraint if exists salary_accruals_source_check;
alter table owner_private.salary_accruals add constraint salary_accruals_source_check check (
  (source is null and source_key is null and work_date is null and rate_amount is null and rate_valid_from is null)
  or (source in ('training', 'match') and source = kind and char_length(source_key) between 1 and 200 and work_date is not null and rate_amount > 0 and rate_valid_from is not null));
create unique index if not exists salary_accruals_source_uq on owner_private.salary_accruals (club_id, source, source_key) where source is not null;

create or replace function owner_private.salary_accrual_to_json(a owner_private.salary_accruals) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'staff', a.staff, 'period', a.period, 'kind', a.kind, 'amount', a.amount, 'basis', a.basis,
    'created_at', a.created_at, 'voided', a.voided_at is not null, 'voided_at', a.voided_at, 'void_reason', a.void_reason,
    'source', a.source, 'work_date', a.work_date, 'rate_amount', a.rate_amount, 'rate_valid_from', a.rate_valid_from)
$$;

-- Месяц расчёта: первое число, не раньше 2020 и не позже текущего (Тбилиси).
create or replace function owner_private.salary_calc_check_month(p_month date) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month < date '2020-01-01'
     or p_month > date_trunc('month', now() at time zone 'Asia/Tbilisi')::date then
    raise exception 'bad period' using errcode = '22023';
  end if;
end $$;

-- Факты месяца клуба со статусом: done (начисление по источнику уже есть, в том числе отменённое), bad_staff, no_rate, new.
create or replace function owner_private.salary_calc_rows(p_club uuid, p_month date)
returns table (source text, source_key text, staff text, work_date date, title text, status text, rate_amount numeric, rate_valid_from date)
language sql stable security definer set search_path = '' as $$
  with today as (select (now() at time zone 'Asia/Tbilisi')::date d),
  raw as (
    select 'training'::text src, t.id::text skey, t.coach rname, t.held_on wdate,
      left(t.group_label || ' · ' || t.kind, 200) ttl
      from public.training_log t, today
      where t.club_id = p_club and t.held and t.held_on >= p_month and t.held_on < (p_month + interval '1 month')::date and t.held_on <= today.d
    union all
    select 'match', m.id::text || '|' || s.coach, s.coach, m.played_on,
      left('Матч ' || m.team || coalesce(' — ' || m.opponent, ''), 200)
      from public.match_staff s join public.matches m on m.id = s.match_id, today
      where m.club_id = p_club and s.role = 'Тренер' and m.goals_for is not null
        and m.played_on >= p_month and m.played_on < (p_month + interval '1 month')::date and m.played_on <= today.d
  ), n as (
    select raw.*, btrim(regexp_replace(coalesce(raw.rname, ''), '\s+', ' ', 'g')) cl from raw
  ), k as (
    select * from owner_private.salary_known(p_club)
  ), f as (
    select n.src, n.skey, coalesce(k.name, n.cl) nm, n.wdate, n.ttl, (char_length(n.cl) between 1 and 80) ok
      from n left join k on k.norm = lower(n.cl)
  )
  select f.src, f.skey, f.nm, f.wdate, f.ttl,
    case
      when exists (select 1 from owner_private.salary_accruals a where a.club_id = p_club and a.source = f.src and a.source_key = f.skey) then 'done'
      when not f.ok then 'bad_staff'
      when r.amount is null then 'no_rate'
      else 'new'
    end,
    r.amount, r.valid_from
  from f
  left join lateral (
    select x.amount, x.valid_from from owner_private.pay_rates x
    where x.club_id = p_club and x.staff = f.nm and x.kind = f.src and x.voided_at is null and x.valid_from <= f.wdate
    order by x.valid_from desc, x.created_at desc limit 1
  ) r on f.ok
$$;

create or replace function owner_private.salary_calc_basis(p_source text, p_date date, p_title text, p_rate numeric, p_from date) returns text
language sql immutable security definer set search_path = '' as $$
  select left((case p_source when 'match' then 'Матч' else 'Тренировка' end) || ' ' || to_char(p_date, 'DD.MM.YYYY') || ', ' || p_title
    || '; ставка ' || p_rate::text || ' ₾ с ' || to_char(p_from, 'DD.MM.YYYY'), 500)
$$;

create or replace function public.owner_salary_calc_preview(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; rows_json jsonb; exc jsonb; tot jsonb;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_calc_check_month(p_month);
  select coalesce(jsonb_agg(jsonb_build_object('staff', g.staff, 'trainings', g.tr, 'matches', g.mt, 'amount', g.amt, 'done', g.dn) order by lower(g.staff), g.staff), '[]'::jsonb)
    into rows_json
    from (select c.staff,
            count(*) filter (where c.status = 'new' and c.source = 'training') tr,
            count(*) filter (where c.status = 'new' and c.source = 'match') mt,
            coalesce(sum(c.rate_amount) filter (where c.status = 'new'), 0) amt,
            count(*) filter (where c.status = 'done') dn
          from owner_private.salary_calc_rows(club, p_month) c where c.status in ('new', 'done') group by c.staff) g;
  select coalesce(jsonb_agg(jsonb_build_object('source', c.source, 'work_date', c.work_date, 'staff', c.staff, 'title', c.title, 'reason', c.status)
      order by c.work_date, c.source, c.staff), '[]'::jsonb)
    into exc from owner_private.salary_calc_rows(club, p_month) c where c.status in ('no_rate', 'bad_staff');
  select jsonb_build_object('trainings', coalesce(sum((r ->> 'trainings')::int), 0), 'matches', coalesce(sum((r ->> 'matches')::int), 0),
      'amount', coalesce(sum((r ->> 'amount')::numeric), 0), 'done', coalesce(sum((r ->> 'done')::int), 0))
    into tot from jsonb_array_elements(rows_json) r;
  return jsonb_build_object('month', p_month, 'rows', rows_json, 'totals', tot, 'exceptions', exc);
end $$;

create or replace function public.owner_salary_calc_apply(p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; n int; amt numeric;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_calc_check_month(p_month);
  perform pg_advisory_xact_lock(hashtextextended('salary_calc:' || club::text || ':' || p_month::text, 0));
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

revoke all on function owner_private.salary_calc_check_month(date), owner_private.salary_calc_rows(uuid, date),
  owner_private.salary_calc_basis(text, date, text, numeric, date) from public, anon, authenticated, service_role;
revoke all on function owner_private.salary_accrual_to_json(owner_private.salary_accruals) from public, anon, authenticated, service_role;
revoke all on function public.owner_salary_calc_preview(date), public.owner_salary_calc_apply(date) from public, anon, authenticated, service_role;
grant execute on function public.owner_salary_calc_preview(date), public.owner_salary_calc_apply(date) to authenticated;
