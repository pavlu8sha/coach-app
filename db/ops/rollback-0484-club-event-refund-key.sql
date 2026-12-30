-- Откат 0484 (#1228): закрытие ключа возврата. Возвращает тела 0479, записанные возвраты не трогает.
-- Отказывает, пока есть ключи, закрытые за последние сутки: запоздавший запрос с таким ключом мог бы записать возврат. Сначала убрать экран, потом откат.
begin;
set local lock_timeout = '5s';
do $m$ declare fresh boolean; begin
  if to_regclass('public.club_event_refund_cancellations') is null then return; end if;
  lock table public.club_event_refund_cancellations in access exclusive mode;
  select exists (select 1 from public.club_event_refund_cancellations where cancelled_at > now() - interval '1 day') into fresh;
  if fresh then raise exception 'rollback 0484 blocked: refund keys were cancelled within the last day' using errcode = '55000'; end if;
end $m$;
do $m$
declare r record; f oid; def text; acl aclitem[];
begin
  for r in select * from (values
    ('public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)', $q$  perform public.club_event_refund_key(c, p_request);
$q$),
    ('public.service_payments_event_refund_guard()', $q$  perform public.club_event_refund_key(c, new.request_id);
$q$)) v(sig, add_) loop
    f := to_regprocedure(r.sig);
    if f is null then continue; end if;
    def := replace(pg_get_functiondef(f), r.add_, '');
    if position('club_event_refund_key' in def) > 0 then raise exception 'rollback 0484: % изменена', r.sig using errcode = '55000'; end if;
    if def = pg_get_functiondef(f) then continue; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    execute def;
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception 'rollback 0484: права % изменились', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
drop function if exists public.club_event_refund_finalize(uuid, uuid, uuid);
drop function if exists public.club_event_refund_key(uuid, uuid);
drop table if exists public.club_event_refund_cancellations;
commit;
