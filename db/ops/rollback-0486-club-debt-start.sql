-- Откат 0486 (#1107): снова один месяц начала долгов для всех, сентябрь 2026. Отказывает, пока хотя бы один клуб выбрал другой месяц.
-- Сначала вернуть прежний web, затем этот файл. Журнал изменений остается. Повтор безопасен.
begin;
set local lock_timeout = '5s';
do $m$
declare r record; def text; other boolean;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_profile' and column_name = 'debt_start') then
    execute $q$select exists (select 1 from public.club_profile where debt_start <> date '2026-09-01')$q$ into other;
    if other then raise exception 'rollback 0486: есть клуб с другим месяцем начала долгов'; end if;
  end if;
  for r in select * from (values
    ('public.parent_debts()', 'select generate_series(debt_start(), ', 'select generate_series((select min(public.debt_start_of(x.club_id)) from kids x), '),
    ('public.parent_debts()', 'where (mo.m >= cur or s.id is not null)', 'where mo.m >= public.debt_start_of(k.club_id) and (mo.m >= cur or s.id is not null)'),
    ('public.subscription_month_auto(date)', 'if mm < debt_start() or ', 'if mm < (select min(public.debt_start_of(k.id)) from public.clubs k) or '),
    ('public.subscription_month_auto(date)', 'and not player_per_visit_month(pl.id, mm)', 'and mm >= public.debt_start_of(pl.club_id) and not player_per_visit_month(pl.id, mm)')
  ) v(sig, old_s, new_s) loop
    continue when to_regprocedure(r.sig) is null;
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if position(r.new_s in def) > 0 then execute replace(def, r.new_s, r.old_s);
    elsif position(r.old_s in def) = 0 then raise exception 'rollback 0486: % изменена после 0486', r.sig; end if;
  end loop;
end $m$;
create or replace function public.debt_start() returns date language sql immutable as $$ select date '2026-09-01' $$;
alter function public.debt_start() reset all;
drop function if exists public.club_debt_start_set(uuid, date, date), public.club_debt_start_preview(uuid, date), public.club_debt_start(), public.club_debt_start_check(uuid, date), public.debt_start_of(uuid);
alter table public.club_profile drop constraint if exists club_profile_debt_start_month, drop column if exists debt_start;
commit;
