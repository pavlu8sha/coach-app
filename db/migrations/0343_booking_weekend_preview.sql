-- #556: manual weekend booking preview for authorized staff only.
-- A single read-only snapshot. No dry/send switch, queue, or communications side effects.
begin;
do $guard$
begin
  if not (pg_catalog.to_regprocedure('public.current_user_id()') is not null
      and pg_catalog.to_regprocedure('owner_private.is_owner(uuid)') is not null
      and pg_catalog.to_regprocedure('public.booking_notify_enabled(uuid)') is not null
      and pg_catalog.to_regprocedure('public.parent_access_ok(uuid,uuid)') is not null
      and pg_catalog.to_regprocedure('public.consent_new_model_for(uuid,uuid)') is not null
      and pg_catalog.to_regprocedure('public.has_consent(uuid,uuid,text)') is not null
      and pg_catalog.to_regprocedure('public.consent_current_version(text)') is not null
      and pg_catalog.to_regprocedure('public.ind_cap(uuid,boolean)') is not null
      and pg_catalog.to_regprocedure('public.ind_session_cap(uuid)') is not null
      and pg_catalog.to_regprocedure('public.waitlist_state(text,uuid)') is not null
      and pg_catalog.to_regclass('public.notification_prefs') is not null
      and pg_catalog.to_regclass('public.users') is not null
      and pg_catalog.to_regclass('public.clubs') is not null
      and pg_catalog.to_regclass('public.club_settings') is not null
      and pg_catalog.to_regclass('public.individual_sessions') is not null
      and pg_catalog.to_regclass('public.individual_bookings') is not null
      and pg_catalog.to_regclass('public.extra_sessions') is not null
      and pg_catalog.to_regclass('public.extra_bookings') is not null
      and pg_catalog.to_regclass('public.players') is not null
      and pg_catalog.to_regclass('public.player_guardians') is not null
      and pg_catalog.to_regclass('public.parental_consents') is not null
      and pg_catalog.to_regclass('public.parental_consent_events') is not null
      and pg_catalog.to_regclass('public.consent_test_parents') is not null
      and pg_catalog.to_regclass('public.consent_doc_versions') is not null
      and pg_catalog.to_regclass('owner_private.grants') is not null
      and pg_catalog.to_regclass('public.booking_waitlist') is not null) then
    raise exception '0343 requires booking, consent, owner and capacity dependencies' using errcode='55000';
  end if;
  if exists (select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace
      and proname='booking_weekend_preview') then
    raise exception '0343 refuses a preexisting booking_weekend_preview' using errcode='55000';
  end if;
end $guard$;
create function public.booking_weekend_preview(p_club uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := public.current_user_id();
  c uuid;
  actor_admin boolean;
  local_now timestamp := statement_timestamp() at time zone 'Asia/Tbilisi';
  saturday date := date_trunc('week', local_now)::date + 5;
  club_notify_on boolean;
  result jsonb;
begin
  if not (pg_catalog.to_regprocedure('public.current_user_id()') is not null
      and pg_catalog.to_regprocedure('owner_private.is_owner(uuid)') is not null
      and pg_catalog.to_regprocedure('public.booking_notify_enabled(uuid)') is not null
      and pg_catalog.to_regprocedure('public.parent_access_ok(uuid,uuid)') is not null
      and pg_catalog.to_regprocedure('public.consent_new_model_for(uuid,uuid)') is not null
      and pg_catalog.to_regprocedure('public.has_consent(uuid,uuid,text)') is not null
      and pg_catalog.to_regprocedure('public.consent_current_version(text)') is not null
      and pg_catalog.to_regprocedure('public.ind_cap(uuid,boolean)') is not null
      and pg_catalog.to_regprocedure('public.ind_session_cap(uuid)') is not null
      and pg_catalog.to_regprocedure('public.waitlist_state(text,uuid)') is not null
      and pg_catalog.to_regclass('public.notification_prefs') is not null
      and pg_catalog.to_regclass('public.users') is not null
      and pg_catalog.to_regclass('public.clubs') is not null
      and pg_catalog.to_regclass('public.club_settings') is not null
      and pg_catalog.to_regclass('public.individual_sessions') is not null
      and pg_catalog.to_regclass('public.individual_bookings') is not null
      and pg_catalog.to_regclass('public.extra_sessions') is not null
      and pg_catalog.to_regclass('public.extra_bookings') is not null
      and pg_catalog.to_regclass('public.players') is not null
      and pg_catalog.to_regclass('public.player_guardians') is not null
      and pg_catalog.to_regclass('public.parental_consents') is not null
      and pg_catalog.to_regclass('public.parental_consent_events') is not null
      and pg_catalog.to_regclass('public.consent_test_parents') is not null
      and pg_catalog.to_regclass('public.consent_doc_versions') is not null
      and pg_catalog.to_regclass('owner_private.grants') is not null
      and pg_catalog.to_regclass('public.booking_waitlist') is not null) then
    raise exception 'booking preview dependencies unavailable' using errcode='55000';
  end if;
  select u.club_id,u.is_admin into c,actor_admin from public.users u where u.id=actor;
  if p_club is null or c is distinct from p_club or c is null or actor is null or not (coalesce(actor_admin,false) or coalesce(owner_private.is_owner(c),false)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Legacy capacity/notification helpers have search_path=public. In a session
  -- with pg_temp, unqualified relation/type names can resolve to a shadow.
  -- Reject only the names used by the nested helper chain, not other temp objects.
  if exists (select from pg_catalog.pg_class x where x.relnamespace=pg_catalog.pg_my_temp_schema()
        and x.relname in ('club_settings','individual_sessions','individual_bookings','extra_sessions','extra_bookings'))
     or exists (select from pg_catalog.pg_type x where x.typnamespace=pg_catalog.pg_my_temp_schema()
        and x.typname in ('club_settings','individual_sessions','individual_bookings','extra_sessions','extra_bookings')) then
    raise exception 'booking preview temporary shadow' using errcode='55000';
  end if;
  club_notify_on := public.booking_notify_enabled(c);
  with weekend as materialized (
    select s.id, s.starts_at, case when s.goalkeepers then 'goalkeeper'
      when extract(isodow from s.starts_at)=6 then 'ind_sat' else 'ind_sun' end dir
    from public.individual_sessions s
    where s.club_id=c and s.starts_at>=saturday and s.starts_at<saturday+2
  ), open_slots as materialized (
    select w.*, st.free from weekend w cross join lateral public.waitlist_state(
      case when w.dir='goalkeeper' then 'goalkeeper' else 'individual' end,w.id) st
    where w.starts_at>local_now and st.club_id=c and not st.cancelled and st.free>0
      -- A slot already offered to its queue is not advertised to a wider audience.
      and not exists(select 1 from public.booking_waitlist q where q.session_id=w.id and q.club_id=c)
  ), dirs as (select distinct dir from open_slots), families as (
    select u.id, bool_or(np.enabled is true) has_enabled
    from dirs d
    join public.players p on p.club_id=c and p.status='active'
    join public.player_guardians g on g.player_id=p.id
    join public.users u on u.id=g.user_id and u.notifications_enabled and u.telegram_id is not null
      and (u.club_id=c or (u.club_id is null and not exists(select 1 from public.clubs cl where cl.id<>c)))
    left join public.notification_prefs np on np.user_id=u.id and np.direction=d.dir
    where club_notify_on and public.parent_access_ok(g.user_id,g.player_id)
      and np.enabled is distinct from false
      and not exists(select 1 from weekend w join public.individual_bookings b on b.session_id=w.id
        where b.player_id=p.id and w.dir=d.dir)
    group by u.id
  )
  select jsonb_build_object('club_id',c,'weekend_start',saturday,'weekend_end',saturday+1,'notify_enabled',club_notify_on,
    'slots',coalesce((select jsonb_agg(jsonb_build_object('direction',dir,'starts_at',starts_at,'free',free)
      order by starts_at,dir,id) from open_slots),'[]'::jsonb),
    'enabled_count',(select count(*) from families where has_enabled),
    'unset_only_count',(select count(*) from families where not has_enabled))
    into result;
  return result;
end $$;
revoke all on function public.booking_weekend_preview(uuid) from public, anon, authenticated, service_role;
grant execute on function public.booking_weekend_preview(uuid) to authenticated;
do $guard$
begin
  if not exists (
    select from pg_catalog.pg_proc p
    where p.oid=pg_catalog.to_regprocedure('public.booking_weekend_preview(uuid)')
      and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
      and p.pronargdefaults=0 and p.proargnames=array['p_club'] and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and not p.proisstrict and not p.proretset and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='9853c643d9631686890310f08714e7fd60e659a3c7aae674f002b8689c1d66a3'
      and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='booking_weekend_preview')=1
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  ) then
    raise exception '0343 unexpected booking_weekend_preview definition or execute privileges' using errcode='55000';
  end if;
end $guard$;
commit;
