-- 0324 explicit operator resume only after validated encrypted isolated restore,
-- exact backup-diary-state DISABLED, compatible Edge v2, and approval.
-- No old pending/skipped notifications are requeued; guest apply stays dormant.
begin;
do $guard$
begin
 if to_regnamespace('diary') is null or to_regclass('owner_private.grants') is null
 or to_regprocedure('owner_private.is_owner(uuid)') is null
 or (select count(*) from (values
      ('public.camp_diary_apply(uuid,text,date,text,text,uuid,boolean)','6eafd87561602015dbfc39182a66b6bd','search_path=""'),
      ('public.camp_diary_consent(uuid,boolean)','7165bfc197e36d687bd2af2ea31dea6d','search_path=""'),
      ('public.camp_diary_family(uuid)','35dd812497f3f6d71c53c9b3ac4bf40a','search_path=""'),
      ('public.camp_diary_list()','816c164ab520feb26153f4c0bb1d3e48','search_path=""'),
      ('public.camp_diary_pending(uuid)','d1181b11376ed40bb4cc64c91b180fdc','search_path=""'),
      ('public.camp_diary_read(uuid)','3485df6443f6d6acb021780c19ed74a0','search_path=""'),
      ('public.camp_diary_write(uuid,integer,uuid,text,jsonb)','28e40adb3962402eba61aa75dcc4d054','search_path=""'),
      -- 0420 и 0428 меняют только тело записи: подходит любая из известных версий.
      ('public.camp_diary_write(uuid,integer,uuid,text,jsonb)','528ca784d491c3ec48107d0b9f9b627f','search_path=""'),
      ('public.camp_diary_write(uuid,integer,uuid,text,jsonb)','4822855120a9bd19e4fb3983cad180de','search_path=""'),
      ('public.renew_notifications(uuid,uuid)','735ac9600c10862d82cbe6fc4dac52af','search_path=public'),
      ('public.renew_notifications_v2(uuid,uuid,bigint)','df3dd5e39bca5ad85d26636060582995','search_path=""')
    ) v(signature,body_hash,search_path)
    join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(v.signature)
    where p.prosecdef and p.proconfig=array[v.search_path]
      and pg_catalog.md5(pg_catalog.replace(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'tbilisi_day((select public.club_tz()), ','tbilisi_day('))=v.body_hash
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute'))<>9
 or (select count(*) from pg_catalog.pg_class c where c.relnamespace=pg_catalog.to_regnamespace('diary') and c.relkind='r'
       and c.relrowsecurity and not pg_catalog.has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       and not pg_catalog.has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       and not pg_catalog.has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))<>14
 then raise exception 'unknown diary schema or RPC contract; stop and inspect'; end if;
end;
$guard$;
do $resume$
begin
 if exists(select from pg_catalog.pg_proc p where p.oid in (
   pg_catalog.to_regprocedure('public.camp_diary_list()'),pg_catalog.to_regprocedure('public.camp_diary_read(uuid)'),
   pg_catalog.to_regprocedure('public.camp_diary_family(uuid)'),pg_catalog.to_regprocedure('public.camp_diary_write(uuid,integer,uuid,text,jsonb)'),
   pg_catalog.to_regprocedure('public.camp_diary_consent(uuid,boolean)'),pg_catalog.to_regprocedure('public.camp_diary_pending(uuid)'),
   pg_catalog.to_regprocedure('public.camp_diary_apply(uuid,text,date,text,text,uuid,boolean)'))
   and (pg_catalog.has_function_privilege('authenticated',p.oid,'execute') or pg_catalog.has_function_privilege('service_role',p.oid,'execute')))
 or exists(select from public.notifications where kind='camp_diary' and state='pending')
 then raise exception 'diary not cleanly disabled; reconcile before resume'; end if;
end;
$resume$;
grant execute on function public.camp_diary_list(),public.camp_diary_read(uuid),public.camp_diary_family(uuid),
 public.camp_diary_write(uuid,int,uuid,text,jsonb),public.camp_diary_consent(uuid,boolean),public.camp_diary_pending(uuid) to authenticated;
commit;
