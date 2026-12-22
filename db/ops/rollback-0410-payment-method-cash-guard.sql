-- Restore exact predecessor bodies only after explicit rollback decision; never re-grant service_role.
begin;
do $guard$
begin
  if not coalesce((
      (exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='2df96570f62785f4ce3f4ac959301536' and p.prosecdef and p.proconfig=array['search_path=""'] and p.provolatile='v' and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype)
      and exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='9efa6eba6b485fa0396aee9e350a7c87' and not p.prosecdef and p.proconfig=array['search_path=""'] and p.provolatile='v' and p.prorettype='pg_catalog.trigger'::pg_catalog.regtype))
      and coalesce(pg_catalog.has_function_privilege('authenticated',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),false)
      and not coalesce(pg_catalog.has_function_privilege('anon',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),true)
      and not coalesce(pg_catalog.has_function_privilege('service_role',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),true)
      and not coalesce(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('public.payments'),'update'),true)
      and not exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
          where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and acl.privilege_type='EXECUTE' and
          (acl.grantor<>p.proowner or (acl.grantee<>p.proowner and (acl.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or acl.is_grantable)))) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='fde17186afcd086f1bda9b7ccbb03796' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_create(jsonb,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='fbd16f6c864058841d64d49b9547f81a' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_cancel(uuid,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='eaa00c0314b8372e701094f400a793c0' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_decide(uuid,boolean,jsonb,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='e1cd29558f5acf906a5912e6fc5096e3' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_assign(text,uuid,uuid,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='726dab396c29e6f526757eb45a1c344e' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_refund_void(uuid,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='f16c43d1030f8c33b34e5685fe3eac29' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_settlement_overview()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='3662c38aa69176c65017d0703b4557e3' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_event_current_club()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='498ec5ee8bd2fdee12e40f8adf20946b' and p.prosecdef and p.proconfig=array['search_path=""']) and
      pg_catalog.to_regclass('owner_private.cash_handover_items') is not null and
      pg_catalog.to_regclass('owner_private.cash_holder_assignments') is not null and
      pg_catalog.to_regclass('owner_private.cash_refund_allocations') is not null and
      pg_catalog.to_regclass('owner_private.cash_settlement_entries') is not null and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_check_cancel' and t.tgfoid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=7 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_intake_branch' and t.tgfoid=pg_catalog.to_regprocedure('public.payments_set_intake_branch()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=7 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_history_audit' and t.tgfoid=pg_catalog.to_regprocedure('public.payment_history_audit()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=17 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_history_audit()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='b1529c2450a503cd990778cb8ce65d31' and p.prosecdef and p.proconfig=array['search_path=public'] and p.provolatile='v' and p.prorettype='pg_catalog.trigger'::pg_catalog.regtype)
  ),false) then
    raise exception '0410 refuses unexpected payment or cash contract' using errcode='55000';
  end if;
end $guard$;

create or replace function public.payment_set_method(pid uuid, new_method text, old_method text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if new_method is null or new_method not in ('Наличные', 'Перевод') or old_method is null or old_method not in ('Наличные', 'Перевод') then
    raise exception 'bad method' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.payments'::regclass and tgname = 'payments_history_audit' and tgenabled <> 'D') then
    raise exception 'payment history audit not installed' using errcode = '55000';
  end if;
  select * into p from payments where id = pid for update;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if p.amount <= 0 or p.cancels is not null then raise exception 'not a payment' using errcode = '22023'; end if;
  if exists (select 1 from payments c where c.cancels = pid) then raise exception 'payment cancelled' using errcode = '22023'; end if;
  if p.method is distinct from old_method then raise exception 'payment changed' using errcode = '40001'; end if;
  if p.method = new_method then return jsonb_build_object('id', pid, 'changed', false); end if;
  update payments set method = new_method where id = pid;
  return jsonb_build_object('id', pid, 'changed', true);
end $$;

create or replace function public.payments_check_cancel() returns trigger
language plpgsql set search_path = public as $$
declare o payments;
begin
  if new.cancels is null then return new; end if;
  select * into o from payments where id = new.cancels;
  if not found then raise exception 'cancelled payment not found' using errcode = '22023'; end if;
  if o.amount <= 0 or o.player_id <> new.player_id or new.amount <> -o.amount then
    raise exception 'bad cancel' using errcode = '22023';
  end if;
  new.for_month := o.pay_month;
  new.subscription_id := coalesce(new.subscription_id, o.subscription_id);
  return new;
end $$;

commit;
