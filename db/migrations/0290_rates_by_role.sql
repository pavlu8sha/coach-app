-- 0290: ставки тренера по ролям и ставка на отдельное событие. Условия: docs/acceptance/owner-finance-269-rates-by-role-2026-12-14.md (Р1–Р11).
-- Что меняется и создаётся:
--  * match_staff.role: добавлена роль «Тренер на стажировке»; match_staff_set её принимает (Р1);
--  * owner_private.pay_rates.kind: добавлены match_trainee («Тренер на стажировке») и match_operator («Оператор»); match = «Тренер» (Р2);
--  * owner_private.pay_rate_events: ставка одному человеку на одно событие с причиной (Р5);
--  * owner_private.salary_calc_rows: факт по каждой роли штата матча, ставка на событие важнее ставки роли (Р3, Р4, Р7);
--  * owner_private.salary_known: имена из штата матча всех ролей;
--  * публичные RPC (только authenticated, только активный Owner): owner_pay_rate_add (новые виды), owner_pay_rate_event_set,
--    owner_pay_rate_event_void, owner_salary_calc_events (Р5, Р6).
-- Уже созданные начисления не меняются; ключ «Тренера» прежний (match_id|имя), у других ролей match_id|имя|роль.
-- Все функции owner: SECURITY DEFINER, search_path = '' (пусто), клуб только из реестра Owner. Журнал: public.audit_log (entity = 'pay_rate_event').

-- Р1. Роль «Тренер на стажировке» в штате матча.
alter table public.match_staff drop constraint if exists match_staff_role_check;
alter table public.match_staff add constraint match_staff_role_check check (role in ('Тренер', 'Тренер на стажировке', 'Оператор'));

create or replace function public.match_staff_set(m uuid, staff jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare el jsonb; c text; r text;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from matches where id = m) then raise exception 'not found' using errcode = 'P0002'; end if;
  if staff is null or jsonb_typeof(staff) <> 'array' then raise exception 'bad staff' using errcode = '22023'; end if;
  delete from match_staff where match_id = m;
  for el in select * from jsonb_array_elements(staff) loop
    c := nullif(trim(el->>'coach'), '');
    r := el->>'role';
    if c is null then raise exception 'fields required' using errcode = '22023'; end if;
    if r is null or r not in ('Тренер', 'Тренер на стажировке', 'Оператор') then raise exception 'bad role' using errcode = '22023'; end if;
    insert into match_staff (match_id, coach, role, reg) values (m, c, r, coalesce((el->>'reg')::boolean, true))
      on conflict (match_id, coach, role) do update set reg = excluded.reg;
  end loop;
end $$;

-- Р2. Виды ставок по ролям.
alter table owner_private.pay_rates drop constraint if exists pay_rates_kind_check;
alter table owner_private.pay_rates add constraint pay_rates_kind_check check (kind in ('training', 'match', 'match_trainee', 'match_operator'));

-- Вид ставки по роли штата матча.
create or replace function owner_private.pay_role_kind(p_role text) returns text
language sql immutable security definer set search_path = '' as $$
  select case p_role when 'Тренер' then 'match' when 'Тренер на стажировке' then 'match_trainee' when 'Оператор' then 'match_operator' end
$$;

create or replace function public.owner_pay_rate_add(p_staff text, p_kind text, p_amount numeric, p_valid_from date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; amt numeric; today date; r owner_private.pay_rates;
begin
  club := owner_private.expense_club();
  nm := owner_private.salary_staff_name(club, p_staff);
  if p_kind is null or p_kind not in ('training', 'match', 'match_trainee', 'match_operator') then raise exception 'bad kind' using errcode = '22023'; end if;
  amt := round(p_amount, 2);
  if amt is null or amt <= 0 or amt > 100000 then raise exception 'bad amount' using errcode = '22023'; end if;
  today := (now() at time zone 'Asia/Tbilisi')::date;
  if p_valid_from is null or p_valid_from < date '2020-01-01' or p_valid_from > today + 366 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  if exists (select 1 from owner_private.pay_rates x where x.club_id = club and x.staff = nm and x.kind = p_kind and x.valid_from = p_valid_from and x.voided_at is null) then
    raise exception 'duplicate' using errcode = '22023';
  end if;
  insert into owner_private.pay_rates (club_id, staff, kind, amount, valid_from, created_by)
    values (club, nm, p_kind, amt, p_valid_from, public.current_user_id()) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_pay_rate.add', 'pay_rate', r.id, to_jsonb(r));
  return owner_private.pay_rate_to_json(r, false);
end $$;

-- Имена клуба: штат матча всех ролей (было: только «Тренер»).
create or replace function owner_private.salary_known(p_club uuid) returns table (norm text, name text)
language sql stable security definer set search_path = '' as $$
  select distinct on (s.norm) s.norm, s.name from (
    select lower(regexp_replace(btrim(a.staff), '\s+', ' ', 'g')) norm, regexp_replace(btrim(a.staff), '\s+', ' ', 'g') name, 0 prio
      from owner_private.salary_accruals a where a.club_id = p_club
    union all
    select lower(regexp_replace(btrim(y.staff), '\s+', ' ', 'g')), regexp_replace(btrim(y.staff), '\s+', ' ', 'g'), 0
      from owner_private.salary_payments y where y.club_id = p_club
    union all
    select lower(regexp_replace(btrim(t.coach), '\s+', ' ', 'g')), regexp_replace(btrim(t.coach), '\s+', ' ', 'g'), 1
      from public.training_log t where t.club_id = p_club and btrim(t.coach) <> ''
    union all
    select lower(regexp_replace(btrim(ms.coach), '\s+', ' ', 'g')), regexp_replace(btrim(ms.coach), '\s+', ' ', 'g'), 2
      from public.match_staff ms join public.matches m on m.id = ms.match_id where m.club_id = p_club and btrim(ms.coach) <> ''
  ) s order by s.norm, s.prio, s.name
$$;

-- Р5. Ставка на одно событие одному человеку.
create table if not exists owner_private.pay_rate_events (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  source text not null check (source in ('training', 'match')),
  source_key text not null check (char_length(source_key) between 1 and 200),
  staff text not null check (char_length(staff) between 1 and 80),
  work_date date not null,
  amount numeric(12,2) not null check (amount > 0 and amount <= 100000),
  reason text not null check (char_length(reason) between 1 and 500),
  accrual_id uuid,
  created_by uuid references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid references public.users(id),
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 500),
  constraint pay_rate_events_void_check check ((voided_at is null and voided_by is null and void_reason is null) or (voided_at is not null and void_reason is not null))
);
alter table owner_private.pay_rate_events add column if not exists accrual_id uuid;
create unique index if not exists pay_rate_events_active_uq on owner_private.pay_rate_events (club_id, source, source_key) where voided_at is null;
alter table owner_private.pay_rate_events enable row level security;
revoke all on owner_private.pay_rate_events from public, anon, authenticated, service_role;

create or replace function owner_private.pay_rate_event_to_json(e owner_private.pay_rate_events) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', e.id, 'source', e.source, 'source_key', e.source_key, 'staff', e.staff, 'work_date', e.work_date,
    'amount', e.amount, 'reason', e.reason, 'created_at', e.created_at, 'voided', e.voided_at is not null, 'void_reason', e.void_reason)
$$;

-- Р3, Р4, Р7. Факты месяца со статусом. Роль «Тренер»: как в 0259. «Тренер на стажировке» и «Оператор» попадают в расчёт,
-- только если начисление уже есть или есть ставка этой роли (или ставка на событие); иначе не мешают закрыть месяц.
create or replace function owner_private.salary_calc_rows(p_club uuid, p_month date)
returns table (source text, source_key text, staff text, work_date date, title text, status text, rate_amount numeric, rate_valid_from date)
language sql stable security definer set search_path = '' as $$
  with today as (select (now() at time zone 'Asia/Tbilisi')::date d),
  raw as (
    select 'training'::text src, 'training'::text rkind, t.id::text skey, t.coach rname, t.held_on wdate,
      left(t.group_label || ' · ' || t.kind, 200) ttl
      from public.training_log t, today
      where t.club_id = p_club and t.held and t.held_on >= p_month and t.held_on < (p_month + interval '1 month')::date and t.held_on <= today.d
    union all
    select 'match', owner_private.pay_role_kind(s.role),
      m.id::text || '|' || s.coach || case when s.role = 'Тренер' then '' else '|' || s.role end,
      s.coach, m.played_on,
      left('Матч ' || m.team || coalesce(' — ' || m.opponent, '') || case when s.role = 'Тренер' then '' else ' (' || s.role || ')' end, 200)
      from public.match_staff s join public.matches m on m.id = s.match_id, today
      where m.club_id = p_club and m.goals_for is not null
        and m.played_on >= p_month and m.played_on < (p_month + interval '1 month')::date and m.played_on <= today.d
  ), n as (
    select raw.*, btrim(regexp_replace(coalesce(raw.rname, ''), '\s+', ' ', 'g')) cl from raw
  ), k as (
    select * from owner_private.salary_known(p_club)
  ), f as (
    select n.src, n.rkind, n.skey, coalesce(k.name, n.cl) nm, n.wdate, n.ttl, (char_length(n.cl) between 1 and 80) ok
      from n left join k on k.norm = lower(n.cl)
  ), s as (
    select f.src, f.rkind, f.skey, f.nm, f.wdate,
      case when e.amount is not null then left(f.ttl || ' · ставка на событие', 200) else f.ttl end ttl,
      case
        when exists (select 1 from owner_private.salary_accruals a where a.club_id = p_club and a.source = f.src and a.source_key = f.skey) then 'done'
        when not f.ok then 'bad_staff'
        when coalesce(e.amount, r.amount) is null then 'no_rate'
        else 'new'
      end st,
      coalesce(e.amount, r.amount) amt, case when e.amount is not null then f.wdate else r.valid_from end vfrom
    from f
    left join lateral (
      select x.amount from owner_private.pay_rate_events x
      where x.club_id = p_club and x.source = f.src and x.source_key = f.skey and x.voided_at is null
    ) e on true
    left join lateral (
      select x.amount, x.valid_from from owner_private.pay_rates x
      where x.club_id = p_club and x.staff = f.nm and x.kind = f.rkind and x.voided_at is null and x.valid_from <= f.wdate
      order by x.valid_from desc, x.created_at desc limit 1
    ) r on f.ok
  )
  select s.src, s.skey, s.nm, s.wdate, s.ttl, s.st, s.amt, s.vfrom
  from s
  where s.rkind in ('training', 'match') or s.st in ('done', 'new')
$$;

-- Факт события по ключу: (сотрудник, дата, название). Тренировка: id журнала; матч: match_id|имя[|роль], матч со счётом.
create or replace function owner_private.pay_event_fact(p_club uuid, p_source text, p_key text)
returns table (staff text, work_date date, title text)
language plpgsql stable security definer set search_path = '' as $$
declare mid uuid; c text; r text; tid uuid;
begin
  if p_source = 'training' then
    begin tid := p_key::uuid; exception when invalid_text_representation then raise exception 'not found' using errcode = '22023'; end;
    return query select t.coach, t.held_on, left(t.group_label || ' · ' || t.kind, 200)
      from public.training_log t where t.id = tid and t.club_id = p_club and t.held;
  elsif p_source = 'match' then
    begin mid := split_part(p_key, '|', 1)::uuid; exception when invalid_text_representation then raise exception 'not found' using errcode = '22023'; end;
    c := split_part(p_key, '|', 2);
    r := coalesce(nullif(split_part(p_key, '|', 3), ''), 'Тренер');
    if r = 'Тренер' and split_part(p_key, '|', 3) <> '' then raise exception 'not found' using errcode = '22023'; end if;
    return query select s.coach, m.played_on, left('Матч ' || m.team || coalesce(' — ' || m.opponent, ''), 200)
      from public.match_staff s join public.matches m on m.id = s.match_id
      where m.id = mid and m.club_id = p_club and m.goals_for is not null and s.coach = c and s.role = r;
  else
    raise exception 'bad source' using errcode = '22023';
  end if;
end $$;

-- Р5, Р6. Задать ставку на событие. Прежняя ставка на это событие отменяется; если событие уже начислено,
-- начисление отменяется с причиной и создаётся новое на новую сумму (его id хранится в accrual_id, чтобы следующая ставка на это
-- событие, даже после отмены ставки, заменила уже его). В закрытом месяце 'period closed', ничего не меняется.
create or replace function public.owner_pay_rate_event_set(p_source text, p_source_key text, p_amount numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; amt numeric; why text; nm text; wd date; ttl text; per date;
  old owner_private.pay_rate_events; e owner_private.pay_rate_events; acc owner_private.salary_accruals; na owner_private.salary_accruals;
begin
  club := owner_private.expense_club();
  if p_source is null or p_source not in ('training', 'match') then raise exception 'bad source' using errcode = '22023'; end if;
  amt := round(p_amount, 2);
  if amt is null or amt <= 0 or amt > 100000 then raise exception 'bad amount' using errcode = '22023'; end if;
  why := btrim(coalesce(p_reason, ''));
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad reason' using errcode = '22023'; end if;
  select f.staff, f.work_date, f.title into nm, wd, ttl from owner_private.pay_event_fact(club, p_source, coalesce(p_source_key, '')) f;
  if wd is null then raise exception 'not found' using errcode = '22023'; end if;
  if wd > (now() at time zone 'Asia/Tbilisi')::date then raise exception 'not found' using errcode = '22023'; end if;
  nm := owner_private.salary_staff_name(club, nm);
  per := date_trunc('month', wd)::date;
  perform owner_private.salary_period_open(club, per);
  select * into old from owner_private.pay_rate_events x
    where x.club_id = club and x.source = p_source and x.source_key = p_source_key and x.voided_at is null for update;
  if found then
    if date_trunc('month', old.work_date)::date is distinct from per then
      raise exception 'accrual period mismatch' using errcode = '22023';
    end if;
    update owner_private.pay_rate_events x set voided_at = now(), voided_by = public.current_user_id(), void_reason = 'заменена новой ставкой на событие'
      where x.id = old.id;
  end if;
  insert into owner_private.pay_rate_events (club_id, source, source_key, staff, work_date, amount, reason, created_by)
    values (club, p_source, p_source_key, nm, wd, amt, why, public.current_user_id()) returning * into e;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_pay_rate_event.set', 'pay_rate_event', e.id, case when old.id is null then null else to_jsonb(old) end, to_jsonb(e));
  -- Уже начисленное событие в открытом месяце: отменить и начислить по новой ставке.
  -- Начисление события: по расчёту (source_key) или созданное любой прежней ставкой на это событие, в том числе
  -- отменённой (отмена ставки начисление не трогает), чтобы set -> void -> set заменил действующее начисление.
  select * into acc from owner_private.salary_accruals a
    where a.club_id = club and a.voided_at is null
      and ((a.source = p_source and a.source_key = p_source_key)
        or a.id in (select x.accrual_id from owner_private.pay_rate_events x
          where x.club_id = club and x.source = p_source and x.source_key = p_source_key and x.accrual_id is not null))
    order by a.created_at desc limit 1 for update;
  if found then
    -- A rescheduled event can still point to payroll from its original month.
    if acc.period is distinct from per then
      raise exception 'accrual period mismatch' using errcode = '22023';
    end if;
    update owner_private.salary_accruals a set voided_at = now(), voided_by = public.current_user_id(), void_reason = 'ставка на событие изменена'
      where a.id = acc.id;
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
      select public.current_user_id(), 'owner_salary_accrual.void', 'owner_salary_accrual', a.id, to_jsonb(acc), to_jsonb(a)
      from owner_private.salary_accruals a where a.id = acc.id;
    insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, created_by)
      values (club, acc.staff, acc.period, acc.kind, amt,
        left((case p_source when 'match' then 'Матч' else 'Тренировка' end) || ' ' || to_char(wd, 'DD.MM.YYYY') || ', ' || ttl
          || '; ставка на событие ' || amt::text || ' ₾: ' || why, 500),
        public.current_user_id()) returning * into na;
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (public.current_user_id(), 'owner_salary_accrual.add', 'owner_salary_accrual', na.id, to_jsonb(na));
    update owner_private.pay_rate_events x set accrual_id = na.id where x.id = e.id returning * into e;
  end if;
  return owner_private.pay_rate_event_to_json(e) || jsonb_build_object('reaccrued', na.id is not null);
end $$;

-- Отмена ставки на событие с причиной. Уже созданные начисления не меняются. В закрытом месяце 'period closed'.
create or replace function public.owner_pay_rate_event_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; why text; old owner_private.pay_rate_events; r owner_private.pay_rate_events;
begin
  club := owner_private.expense_club();
  why := btrim(coalesce(p_reason, ''));
  select * into old from owner_private.pay_rate_events x where x.id = p_id and x.club_id = club;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  perform owner_private.salary_period_open(club, date_trunc('month', old.work_date)::date);
  select * into old from owner_private.pay_rate_events x where x.id = p_id and x.club_id = club for update;
  if old.voided_at is not null then raise exception 'already voided' using errcode = '22023'; end if;
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad reason' using errcode = '22023'; end if;
  update owner_private.pay_rate_events x set voided_at = now(), voided_by = public.current_user_id(), void_reason = why
    where x.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_pay_rate_event.void', 'pay_rate_event', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.pay_rate_event_to_json(r);
end $$;

-- События месяца для экрана расчёта: каждый факт со статусом, суммой и действующей ставкой на событие.
create or replace function public.owner_salary_calc_events(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_calc_check_month(p_month);
  return coalesce((
    select jsonb_agg(jsonb_build_object('source', c.source, 'source_key', c.source_key, 'staff', c.staff, 'work_date', c.work_date,
        'title', c.title, 'status', c.status, 'amount', c.rate_amount,
        'event_rate', (select owner_private.pay_rate_event_to_json(e) from owner_private.pay_rate_events e
                         where e.club_id = club and e.source = c.source and e.source_key = c.source_key and e.voided_at is null))
      order by c.work_date, c.source, lower(c.staff), c.source_key)
    from owner_private.salary_calc_rows(club, p_month) c), '[]'::jsonb);
end $$;

revoke all on function owner_private.pay_role_kind(text), owner_private.pay_rate_event_to_json(owner_private.pay_rate_events),
  owner_private.pay_event_fact(uuid, text, text), owner_private.salary_calc_rows(uuid, date), owner_private.salary_known(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.owner_pay_rate_add(text, text, numeric, date), public.owner_pay_rate_event_set(text, text, numeric, text),
  public.owner_pay_rate_event_void(uuid, text), public.owner_salary_calc_events(date) from public, anon, authenticated, service_role;
grant execute on function public.owner_pay_rate_add(text, text, numeric, date), public.owner_pay_rate_event_set(text, text, numeric, text),
  public.owner_pay_rate_event_void(uuid, text), public.owner_salary_calc_events(date) to authenticated;
