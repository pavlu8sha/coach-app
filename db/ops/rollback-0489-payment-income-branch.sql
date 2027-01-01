-- Откат 0489 (#1308): форма оплаты не показывает филиал дохода, отчет владельца и «По группам» снова берут филиал из группы, триггер снимка снят.
-- Столбцы снимка остаются (данные не теряются, ничем не читаются). Повтор безопасен.
begin;
set local lock_timeout = '5s';
drop function if exists public.payment_income_branch(uuid, text, text, date);
do $m$
declare r record; def text;
begin
  for r in select * from (values
    ('owner_private.income_dims(uuid[],date,date)', $q$           when 'subscription' then case when sb.branch_snap_at is not null then sb.branch else g.location end
$q$, $q$           when 'subscription' then g.location
$q$),
    ('owner_private.income_dims(uuid[],date,date)', $q$    left join lateral (
      select s.branch, s.branch_snap_at from public.subscriptions s where s.id = pay.subscription_id or (s.player_id = pay.player_id and s.month = pay.pay_month)
       order by s.group_id is null, s.id is distinct from pay.subscription_id limit 1
    ) sb on r.source = 'subscription'
    left join public.groups g on g.id = case
$q$, $q$    left join public.groups g on g.id = case
$q$),
    ('public.owner_income_subscription_groups(date)', $q$    select s.id, s.group_id, pl.full_name, s.amount_due as due,
           nullif(btrim(case when s.branch_snap_at is not null then s.branch else (select g.location from public.groups g where g.id = s.group_id) end), '') as branch,
$q$, $q$    select s.id, s.group_id, pl.full_name, s.amount_due as due,
$q$),
    ('public.owner_income_subscription_groups(date)', $q$    select x.group_id, gr.name, x.branch,
$q$, $q$    select x.group_id, gr.name,
$q$),
    ('public.owner_income_subscription_groups(date)', $q$     group by x.group_id, gr.name, x.branch
$q$, $q$     group by x.group_id, gr.name
$q$),
    ('public.owner_income_subscription_groups(date)', $q$'group_name', name, 'branch', branch, 'count', cnt$q$, $q$'group_name', name, 'count', cnt$q$)
  ) v(sig, old_s, new_s) loop
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if def is null then raise exception 'rollback 0489: нет функции %', r.sig using errcode = '55000'; end if;
    continue when position(r.old_s in def) = 0 and position(r.new_s in def) > 0;
    if length(def) - length(replace(def, r.old_s, '')) <> length(r.old_s) then
      raise exception 'rollback 0489: неизвестное тело %, ничего не изменено', r.sig using errcode = '55000';
    end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
end $m$;
drop trigger if exists subscriptions_branch_snap on public.subscriptions;
drop function if exists public.subscription_branch_snap();
commit;
