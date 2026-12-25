-- 0457 (#911): тренер видит свой заработок, если владелец клуба открыл доступ. Условия: docs/acceptance/coach-profile-earnings-notes-911.md, З1–З7.
-- Требует 0257 и 0259 (owner_private.salary_*), 0386 (trainers.log_name), 0429 (club_tz). Начисления и выплаты не меняет.
-- Откат: db/ops/rollback-0457-coach-earnings.sql.

create table if not exists public.coach_earnings_access (
  trainer_id uuid primary key,
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  staff text not null check (staff <> ''), -- имя в учете на момент включения
  granted_by uuid references public.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  constraint coach_earnings_access_trainer_fkey foreign key (club_id, trainer_id) references public.trainers(club_id, id) on delete cascade
);
alter table public.coach_earnings_access enable row level security;
revoke all on public.coach_earnings_access from public, anon, authenticated, service_role;

-- Доступ действует, только пока у карточки те же аккаунт и имя, что при включении (З3).
create or replace function public.owner_coach_earnings_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid := owner_private.expense_club();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'revision', t.revision, 'name', t.display_name, 'staff', t.log_name,
      'account', case when t.user_id is not null then coalesce(u.display_name, '') end,
      'on', coalesce(e.user_id = t.user_id and lower(e.staff) = lower(t.log_name), false)) order by lower(t.display_name), t.id)
    from public.trainers t left join public.users u on u.id = t.user_id
    left join public.coach_earnings_access e on e.trainer_id = t.id and e.club_id = t.club_id
    where t.club_id = club and t.status = 'active'), '[]'::jsonb);
end $$;

create or replace function public.owner_coach_earnings_set(p_trainer uuid, p_revision integer, p_on boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare club uuid := owner_private.expense_club(); me uuid := public.current_user_id(); t record; changed integer;
begin
  if p_on is null then raise exception 'bad value' using errcode = '22023'; end if;
  select x.user_id, x.log_name, x.status, x.revision into t from public.trainers x where x.id = p_trainer and x.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '42501'; end if;
  if t.revision is distinct from p_revision then raise exception 'trainer changed' using errcode = '40001'; end if;
  if p_on then
    if t.status <> 'active' or t.user_id is null or t.log_name is null then raise exception 'trainer not linked' using errcode = '22023'; end if;
    insert into public.coach_earnings_access as e (trainer_id, club_id, user_id, staff, granted_by) values (p_trainer, club, t.user_id, t.log_name, me)
      on conflict (trainer_id) do update set user_id = excluded.user_id, staff = excluded.staff, granted_by = excluded.granted_by, granted_at = now()
      where e.user_id <> excluded.user_id or lower(e.staff) <> lower(excluded.staff);
  else
    delete from public.coach_earnings_access e where e.trainer_id = p_trainer;
  end if;
  get diagnostics changed = row_count;
  if changed > 0 then
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (me, case when p_on then 'coach_earnings_open' else 'coach_earnings_close' end, 'trainers', p_trainer, jsonb_build_object('on', p_on));
  end if;
  return p_on;
end $$;

create or replace function public.coach_earnings(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  club uuid := public.club_event_current_club();
  d date := public.tbilisi_day((select public.club_tz()), now());
  m date := date_trunc('month', coalesce(p_month, d))::date;
  own text; res jsonb;
begin
  if me is null or club is null or not exists (select 1 from public.users where id = me and chosen_role is distinct from 'child')
     or exists (select 1 from public.child_links where user_id = me)
     or not exists (select 1 from public.coach_groups cg join public.groups g on g.id = cg.group_id where cg.user_id = me and g.club_id = club) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m > d then raise exception 'bad period' using errcode = '22023'; end if;
  select lower(public.trainer_name_norm(t.log_name)) into own
    from public.trainers t join public.coach_earnings_access e on e.trainer_id = t.id and e.club_id = t.club_id
    where t.club_id = club and t.user_id = me and t.status = 'active' and e.user_id = me and lower(e.staff) = lower(t.log_name);
  if own is null then return jsonb_build_object('state', 'off'); end if;

  with a as (
    select x.* from owner_private.salary_accruals x
    where x.club_id = club and x.voided_at is null and lower(public.trainer_name_norm(x.staff)) = own
  ), y as (
    select x.* from owner_private.salary_payments x
    where x.club_id = club and x.voided_at is null and lower(public.trainer_name_norm(x.staff)) = own
  )
  select jsonb_build_object('state', 'ready', 'day', d, 'month', m,
    'first', least((select min(period) from a), (select min(paid_on) from y)),
    'accrued', coalesce((select sum(amount) from a where period = m), 0),
    'paid', coalesce((select sum(amount) from y where paid_on >= m and paid_on < m + interval '1 month'), 0),
    -- название есть только у расчетных строк; основание ручного начисления владелец писал для себя
    'accruals', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'day', work_date, 'amount', amount,
        'title', case when source is not null then nullif(split_part(substr(basis, strpos(basis, ', ') + 2), '; ставка ', 1), '') end)
        order by work_date desc nulls last, created_at desc, id) from a where period = m), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('day', paid_on, 'method', method, 'period', period, 'amount', amount)
        order by paid_on desc, created_at desc, id) from y where paid_on >= m and paid_on < m + interval '1 month'), '[]'::jsonb))
  into res;
  return res;
end $$;

revoke all on function public.owner_coach_earnings_list(), public.owner_coach_earnings_set(uuid, integer, boolean), public.coach_earnings(date) from public, anon, authenticated, service_role;
grant execute on function public.owner_coach_earnings_list(), public.owner_coach_earnings_set(uuid, integer, boolean), public.coach_earnings(date) to authenticated;
