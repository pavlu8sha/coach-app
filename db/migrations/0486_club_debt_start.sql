-- 0486 (#1107): месяц, с которого клуб считает долги по абонементам, настраивает главный администратор.
-- Раньше debt_start() возвращала одну постоянную дату для всех. Решение владельца: при смене месяца долги пересчитываются, платежи не меняются.
-- docs/acceptance/club-debt-start-0486.md. Повтор безопасен.
begin;
set local lock_timeout = '5s';

alter table public.club_profile add column if not exists debt_start date not null default date '2026-09-01';
alter table public.club_profile drop constraint if exists club_profile_debt_start_month;
alter table public.club_profile add constraint club_profile_debt_start_month
  check (extract(day from debt_start) = 1 and debt_start between date '2020-01-01' and date '2100-01-01');

-- Единственный источник месяца. Клуб без паспорта считает с сентября 2026.
-- app.debt_start_preview ставит только club_debt_start_preview внутри своей транзакции (как app.club_tz в 0429).
create or replace function public.debt_start_of(c uuid) returns date
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(current_setting('app.debt_start_preview', true), '')::date,
                  (select p.debt_start from public.club_profile p where p.club_id = c), date '2026-09-01') $$;

create or replace function public.debt_start() returns date
language sql stable security definer set search_path = '' as $$
  select coalesce(public.debt_start_of(public.club_event_current_club()), date '2026-09-01') $$; -- запасной месяц сверяет с приложением debtSeason.contract.test.ts

revoke all on function public.debt_start_of(uuid) from public, anon, authenticated, service_role;
revoke all on function public.debt_start() from public, anon, authenticated;

-- debtors, club_dues, create_subscription_month, subscription_month_missing и club_export_section работают в клубе вызывающего: им хватает debt_start().
-- Двум функциям нужен месяц клуба самого ребенка: семья может быть в двух клубах, а автоформирование идет без пользователя по всем клубам.
do $m$
declare r record; def text;
begin
  for r in select * from (values
    ('public.parent_debts()', 'select generate_series(debt_start(), ', 'select generate_series((select min(public.debt_start_of(x.club_id)) from kids x), '),
    ('public.parent_debts()', 'where (mo.m >= cur or s.id is not null)', 'where mo.m >= public.debt_start_of(k.club_id) and (mo.m >= cur or s.id is not null)'),
    ('public.subscription_month_auto(date)', 'if mm < debt_start() or ', 'if mm < (select min(public.debt_start_of(k.id)) from public.clubs k) or '),
    ('public.subscription_month_auto(date)', 'and not player_per_visit_month(pl.id, mm)', 'and mm >= public.debt_start_of(pl.club_id) and not player_per_visit_month(pl.id, mm)')
  ) v(sig, old_s, new_s) loop
    if to_regprocedure(r.sig) is null then raise exception '0486: function % is not installed', r.sig using errcode = '55000'; end if;
    def := pg_get_functiondef(to_regprocedure(r.sig));
    continue when position(r.new_s in def) > 0;
    if length(def) - length(replace(def, r.old_s, '')) <> length(r.old_s) then
      raise exception '0486: unexpected body of % near "%"', r.sig, r.old_s using errcode = '55000';
    end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
end $m$;

-- Допустимый месяц: первое число, не раньше 2020 года и не позже текущего месяца клуба
create or replace function public.club_debt_start_check(c uuid, p_month date) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_month is null or extract(day from p_month) <> 1 or p_month < date '2020-01-01'
     or p_month > date_trunc('month', now() at time zone public.club_tz_of(c))::date then
    raise exception 'bad month' using errcode = '22023';
  end if;
end $$;
revoke all on function public.club_debt_start_check(uuid, date) from public, anon, authenticated, service_role;

create or replace function public.club_debt_start() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.my_club(); a boolean := public.is_admin() is true;
begin
  return jsonb_build_object('debt_start', public.debt_start_of(c))
    || case when a then jsonb_build_object('can_change', exists (select 1 from public.club_profile p where p.club_id = c)) else '{}'::jsonb end;
end $$;

-- Что станет с долгами при другом месяце. Только чтение: считает те же club_dues(), что и экраны.
create or replace function public.club_debt_start_preview(p_club uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.my_club(); had date; a jsonb; b jsonb;
begin
  if public.is_admin() is not true or c is null or c is distinct from p_club then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.club_debt_start_check(c, p_month);
  had := public.debt_start_of(c);
  select jsonb_build_object('debt', coalesce(sum(d.debt), 0), 'players', count(distinct d.player_id)) into a from public.club_dues() d where d.kind = 'sub' and d.debt > 0;
  perform set_config('app.debt_start_preview', p_month::text, true);
  select jsonb_build_object('debt', coalesce(sum(d.debt), 0), 'players', count(distinct d.player_id)) into b from public.club_dues() d where d.kind = 'sub' and d.debt > 0;
  perform set_config('app.debt_start_preview', '', true);
  return jsonb_build_object('debt_start', had, 'month', p_month, 'now', a, 'after', b);
end $$;

-- p_expected: месяц, который видел администратор. Если его уже сменили, предпросмотр устарел и сохранять нельзя.
create or replace function public.club_debt_start_set(p_club uuid, p_month date, p_expected date) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.my_club(); had date;
begin
  if public.is_admin() is not true or c is null or c is distinct from p_club then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.club_debt_start_check(c, p_month);
  select p.debt_start into had from public.club_profile p where p.club_id = c for update;
  -- Пока ждали блокировку, права могли снять или перевести в другой клуб: проверяем на момент записи
  if public.is_admin() is not true or public.my_club() is distinct from c then raise exception 'forbidden' using errcode = '42501'; end if;
  if had is null then raise exception 'no club profile' using errcode = 'P0002'; end if;
  if had = p_month then return; end if;
  if had is distinct from p_expected then raise exception 'debt start changed' using errcode = '55000'; end if;
  update public.club_profile p set debt_start = p_month, updated_at = now(), updated_by = public.current_user_id() where p.club_id = c;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'change', 'club_profile', c, jsonb_build_object('debt_start', had), jsonb_build_object('debt_start', p_month));
end $$;

revoke all on function public.club_debt_start(), public.club_debt_start_preview(uuid, date), public.club_debt_start_set(uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.club_debt_start(), public.club_debt_start_preview(uuid, date), public.club_debt_start_set(uuid, date, date) to authenticated;
commit;
