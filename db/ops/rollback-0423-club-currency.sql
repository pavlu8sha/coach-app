-- Откат 0423 (#1236): валюта клуба. Знак в текстах снова ₾ у всех клубов, выбранная валюта теряется: откатывать, пока все клубы в GEL.
-- Границы сумм (10 000 000) остаются: с ними могли сохранить ставки.
do $m$
declare r record; def text;
begin
  if exists (select 1 from public.club_profile where currency <> 'GEL') then raise exception 'rollback 0423: есть клуб с другой валютой'; end if;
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
      $q$return jsonb_build_object('ok', true, 'sessions', out, 'currency', (select club_currency_sign(x.club_id) from users x where x.id = u));$q$)
  ) v(sig, old_s, new_s) loop
    if to_regprocedure(r.sig) is null then continue; end if;
    def := pg_get_functiondef(to_regprocedure(r.sig));
    if position(r.new_s in def) = 0 then raise exception 'rollback 0423: % изменена после 0423', r.sig; end if;
    execute replace(def, r.new_s, r.old_s);
  end loop;
end $m$;
drop function if exists public.club_currency_set(uuid, text), public.club_currency(), public.club_money_started(uuid), public.club_currency_sign(uuid);
alter table public.club_profile drop column if exists currency;
