-- #1234: ordinary club events only. Does not write prices, receipts, refunds or participation.
begin;
create function public.club_event_balance_cancelled(p_event_status text, p_participant_status text)
returns boolean language sql immutable strict parallel safe security invoker set search_path = '' as $$
  select p_event_status = 'cancelled' or p_participant_status = 'cancelled'
$$;
revoke all on function public.club_event_balance_cancelled(text,text) from public,anon,authenticated,service_role;

-- Replace only exact, single-occurrence clauses; abort the transaction on definition drift.
-- Retain privileges, search path and the payment/refund calculation that is actually installed.
do $migration$
declare spec record; ddl text; i integer; old text;
begin
  for spec in select * from (values
    ('public.club_event_participants_list(uuid,text)'::regprocedure,
      array[$q$'debt', greatest($q$,
      $q$, 0),
             'overpay'$q$,
      $q$'pay_state', case when $q$],
      array[$q$'debt', case when public.club_event_balance_cancelled(ev.status, pt.status) then 0 else greatest($q$,
      $q$, 0) end,
             'overpay'$q$,
      $q$'pay_state', case when public.club_event_balance_cancelled(ev.status, pt.status) then 'cancelled' when $q$]),
    ('public.club_event_get(uuid)'::regprocedure,
      array[$q$, 0)), 0),
                                          'overpay'$q$,
      $q$ as counted
                          from club_event_participants x$q$],
      array[$q$, 0)) filter (where not public.club_event_balance_cancelled(e.status, b.participant_status)), 0),
                                          'overpay'$q$,
      $q$ as counted, x.status as participant_status
                          from club_event_participants x$q$]),
    ('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'::regprocedure,
      array[$q$'overpay_added', null);$q$],
      array[$q$'overpay_added', null) || case when public.club_event_balance_cancelled(ev.status, pt.status) then jsonb_build_object('debt', 0) else '{}'::jsonb end;$q$])
  ) as changes(fn,before_clauses,after_clauses) loop
    ddl := pg_get_functiondef(spec.fn);
    for i in 1..cardinality(spec.before_clauses) loop
      old := spec.before_clauses[i];
      if length(ddl) - length(replace(ddl, old, '')) <> length(old) then
        raise exception 'Unexpected definition of %, clause %; no changes applied', spec.fn, i;
      end if;
      ddl := replace(ddl, old, spec.after_clauses[i]);
    end loop;
    execute ddl;
  end loop;
end $migration$;
commit;
