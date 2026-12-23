-- 0423 (#1236): валюта клуба. Условия: docs/CLUB_CURRENCY_ACCEPTANCE.md. Требует 0359. Откат: db/ops/rollback-0423-club-currency.sql.
-- Тела существующих функций не переписываются: в текущем определении заменяется только знак ₾ (точное место проверяется),
-- поэтому правки других миграций в этих функциях сохраняются.
set check_function_bodies = off;

alter table if exists public.club_profile add column if not exists currency text not null default 'GEL'
  constraint club_profile_currency_known check (currency in ('GEL', 'AMD', 'AZN', 'KZT', 'UZS', 'KGS', 'BYN', 'UAH', 'MDL', 'RUB', 'USD', 'EUR', 'GBP', 'TRY', 'PLN', 'RSD', 'ILS', 'AED'));

create or replace function public.club_currency_sign(c uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case coalesce((select p.currency from public.club_profile p where p.club_id = c), 'GEL')
    when 'AMD' then '֏' when 'AZN' then '₼' when 'KZT' then '₸' when 'UZS' then 'сум' when 'KGS' then 'сом' when 'BYN' then 'Br'
    when 'UAH' then '₴' when 'MDL' then 'MDL' when 'RUB' then '₽' when 'USD' then '$' when 'EUR' then '€' when 'GBP' then '£' when 'TRY' then '₺'
    when 'PLN' then 'zł' when 'RSD' then 'RSD' when 'ILS' then '₪' when 'AED' then 'AED' else '₾' end
$$;

-- В4: начисления и деньги клуба. Цены (прайс, каталог, тарифы) не считаются: их можно исправить.
create or replace function public.club_money_started(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.players p where p.club_id = c and (
           exists (select 1 from public.subscriptions x where x.player_id = p.id)
        or exists (select 1 from public.payments x where x.player_id = p.id)
        or exists (select 1 from public.match_fees x where x.player_id = p.id)
        or exists (select 1 from public.match_payments x where x.player_id = p.id)
        or exists (select 1 from public.tournament_fees x where x.player_id = p.id)
        or exists (select 1 from public.tournament_payments x where x.player_id = p.id)
        or exists (select 1 from public.service_payments x where x.player_id = p.id)
        or exists (select 1 from public.session_guests x where x.player_id = p.id)
        or exists (select 1 from public.own_visits x where x.player_id = p.id)
        or exists (select 1 from public.extra_bookings x where x.player_id = p.id)
        or exists (select 1 from public.individual_bookings x where x.player_id = p.id)
        or exists (select 1 from public.club_event_participants x where x.player_id = p.id)))
    or exists (select 1 from public.equipment_orders x where x.club_id = c)
    or exists (select 1 from public.booking_cancellations x where x.club_id = c)
    or exists (select 1 from public.camp_participants x join public.camps k on k.id = x.camp_id where k.club_id = c)
    or exists (select 1 from public.club_event_participants x join public.club_events e on e.id = x.event_id where e.club_id = c)
    or exists (select 1 from owner_private.expenses x where x.club_id = c)
    or exists (select 1 from owner_private.other_income x where x.club_id = c)
    or exists (select 1 from owner_private.salary_accruals x where x.club_id = c)
    or exists (select 1 from owner_private.salary_payments x where x.club_id = c)
$$;

create or replace function public.club_currency() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club(); a boolean := public.is_admin() is true;
begin
  return jsonb_build_object('currency', coalesce((select p.currency from public.club_profile p where p.club_id = c), 'GEL'))
    || case when a then jsonb_build_object('can_change',
         exists (select 1 from public.club_profile p where p.club_id = c) and not public.club_money_started(c)) else '{}'::jsonb end;
end $$;

create or replace function public.club_currency_set(p_club uuid, p_currency text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.my_club(); had text;
begin
  if public.is_admin() is not true or c is null or c is distinct from p_club then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_currency is null or p_currency not in ('GEL', 'AMD', 'AZN', 'KZT', 'UZS', 'KGS', 'BYN', 'UAH', 'MDL', 'RUB', 'USD', 'EUR', 'GBP', 'TRY', 'PLN', 'RSD', 'ILS', 'AED') then
    raise exception 'bad currency' using errcode = '22023';
  end if;
  select p.currency into had from public.club_profile p where p.club_id = c for update;
  if had is null then raise exception 'no club profile' using errcode = 'P0002'; end if;
  if had = p_currency then return; end if;
  if public.club_money_started(c) then raise exception 'currency locked' using errcode = '55000'; end if;
  update public.club_profile p set currency = p_currency, updated_at = now(), updated_by = public.current_user_id() where p.club_id = c;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'change', 'club_profile', c, jsonb_build_object('currency', had), jsonb_build_object('currency', p_currency));
end $$;

revoke all on function public.club_currency_sign(uuid), public.club_money_started(uuid), public.club_currency(),
  public.club_currency_set(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.club_currency(), public.club_currency_set(uuid, text) to authenticated;

-- В6: знак валюты в текстах. Нет функции (неполная база) — пропуск; уже исправлена — пропуск; место не найдено ровно один раз — отказ.
do $m$
declare r record; def text; n int;
begin
  for r in select * from (values
    ('public.camp_broadcast_audience(uuid,text,text)', $q$|| ' ₾', E'\n' order by$q$, $q$|| ' ' || public.club_currency_sign(c.club_id), E'\n' order by$q$),
    ('public.camp_notify_event()', $q$'FM999999990.00')) || ' ₾'$q$, $q$'FM999999990.00')) || ' ' || public.club_currency_sign(c.club_id)$q$),
    ('owner_private.cash_notify_event()', $q$(decl) || ' ₾ (платежей: '$q$, $q$(decl) || ' ' || public.club_currency_sign(new.club_id) || ' (платежей: '$q$),
    ('owner_private.cash_notify_event()', $q$(conf) || ' ₾'$q$, $q$(conf) || ' ' || public.club_currency_sign(new.club_id)$q$),
    ('owner_private.cash_notify_event()', $q$(decl) || ' ₾' else$q$, $q$(decl) || ' ' || public.club_currency_sign(new.club_id) else$q$),
    ('owner_private.cash_notify_event()', $q$(decl) || ' ₾ отклонена: '$q$, $q$(decl) || ' ' || public.club_currency_sign(new.club_id) || ' отклонена: '$q$),
    ('public.owner_pay_rate_event_set(text,text,numeric,text)', $q$|| ' ₾: ' ||$q$, $q$|| ' ' || public.club_currency_sign(club) || ': ' ||$q$),
    ('public.owner_salary_calc_apply(date)', $q$owner_private.salary_calc_basis(c.source, c.work_date, c.title, c.rate_amount, c.rate_valid_from)$q$,
      $q$replace(owner_private.salary_calc_basis(c.source, c.work_date, c.title, c.rate_amount, c.rate_valid_from), ' ₾ с ', ' ' || public.club_currency_sign(club) || ' с ')$q$),
    ('public.camp_public(text)', $q$'booking_fee', c.booking_fee,$q$, $q$'currency', public.club_currency_sign(c.club_id), 'booking_fee', c.booking_fee,$q$),
    ('public.booking_options_by_telegram(bigint)', $q$return jsonb_build_object('ok', true, 'sessions', out);$q$,
      $q$return jsonb_build_object('ok', true, 'sessions', out, 'currency', (select club_currency_sign(x.club_id) from users x where x.id = u));$q$),
    -- В7: в сумах, тенге и драмах обычные суммы в сотни и тысячи раз больше: верхняя граница как у расходов владельца, 10 000 000.
    ('public.guest_match_fee(uuid)', 'n > 100000 ', 'n > 10000000 '),
    ('public.guest_visit_fee(uuid)', 'n > 10000 ', 'n > 10000000 '),
    ('public.own_visit_fee(uuid)', 'n > 10000 ', 'n > 10000000 '),
    ('public.session_guest_discount(uuid,uuid,numeric,text)', 'due > 100000 ', 'due > 10000000 '),
    ('public.owner_pay_rate_event_set(text,text,numeric,text)', 'amt > 100000 ', 'amt > 10000000 '),
    ('public.owner_pay_rate_add(text,text,numeric,date)', 'amt > 100000 ', 'amt > 10000000 '),
    -- В8: взносы за визит меняются в «Настройках клуба», изменения видны в истории настроек.
    ('public.club_setting_history_key(text)', $q$'points_start'$q$, $q$'points_start','visit.fee','own_visit.fee'$q$)
  ) v(sig, old_s, new_s) loop
    if to_regprocedure(r.sig) is null then continue; end if;
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if position(r.new_s in def) > 0 then continue; end if;
    n := (length(def) - length(replace(def, r.old_s, ''))) / length(r.old_s);
    if n <> 1 then raise exception '0423: % изменена, место знака валюты найдено % раз', r.sig, n; end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
end $m$;

do $m$
begin
  if to_regclass('owner_private.pay_rates') is not null then
    alter table owner_private.pay_rates drop constraint if exists pay_rates_amount_check;
    alter table owner_private.pay_rates add constraint pay_rates_amount_check check (amount > 0 and amount <= 10000000);
  end if;
  if to_regclass('owner_private.pay_rate_events') is not null then
    alter table owner_private.pay_rate_events drop constraint if exists pay_rate_events_amount_check;
    alter table owner_private.pay_rate_events add constraint pay_rate_events_amount_check check (amount > 0 and amount <= 10000000);
  end if;
end $m$;

reset check_function_bodies;
