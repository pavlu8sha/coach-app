-- 0489 (#1308): в форме оплаты виден филиал дохода. Он определяется сам, по тем же правилам, что разрез «Поступлений» (owner_private.income_dims, 0473),
-- и не зависит от филиала приема. У абонемента филиал теперь записывается вместе с группой месяца: если сама группа переедет, ее прежние месяцы останутся
-- за прежним филиалом. Абонементы, созданные до 0489, не заполняются и считаются как раньше, по филиалу группы (решение владельца 25.12: старое как сейчас).
-- Платежи и суммы не меняются. docs/acceptance/payment-income-branch-0489.md. Повтор безопасен.
-- p_target: месяц абонемента (YYYY-MM-DD) или id обязательства, как в «Приеме оплат». branch = null: филиал не определен, приложение его не угадывает.
begin;
set local lock_timeout = '5s';

alter table public.subscriptions add column if not exists branch text;
alter table public.subscriptions add column if not exists branch_snap_at timestamptz;
comment on column public.subscriptions.branch is 'Филиал группы в момент, когда группа записана в абонемент (0489). Действует, если заполнен branch_snap_at; иначе groups.location.';
create or replace function public.subscription_branch_snap() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.group_id is distinct from old.group_id then
    select nullif(btrim(g.location), '') into new.branch from public.groups g where g.id = new.group_id;
    new.branch_snap_at := pg_catalog.now();
  else
    new.branch := old.branch; new.branch_snap_at := old.branch_snap_at; -- снимок неизменяем
  end if;
  return new;
end $$;
revoke all on function public.subscription_branch_snap() from public, anon, authenticated, service_role;
drop trigger if exists subscriptions_branch_snap on public.subscriptions;
create trigger subscriptions_branch_snap before insert or update on public.subscriptions for each row execute function public.subscription_branch_snap();

-- Отчет владельца и «По группам» берут записанный филиал
do $m$
declare r record; def text;
begin
  for r in select * from (values
    ('owner_private.income_dims(uuid[],date,date)', $q$    left join public.groups g on g.id = case
$q$, $q$    left join lateral (
      select s.branch, s.branch_snap_at from public.subscriptions s where s.id = pay.subscription_id or (s.player_id = pay.player_id and s.month = pay.pay_month)
       order by s.group_id is null, s.id is distinct from pay.subscription_id limit 1
    ) sb on r.source = 'subscription'
    left join public.groups g on g.id = case
$q$),
    ('owner_private.income_dims(uuid[],date,date)', $q$           when 'subscription' then g.location
$q$, $q$           when 'subscription' then case when sb.branch_snap_at is not null then sb.branch else g.location end
$q$),
    ('public.owner_income_subscription_groups(date)', $q$    select s.id, s.group_id, pl.full_name, s.amount_due as due,
$q$, $q$    select s.id, s.group_id, pl.full_name, s.amount_due as due,
           nullif(btrim(case when s.branch_snap_at is not null then s.branch else (select g.location from public.groups g where g.id = s.group_id) end), '') as branch,
$q$),
    ('public.owner_income_subscription_groups(date)', $q$    select x.group_id, gr.name,
$q$, $q$    select x.group_id, gr.name, x.branch,
$q$),
    ('public.owner_income_subscription_groups(date)', $q$     group by x.group_id, gr.name
$q$, $q$     group by x.group_id, gr.name, x.branch
$q$),
    ('public.owner_income_subscription_groups(date)', $q$'group_name', name, 'count', cnt$q$, $q$'group_name', name, 'branch', branch, 'count', cnt$q$)
  ) v(sig, old_s, new_s) loop
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if def is null then raise exception '0489: нет функции %', r.sig using errcode = '55000'; end if;
    continue when position(r.new_s in def) > 0;
    if length(def) - length(replace(def, r.old_s, '')) <> length(r.old_s) then
      raise exception '0489: неизвестное тело %, ничего не изменено', r.sig using errcode = '55000';
    end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
end $m$;

create or replace function public.payment_income_branch(pid uuid, p_kind text, p_target text, p_paid_on date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r text; t uuid; m date; c uuid := public.my_club();
begin
  if c is null or not exists (select 1 from public.players p where p.id = pid and p.club_id = c)
     or (public.is_admin() is not true and public.is_location_admin(public.player_location(pid)) is not true) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind = 'sub' then
    if p_target !~ '^\d{4}-(0[1-9]|1[0-2])-01$' then raise exception 'bad target' using errcode = '22023'; end if;
    m := p_target::date;
    select case when s.branch_snap_at is not null then s.branch else x.location end into r
      from public.subscriptions s left join public.groups x on x.id = s.group_id where s.player_id = pid and s.month = m;
    -- p_paid_on: дата платежа из формы, по ней отчет отличает оплату вперед; пусто = сегодня
    -- Оплата вперед, пока абонемента за месяц нет: группа игрока, как в отчете
    if not found and m > date_trunc('month', coalesce(p_paid_on, (now() at time zone public.club_tz_of(c))::date))::date then
      select x.location into r from public.players p join public.groups x on x.id = p.group_id where p.id = pid;
    end if;
    return jsonb_build_object('branch', nullif(btrim(r), ''));
  end if;
  if p_target !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then raise exception 'bad target' using errcode = '22023'; end if;
  t := p_target::uuid;
  case p_kind
    when 'eq' then select case when o.branch_snap_at is not null then o.branch else o.location end into r from public.equipment_orders o where o.id = t and o.player_id = pid;
    when 'ind' then select case when b.branch_snap_at is not null then b.branch end into r from public.individual_bookings b where b.session_id = t and b.player_id = pid;
    when 'extra' then select case when b.branch_snap_at is not null then b.branch else s.place end into r from public.extra_bookings b join public.extra_sessions s on s.id = b.session_id where b.session_id = t and b.player_id = pid;
    when 'camp' then select case when p.branch_snap_at is not null then p.branch else k.location end into r from public.camp_participants p join public.camps k on k.id = p.camp_id where p.id = t and p.player_id = pid;
    when 'match' then select case when f.branch_snap_at is not null then f.branch end into r from public.match_fees f where f.match_id = t and f.player_id = pid;
    when 'event' then select case when f.branch_snap_at is not null then f.branch end into r from public.tournament_fees f where f.tournament_id = t and f.player_id = pid;
    when 'visit' then select case when v.branch_snap_at is not null then v.branch else x.location end into r
      from public.session_guests v join public.sessions s on s.id = v.session_id left join public.groups x on x.id = s.group_id where v.session_id = t and v.player_id = pid;
    when 'own_visit' then select case when v.branch_snap_at is not null then v.branch else x.location end into r
      from public.own_visits v join public.sessions s on s.id = v.session_id left join public.groups x on x.id = s.group_id where v.session_id = t and v.player_id = pid;
    when 'club_event' then select case when p.branch_snap_at is not null then p.branch end into r from public.club_event_participants p where p.event_id = t and p.player_id = pid;
    else raise exception 'bad kind' using errcode = '22023';
  end case;
  return jsonb_build_object('branch', nullif(btrim(r), ''));
end $$;
revoke all on function public.payment_income_branch(uuid, text, text, date) from public, anon, authenticated, service_role;
grant execute on function public.payment_income_branch(uuid, text, text, date) to authenticated;
commit;
