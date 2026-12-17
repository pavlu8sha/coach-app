-- Откат 0290 (ставки по ролям и ставка на событие). Применять только владельцу БД, после решения владельца продукта.
-- Откат не удаляет историю ставок: если есть записи, сохраните данные и согласуйте отдельный план восстановления.
-- Созданные начисления (owner_private.salary_accruals) и записи public.audit_log не трогаются.
-- Откат остановится, если есть роль «Тренер на стажировке» в штате матчей или ставки match_trainee / match_operator:
-- их нужно сначала разобрать вручную (решение владельца продукта), чтобы не потерять данные.
begin;
lock table owner_private.pay_rate_events in access exclusive mode;
do $$
begin
  if exists (select 1 from owner_private.pay_rate_events) then
    raise exception 'rollback 0290: есть история ставок на события';
  end if;
  if exists (select 1 from public.match_staff where role = 'Тренер на стажировке') then
    raise exception 'rollback 0290: есть роль «Тренер на стажировке» в match_staff';
  end if;
  if exists (select 1 from owner_private.pay_rates where kind in ('match_trainee', 'match_operator')) then
    raise exception 'rollback 0290: есть ставки match_trainee / match_operator';
  end if;
end $$;
drop function if exists public.owner_salary_calc_events(date);
drop function if exists public.owner_pay_rate_event_void(uuid, text);
drop function if exists public.owner_pay_rate_event_set(text, text, numeric, text);
drop function if exists owner_private.pay_event_fact(uuid, text, text);
drop function if exists owner_private.pay_rate_event_to_json(owner_private.pay_rate_events);
drop table if exists owner_private.pay_rate_events;
alter table public.match_staff drop constraint if exists match_staff_role_check;
alter table public.match_staff add constraint match_staff_role_check check (role in ('Тренер', 'Оператор'));
alter table owner_private.pay_rates drop constraint if exists pay_rates_kind_check;
alter table owner_private.pay_rates add constraint pay_rates_kind_check check (kind in ('training', 'match'));
-- Прежние тела функций (0043, 0258, 0257, 0259).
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
    if r not in ('Тренер', 'Оператор') then raise exception 'bad role' using errcode = '22023'; end if;
    insert into match_staff (match_id, coach, role, reg) values (m, c, r, coalesce((el->>'reg')::boolean, true))
      on conflict (match_id, coach, role) do update set reg = excluded.reg;
  end loop;
end $$;

create or replace function public.owner_pay_rate_add(p_staff text, p_kind text, p_amount numeric, p_valid_from date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; amt numeric; today date; r owner_private.pay_rates;
begin
  club := owner_private.expense_club();
  nm := owner_private.salary_staff_name(club, p_staff);
  if p_kind is null or p_kind not in ('training', 'match') then raise exception 'bad kind' using errcode = '22023'; end if;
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
      from public.match_staff ms join public.matches m on m.id = ms.match_id where m.club_id = p_club and ms.role = 'Тренер' and btrim(ms.coach) <> ''
  ) s order by s.norm, s.prio, s.name
$$;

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

drop function if exists owner_private.pay_role_kind(text);
revoke all on function owner_private.salary_calc_rows(uuid, date), owner_private.salary_known(uuid) from public, anon, authenticated, service_role;
revoke all on function public.owner_pay_rate_add(text, text, numeric, date) from public, anon, service_role;
grant execute on function public.owner_pay_rate_add(text, text, numeric, date) to authenticated;
commit;
